import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { Readable } from "node:stream";
import test, { mock } from "node:test";
import { fileURLToPath } from "node:url";

const first = "11111111-1111-4111-8111-111111111111";
const second = "22222222-2222-4222-8222-222222222222";
const tenant = "33333333-3333-4333-8333-333333333333";
const secret = "sample-signature";
Object.assign(process.env, {
  SLACK_TASK_SIGNING_SECRET: secret, SLACK_TASK_TEAM_ID: "TTEAM123", SLACK_TASK_APP_ID: "AAPP123",
  SLACK_TASK_TENANT_ID: tenant, SLACK_TASK_WORKSPACE_DOMAIN: "test-team.slack.com", SLACK_TASK_CHANNEL_IDS: "CCOMPANY123",
  SLACK_TASK_MEMBERS: JSON.stringify({ UACTIVE1: first, UOTHER2: second }),
});

const writes = new Map();
let failWrite = false;
let failRead = false;
let reads = [];
const sb = { from(table) {
  if (table === "gw_employees") {
    const filters = [];
    const q = {
      select() { return q; },
      eq(key, value) { filters.push([key, value]); return q; },
      not() { return q; },
      in(key, values) { filters.push([key, values]); return q; },
      then(resolve, reject) {
        reads.push(filters);
        return Promise.resolve(failRead ? { error: {} } : { data: [{ id: first }] }).then(resolve, reject);
      },
    };
    return q;
  }
  assert.equal(table, "gw_tasks");
  return { async upsert(rows, options) {
    assert.deepEqual(options, { onConflict: "slack_message_key", ignoreDuplicates: true });
    if (failWrite) return { error: {} };
    for (const row of rows) if (!writes.has(row.slack_message_key)) writes.set(row.slack_message_key, row);
    return { error: null };
  } };
} };
mock.module(fileURLToPath(new URL("../lib/supabase.js", import.meta.url)), { namedExports: { admin: () => sb } });
const { default: handler } = await import("../api/slack/events.js");

const notice = (over = {}, root = {}) => ({
  type: "event_callback", team_id: "TTEAM123", api_app_id: "AAPP123",
  event_id: "EV123",
  event: { type: "message", channel_type: "channel", channel: "CCOMPANY123",
    user: "UFROM1", ts: "1796155280.001451",
    text: "<@UACTIVE1> と <@UOTHER2> に確認。<@UACTIVE1> / 社内の本文",
    ...over },
  ...root,
});

function reset() {
  writes.clear();
  reads = [];
  failWrite = false;
  failRead = false;
}

async function post(payload, { signWrong = false, age = 0 } = {}) {
  const raw = Buffer.from(JSON.stringify(payload));
  const time = String(Math.floor(Date.now() / 1000) - age);
  const signature = createHmac("sha256", signWrong ? "wrong" : secret).update("v0:" + time + ":").update(raw).digest("hex");
  const req = Readable.from([raw.subarray(0, 12), raw.subarray(12)]);
  req.method = "POST";
  req.headers = { "x-slack-request-timestamp": time, "x-slack-signature": "v0=" + signature };
  const res = { setHeader() {}, end(text) { this.data = JSON.parse(text); } };
  await handler(req, res);
  return res;
}

test("accepts the signed Slack verification request", async () => {
  reset();
  const result = await post({ type: "url_verification", challenge: "test" });
  assert.equal(result.statusCode, 200);
  assert.deepEqual(result.data, { challenge: "test" });
  assert.equal(reads.length, 0);
});

test("ignores tampered or stale requests before database access", async () => {
  reset();
  assert.equal((await post(notice(), { signWrong: true })).statusCode, 401);
  assert.equal((await post(notice(), { age: 360 })).statusCode, 401);
  assert.equal(reads.length, 0);
});

test("deduplicates deliveries and writes only linked current employees with the source link", async () => {
  reset();
  assert.equal((await post(notice())).statusCode, 200);
  assert.equal((await post(notice({}, { event_id: "EVRETRY" }))).statusCode, 200);
  assert.equal(writes.size, 1);
  assert.deepEqual(reads[0], [["tenant_id", tenant], ["status", ["active", "leaving"]], ["id", [first, second]]]);
  const [task] = writes.values();
  assert.equal(task.assignee_id, first);
  assert.equal(task.link, "https://test-team.slack.com/archives/CCOMPANY123/p1796155280001451");
  assert.doesNotMatch(JSON.stringify(task), /社内の本文|設問/);
});

test("skips other tenants, app IDs, channels, private messages, examples, bots and self mentions", async () => {
  reset();
  for (const event of [
    notice({}, { team_id: "TOTHER" }), notice({}, { api_app_id: "AOTHER" }),
    notice({}, { is_ext_shared_channel: true }), notice({ channel: "CUNKNOWN" }),
    notice({ channel_type: "group" }), notice({ subtype: "message_changed" }),
    notice({ bot_id: "B1" }), notice({ text: "`<@UACTIVE1>`" }),
    notice({ user: "UACTIVE1", text: "<@UACTIVE1>" }),
  ]) assert.equal((await post(event)).statusCode, 200);
  assert.equal(reads.length, 0);
  assert.equal(writes.size, 0);
});

test("failed imports can retry without a duplicate task", async () => {
  reset();
  failRead = true;
  assert.equal((await post(notice())).statusCode, 503);
  failRead = false;
  failWrite = true;
  assert.equal((await post(notice())).statusCode, 503);
  failWrite = false;
  assert.equal((await post(notice())).statusCode, 200);
  assert.equal(writes.size, 1);
});

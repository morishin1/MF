import assert from "node:assert/strict";
import { mock } from "node:test";
import { createMemDb } from "./_memdb.mjs";
import { jstDate } from "../lib/nippo.js";
import { nippoSlackEnabled, nippoSlackMessage, notifyNippo } from "../lib/nippo-slack.js";

const ctx = { tenantId: "test-co", employee: {
  id: "employee", display_name: "テスト社員", tenant_id: "test-co", status: "active",
} };
const env = {
  VERCEL_ENV: "production", NIPPO_SLACK_TENANT_ID: ctx.tenantId,
  NIPPO_SLACK_WEBHOOK_URL: "https://hooks.slack.com/services/TTEST/BTEST/" + "x".repeat(24),
};
assert.ok(nippoSlackEnabled(ctx, env));
for (const overrides of [
  { VERCEL_ENV: "preview" }, { NIPPO_SLACK_TENANT_ID: "other" },
  { NIPPO_SLACK_WEBHOOK_URL: "https://hooks.slack.com.example.org/" },
  { NIPPO_SLACK_WEBHOOK_URL: "", SALES_SLACK_WEBHOOK_URL: env.NIPPO_SLACK_WEBHOOK_URL },
]) assert.equal(nippoSlackEnabled(ctx, { ...env, ...overrides }), false);
assert.equal(nippoSlackEnabled({ ...ctx, employee: { tenant_id: "other" } }, env), false);

const sample = { user_name: "テスト社員", work_date: "2026-12-10", submitted_at: "2026-12-10T09:00:00Z",
  tomorrow_plan: "面談\n<!channel> user@example.org 090-1234-5678 https://example.org/private",
  work_items: [
    { task: "private", schedule_event_id: "1", schedule_work_status: "done" },
    { task: "private", schedule_event_id: "2", schedule_work_status: "doing", result: "private" },
    { task: "private", done: true }, { task: "private", undone_reason: "private" },
  ], consult_note: "private", daily_flags: { team: "private" } };
const message = nippoSlackMessage(sample);
assert.match(message.blocks[0].text.text, /業務 4件.*完了 2件/);
assert.match(message.blocks[0].text.text, /明日の最優先.*面談/);
assert.match(message.blocks[1].text.text, /nippo\.html\?date=2026-12-10#team/);
assert.doesNotMatch(JSON.stringify(message), /private|example\.org|090-1234|<!channel>/);
assert.equal(message.blocks[0].text.type, "plain_text");
assert.equal(message.unfurl_links, false);
let attempts = 0;
assert.equal(await notifyNippo(ctx, sample, { env, send: async () => ++attempts === 1
  ? new Response("", { status: 429, headers: { "Retry-After": "0" } }) : new Response("ok") }), "sent");
assert.equal(attempts, 2);

// Exercise the real POST handler with isolated tables and an intercepted HTTP transport.
const db = createMemDb({ schema: { tc_nippo: { unique: [["user_id", "work_date"]] } } });
mock.module("../lib/auth.js", { namedExports: { requireUser: async () => ({ id: "me" }) } });
mock.module("../lib/gw.js", { namedExports: { gwContext: async () => ctx, canManageHr: () => false } });
mock.module("../lib/supabase.js", { namedExports: { admin: db.admin, userClient: db.userClient } });
const { default: handler } = await import("../api/nippo/index.js");
const requests = [];
let reply = () => new Response("ok");
mock.method(globalThis, "fetch", async (url, options) => {
  requests.push({ url, options, saved: !!db.rows.tc_nippo?.[0]?.submitted_at });
  return reply();
});
Object.assign(process.env, env);
const date = jstDate();
const post = async body => {
  const res = { setHeader() {}, end(payload) { this.body = JSON.parse(payload); } };
  await handler({ method: "POST", body: { date, ...body } }, res);
  return { status: res.statusCode, ...res.body };
};
const weekly = { kind: "weekly", q1: "private" };
const report = { user_name: "fake", workItems: [{ task: "private", done: true }], consultNote: "private" };
assert.equal((await post(weekly)).status, 200);
assert.equal((await post({})).status, 400);
assert.equal((await post({ kind: "morning", topPriority: "private" })).status, 200);
assert.equal((await post({ ...report, reportVersion: "stale" })).status, 409);
assert.equal(requests.length, 0);
const race = await Promise.all([post(report), post(report)]);
assert.equal(race.filter(x => x.slack === "sent").length, 1);
assert.equal((await post(report)).slack, "revision");
assert.equal(requests.length, 1);
assert.equal(requests[0].saved, true);
assert.equal(requests[0].url, env.NIPPO_SLACK_WEBHOOK_URL);
assert.equal(requests[0].options.redirect, "error");
assert.match(requests[0].options.body, /テスト社員/);
assert.doesNotMatch(requests[0].options.body, /private|fake/);

db.reset();
await post(weekly);
const noShare = await post({ consultNote: "private" });
assert.equal(noShare.shared, false);
assert.equal(noShare.slack, "sent");
assert.equal(requests.length, 2);
assert.doesNotMatch(requests[1].options.body, /private|明日の最優先/);

for (const [status, respond] of [
  ["failed", () => new Response("invalid", { status: 403 })],
  ["unknown", () => { throw new Error("timeout"); }],
]) {
  db.reset();
  await post(weekly);
  reply = respond;
  const before = requests.length;
  const saved = await post(report);
  assert.equal(saved.status, 200);
  assert.equal(saved.slack, status);
  assert.ok(db.rows.tc_nippo[0].submitted_at);
  assert.equal((await post(report)).slack, "revision");
  assert.equal(requests.length, before + 1);
}
console.log("日報提出のSlack通知、非公開項目の除外、同時提出・再提出、通知障害時の保存を確認");

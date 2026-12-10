import assert from "node:assert/strict";
import { deliverCompanyMeeting } from "../lib/company-meeting-share.js";

const row = { id: "event", company_id: "company", companies: { name: "【検証】企業" },
  company_touchpoints: { created_by: "担当", next_action: "条件を確認", next_due: "2026-12-10" },
  occurred_at: "2026-12-09", overview: "開発会社", talent: "AWS経験者", projects: "募集終了",
  notification_state: "pending" };

const db = { from() {
  let patch;
  const conditions = {};
  const run = () => {
    const matches = Object.entries(conditions).every(([k,v]) => row[k] === v);
    if (matches && patch) Object.assign(row, patch);
    return { data: matches ? { ...row } : null, error: null };
  };
  return { select() { return this; }, update(p) { patch = p; return this; },
    eq(k,v) { conditions[k] = v; return this; }, maybeSingle: run,
    then(resolve) { resolve(run()); } };
} };
let count = 0;
const deliver = () => deliverCompanyMeeting(db, row.id, "https://example.invalid", async (_, req) => {
  ++count;
  const body = JSON.parse(req.body);
  assert.ok(body.blocks[0].text.text.includes("募集中の案件：募集終了"));
  assert.ok(body.blocks[1].text.text.includes("/companies/company"));
  return new Response("ok");
});
const results = await Promise.all([deliver(), deliver()]);
assert.equal(results.some(r => r.sent), true);
assert.equal(count, 1);
assert.equal((await deliver()).sent, true);
assert.equal(count, 1);
row.notification_state = "pending";
await deliverCompanyMeeting(db, row.id, "unused", async () => new Response("invalid", {status: 400}));
assert.equal(row.notification_state, "pending");
assert.equal((await deliver()).sent, true);
row.notification_state = "pending";
await deliverCompanyMeeting(db, row.id, "unused", async () => { throw new Error("timeout"); });
assert.equal(row.notification_state, "unknown");
assert.equal((await deliver()).sent, false);
console.log("打合せの通知内容、二重送信防止、失敗後の再送、到達不明時の重複防止を確認");

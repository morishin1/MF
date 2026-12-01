import assert from "node:assert/strict";
import test, { mock } from "node:test";
import { fileURLToPath } from "node:url";
import { createMemDb } from "./_memdb.mjs";
import { jstDate, weekStart } from "../lib/nippo.js";

const at = file => fileURLToPath(new URL("../" + file, import.meta.url));
const today = jstDate();
const monday = weekStart(today);
const tenant = "tenant";
const employee = "11111111-1111-4111-8111-111111111111";
const reviewer = "22222222-2222-4222-8222-222222222222";
const other = "33333333-3333-4333-8333-333333333333";
const goal = { employeeId: employee, weekStart: monday, issue: "面談が止まる",
  kgi: "先輩と1件を進める", completion_condition: "フォローを送る", reviewer_id: reviewer };
const plan = { employeeId: employee, weekStart: monday,
  manualPlan: { date: today, actions: [{ task: "フォロー文を書く", done_when: "確認担当へ提出" }] } };

const db = createMemDb({ schema: {
  gw_week_goals: { unique: [["employee_id", "week_start"]], defaults: () => ({ status: "draft" }) },
  gw_day_plans: { unique: [["employee_id", "work_date"]] },
} });
let context;
mock.module(at("lib/supabase.js"), { namedExports: { admin: db.admin, userClient: db.userClient } });
mock.module(at("lib/auth.js"), { namedExports: { requireUser: async () => ({ id: "test-user" }) } });
mock.module(at("lib/gw.js"), { namedExports: { gwContext: async () => context,
  canManageWeekGoals: ctx => Boolean(ctx.isAdmin || ctx.roles.includes("manager")),
} });
mock.module(at("lib/gw-audit.js"), { namedExports: { gwLog: async () => {} } });

const { default: weekApi } = await import("../api/week-goals.js");
const { default: dayApi } = await import("../api/nippo/plan.js");

function setup() {
  db.reset();
  db.rows.gw_employees = [
    { id: employee, tenant_id: tenant, user_id: "test-user", display_name: "本人", status: "active" },
    { id: reviewer, tenant_id: tenant, display_name: "確認担当", status: "active" },
    { id: other, tenant_id: "other-tenant", display_name: "別テナント", status: "active" },
  ];
  context = { tenantId: tenant, roles: ["manager"], employee: db.rows.gw_employees[0] };
}

async function call(api, method = "POST", body, query = "") {
  const res = { setHeader() {}, end(text) { this.payload = JSON.parse(text); } };
  await api({ method, url: "/api/test" + query, body }, res);
  return res;
}

test("manual work is hidden until published, then carries the issue, completion condition and reviewer", async () => {
  setup();
  assert.equal((await call(weekApi, "POST", goal)).statusCode, 200);
  assert.equal((await call(weekApi, "POST", plan)).statusCode, 200);
  const unlisted = await call(dayApi, "GET", null, "?date=" + today);
  assert.equal(unlisted.payload.goal, null);
  assert.equal(unlisted.payload.plan, null);
  assert.equal((await call(weekApi, "POST", { ...goal, publish: true })).statusCode, 200);
  context.roles = [];
  const published = await call(dayApi, "GET", null, "?date=" + today + "&employeeId=" + reviewer);
  assert.equal(published.payload.goal.kgi, goal.kgi);
  assert.equal(published.payload.goal.issue, goal.issue);
  assert.equal(published.payload.goal.completionCondition, goal.completion_condition);
  assert.equal(published.payload.goal.reviewer, "確認担当");
  assert.equal(published.payload.plan.actions[0].done_when, "確認担当へ提出");
  assert.equal((await call(weekApi, "POST", goal)).statusCode, 403);
});

test("a reviewer in another tenant and an invalid work date are rejected", async () => {
  setup();
  assert.equal((await call(weekApi, "POST", { ...goal, reviewer_id: other })).statusCode, 400);
  assert.equal((await call(weekApi, "POST", { ...plan, manualPlan: { ...plan.manualPlan, date: "2099-99-99" } })).statusCode, 400);
});

test("manual updates keep a member's started plan intact", async () => {
  setup();
  await call(weekApi, "POST", { ...goal, publish: true });
  await call(weekApi, "POST", plan);
  db.rows.gw_day_plans[0].started_at = new Date().toISOString();
  const result = await call(weekApi, "POST", { ...plan, manualPlan: { date: today, actions: [{ task: "別の行動" }] } });
  assert.equal(result.statusCode, 409);
  assert.equal(db.rows.gw_day_plans[0].top_priority, "フォロー文を書く");
  assert.equal(db.rows.gw_day_plans.length, 1);
});

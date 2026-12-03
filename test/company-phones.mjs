import assert from "node:assert/strict";
import { mock } from "node:test";

const tenantId = "eight";
const assignee = { id: "employee", tenant_id: tenantId, display_name: "テスト利用者", status: "active" };
const fixture = {
  id: "phone",
  tenant_id: tenantId,
  kind: "phone",
  status: "assigned",
  name: "社内携帯",
  identifier: "090-0000-0000",
  note: "台帳内の備考",
  assignee,
};
const rows = [
  fixture,
  { ...fixture, id: "different-tenant", tenant_id: "other" },
  { ...fixture, id: "non-phone", kind: "pc" },
  { ...fixture, id: "serial", identifier: "DEVICE-SERIAL" },
  { ...fixture, id: "outside-assignee", assignee: { ...assignee, tenant_id: "other" } },
  { ...fixture, id: "returned", status: "returned", assignee: null },
  { ...fixture, id: "disposed", status: "disposed", assignee: null },
  { ...fixture, id: "retired", assignee: { ...assignee, status: "leaving", left_on: "2000-01-01" } },
];
let queries = 0;
function assets() {
  queries++;
  let selected = rows;
  return {
    select() { return this; },
    eq(key, value) { selected = selected.filter((row) => row[key] === value); return this; },
    neq(key, value) { selected = selected.filter((row) => row[key] !== value); return this; },
    not() { return this; },
    order() { return this; },
    async limit(n) { return { data: selected.slice(0, n), error: null }; },
  };
}

mock.module("../lib/supabase.js", {
  namedExports: { admin: () => ({ from: assets }), userClient: () => assert.fail("use the scoped directory query") },
});
mock.module("../lib/auth.js", {
  namedExports: {
    async requireUser(req, res) {
      if (req.context) return { id: "user" };
      res.statusCode = 401;
      res.end('{"error":"unauthorized"}');
      return null;
    },
  },
});
let context;
mock.module("../lib/gw.js", {
  namedExports: {
    gwContext: async () => context,
    canManageHr: (ctx) => ctx.isAdmin,
  },
});

const { default: handler } = await import("../api/assets/index.js");
const internal = { tenantId, roles: [], employee: { status: "active" }, isAdmin: false };

async function get(ctx) {
  context = ctx;
  const headers = {};
  const req = { method: "GET", url: "/api/assets?view=company-phones", headers: {}, context: ctx };
  const res = { setHeader: (key, value) => { headers[key] = value; }, end: (body) => { res.body = JSON.parse(body); } };
  await handler(req, res);
  assert.equal(headers["Cache-Control"], "private, no-store");
  return res;
}

assert.equal((await get(null)).statusCode, 401);
for (const ctx of [
  { ...internal, employee: null },
  { ...internal, employee: { status: "invited" } },
  { ...internal, roles: ["labor_advisor"] },
  { ...internal, roles: ["tax_advisor"] },
]) {
  assert.equal((await get(ctx)).statusCode, 403);
}
assert.equal(queries, 0);

const member = await get(internal);
assert.equal(member.statusCode, 200);
assert.deepEqual(member.body, {
  phones: [{ id: fixture.id, number: fixture.identifier, model: null, assigneeName: assignee.display_name }],
  canManage: false,
});

const manager = await get({ ...internal, isAdmin: true });
assert.equal(manager.statusCode, 200);
assert.equal(manager.body.canManage, true);
assert.equal(manager.body.phones.find((row) => row.id === "phone").assigneeId, assignee.id);
assert.equal(manager.body.phones.find((row) => row.id === "returned").status, "returned");
assert.equal(manager.body.phones.find((row) => row.id === "outside-assignee").assigneeId, null);
assert.ok(manager.body.phones.every((row) => !["different-tenant", "non-phone", "serial", "disposed"].includes(row.id)));
assert.ok(manager.body.phones.every((row) => !Object.hasOwn(row, "note")));
console.log("社内携帯の在籍・権限・会社別表示を確認");

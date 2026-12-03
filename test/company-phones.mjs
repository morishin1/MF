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
  phone_contract: { carrier: "テスト通信", plan: "法人5GB", services: ["通話定額"],
    invoiceMonth: "2026-08", elapsedMonths: 0, internalNote: "非公開" },
  assignee,
};
const rows = [
  fixture,
  { ...fixture, id: "different-tenant", tenant_id: "other" },
  { ...fixture, id: "non-phone", kind: "pc" },
  { ...fixture, id: "serial", identifier: "DEVICE-SERIAL" },
  { ...fixture, id: "outside-assignee", assignee: { ...assignee, tenant_id: "other" } },
  { ...fixture, id: "returned", status: "returned", assignee: null, phone_contract: null },
  { ...fixture, id: "disposed", status: "disposed", assignee: null },
  { ...fixture, id: "retired", assignee: { ...assignee, status: "leaving", left_on: "2000-01-01" } },
];
let queries = 0;
const changes = [];
function assets() {
  queries++;
  let selected = rows;
  let patch;
  return {
    update(value) { patch = value; return this; },
    select() { return this; },
    eq(key, value) { selected = selected.filter((row) => row[key] === value); return this; },
    neq(key, value) { selected = selected.filter((row) => row[key] !== value); return this; },
    not() { return this; },
    order() { return this; },
    async limit(n) { return { data: selected.slice(0, n), error: null }; },
    async maybeSingle() {
      const row = selected[0];
      if (row) changes.push(patch);
      return { data: row ? { ...row, ...patch } : null, error: null };
    },
  };
}

mock.module("../lib/supabase.js", {
  namedExports: {
    admin: () => ({ from: assets }),
    userClient: (req) => {
      assert.equal(req.method, "PATCH", "only the existing asset write API should use userClient here");
      return { from: assets };
    },
  },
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

async function call(ctx, { method = "GET", url = "/api/assets?view=company-phones", body } = {}) {
  context = ctx;
  const headers = {};
  const req = { method, url, headers: {}, context: ctx, body };
  const res = { setHeader: (key, value) => { headers[key] = value; }, end: (body) => { res.body = JSON.parse(body); } };
  await handler(req, res);
  if (method === "GET") assert.equal(headers["Cache-Control"], "private, no-store");
  return res;
}

assert.equal((await call(null)).statusCode, 401);
for (const ctx of [
  { ...internal, employee: null },
  { ...internal, employee: { status: "invited" } },
  { ...internal, roles: ["labor_advisor"] },
  { ...internal, roles: ["tax_advisor"] },
]) {
  assert.equal((await call(ctx)).statusCode, 403);
}
assert.equal(queries, 0);

const member = await call(internal);
assert.equal(member.statusCode, 200);
assert.deepEqual(member.body, {
  phones: [{
    id: fixture.id, number: fixture.identifier, model: null, assigneeName: assignee.display_name,
    contract: { carrier: "テスト通信", plan: "法人5GB", services: ["通話定額"],
      startsOn: "", endsOn: "", invoiceMonth: "2026-08", elapsedMonths: 0 },
  }],
  canManage: false,
});

const editor = { ...internal, isAdmin: true };
const manager = await call(editor);
assert.equal(manager.statusCode, 200);
assert.equal(manager.body.canManage, true);
assert.equal(manager.body.phones.find((row) => row.id === "phone").assigneeId, assignee.id);
const returned = manager.body.phones.find((row) => row.id === "returned");
assert.equal(returned.status, "returned");
assert.equal(returned.contract, null);
assert.equal(manager.body.phones.find((row) => row.id === "outside-assignee").assigneeId, null);
assert.ok(manager.body.phones.every((row) => !["different-tenant", "non-phone", "serial", "disposed"].includes(row.id)));
assert.ok(manager.body.phones.every((row) => !Object.hasOwn(row, "note")));
const edit = (ctx, body) => call(ctx, { method: "PATCH", url: "/api/assets", body: { id: "phone", ...body } });
assert.equal((await edit(internal, { phoneContract: { plan: "変更" } })).statusCode, 403);
assert.equal((await edit(editor, { id: "non-phone", phoneContract: { plan: "変更" } })).statusCode, 404);
assert.equal((await edit(editor, { id: "different-tenant", phoneContract: { plan: "変更" } })).statusCode, 404);
for (const phoneContract of [
  { startsOn: "2026-02-30" },
  { startsOn: "2026-08-20", endsOn: "2026-08-01" },
  { invoiceMonth: "2026-13", elapsedMonths: 10 },
  { elapsedMonths: 10 },
  { invoiceMonth: "2026-08", elapsedMonths: 0.5 },
]) {
  assert.equal((await edit(editor, { phoneContract })).body.error, "invalid_phone_contract");
}
assert.equal(changes.length, 0);
assert.equal((await edit(editor, { phoneContract: { plan: " 法人5GB ", invoiceMonth: "2026-08", elapsedMonths: 0 } })).statusCode, 200);
assert.equal(changes[0].phone_contract.plan, "法人5GB");
assert.equal(changes[0].phone_contract.elapsedMonths, 0);
assert.equal((await edit(editor, { name: "機種修正" })).statusCode, 200);
assert.ok(!Object.hasOwn(changes[1], "phone_contract"));
assert.equal((await edit(editor, { phoneContract: {} })).statusCode, 200);
assert.equal(changes[2].phone_contract, null);
console.log("社内携帯の契約表示、日付検証、在籍・会社別のアクセス制御を確認");

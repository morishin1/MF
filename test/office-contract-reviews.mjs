import assert from "node:assert/strict";
import { createHandler } from "../api/office/contract-reviews.js";

const emp = "00000000-0000-4000-8000-000000000001", other = "00000000-0000-4000-8000-000000000002";
let ctx = { isHr:true, tenantId:"a" }, fail = false, dbCalls = 0;
const members = [
  { employee_id:emp, tenant_id:"a", bucket:"action", revision:1, completed_at:null },
  { employee_id:other, tenant_id:"b", bucket:"action", revision:0, completed_at:null },
];
const from = table => {
  ++dbCalls;
  const filters = {}, query = {
    select(_, opts) { if (opts?.head) this.countOnly = true; return this; },
    eq(key, value) { filters[key] = value; return this; },
    order() { return this; }, range() { return this; }, maybeSingle() { this.single = true; return this; },
    update(values) { this.changes = values; return this; }, insert() { throw Error("unexpected insert"); },
    then(ok, bad) {
      if (fail) return Promise.resolve({error:{code:"unavailable"}}).then(ok,bad);
      assert.ok(filters.tenant_id,"tenant predicate");
      const rows = members.filter(m => Object.entries(filters).every(([k,v]) => m[k] === v));
      if (table === "gw_office_contract_reviews") {
        assert.ok(filters.employee_id && filters.revision, "guard updates by employee and version");
        for (const r of rows) Object.assign(r, this.changes);
      }
      return Promise.resolve(this.countOnly ? {count:rows.length} : {data:this.single ? rows[0] || null : rows}).then(ok,bad);
    },
  };
  return query;
};
const deps = { requireUser:async()=>({id:emp}), gwContext:async()=>ctx,
  signingByEmployee:async()=>({latest:new Map(),pending:new Map(),signed:new Map()}), admin:()=>({from}),readOnly:false };
let handler = createHandler(deps);
async function request(method="GET", query="", body) {
  const res={setHeader(k,v){this[k]=v;},end(value){this.body=JSON.parse(value);}};
  await handler({url:"/api/office/contract-reviews"+query,method,body},res);
  assert.equal(res["Cache-Control"],"private, no-store");
  return res;
}
assert.deepEqual((await request("GET","?summary=1")).body,{count:1});
assert.deepEqual((await request()).body.members.map(m=>m.employee_id),[emp]);
assert.equal((await request("POST","",{action:"complete",employeeId:other,revision:1})).statusCode,404);
assert.equal((await request("POST","",{action:"save",employeeId:emp,revision:1,queue:"verify",nextAction:"確認",followUpOn:"2026-02-30"})).statusCode,400);
assert.equal((await request("POST","",{action:"complete",employeeId:emp,revision:1})).statusCode,200);
assert.equal((await request("POST","",{action:"complete",employeeId:emp,revision:1})).statusCode,409);
fail=true;
assert.equal((await request("GET","?summary=1")).statusCode,503);
fail=false;
handler=createHandler({...deps,readOnly:true});
assert.equal((await request()).body.readOnly,true);
assert.equal((await request("POST","",{action:"complete",employeeId:emp,revision:2})).statusCode,403);
const before=dbCalls;
handler=createHandler({...deps,requireUser:async(req,res)=>{ res.statusCode=401; res.end("{}"); return null; }});
assert.equal((await request()).statusCode,401);
handler=createHandler(deps);
ctx={tenantId:"a",roles:["finance"],apps:["office"]};
assert.equal((await request()).statusCode,403);
assert.equal(dbCalls,before);
console.log("Office contract reviews: same-tenant list/count, login, permissions, validation, concurrency, failure PASS");

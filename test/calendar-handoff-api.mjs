import assert from "node:assert/strict";
import { mock } from "node:test";
import { fileURLToPath } from "node:url";
const lib=f=>fileURLToPath(new URL("../lib/"+f,import.meta.url));
const tenant=crypto.randomUUID(), user=crypto.randomUUID(), emp=crypto.randomUUID();
let active=true, signed=true, rpc=[], reads=[];
mock.module(lib("auth.js"),{namedExports:{requireUser:async(req,res)=>signed?{id:user}:(res.status(401).json({}),null)}});
mock.module(lib("gw.js"),{namedExports:{canManageHr:()=>false,gwContext:async()=>({tenantId:tenant,employee:{id:emp,status:active?"active":"left"}})}});
mock.module(lib("supabase.js"),{namedExports:{admin:()=>({
  rpc:async(name,args)=>{rpc.push({name,args});return {data:args.p_id};},
  from:table=>{
    const terms=[];reads.push({table,terms});
    const q=new Proxy({}, {get(_target,key){
      if(key==="range")return async(...args)=>{terms.push([key,...args]);return {data:[]};};
      return (...args)=>{terms.push([key,...args]);return q;};
    }});
    return q;
  },
})}});
const {default:handler}=await import("../api/tasks/handoffs.js");
const call=async(method,body,view="")=>{
  const res={setHeader(){},status(code){this.statusCode=code;return this;},json(value){this.body=value;return this;},end(s){this.body=JSON.parse(s||"null");}};
  await handler({method,url:"/api/tasks/handoffs?view="+view,body},res);return res;
};
const valid={action:"request",id:crypto.randomUUID(),op:crypto.randomUUID(),kind:"handoff",recipient:crypto.randomUUID(),title:"確認",shareConfirmed:true};
assert.equal((await call("POST",{...valid,shareConfirmed:false})).statusCode,400);
assert.equal((await call("POST",{...valid,task:crypto.randomUUID()})).statusCode,400);
assert.equal((await call("POST",{...valid,action:"accept"})).statusCode,400);
assert.equal((await call("POST",{...valid,tenant:"spoof",user:"spoof"})).statusCode,200);
assert.deepEqual([rpc[0].args.p_tenant,rpc[0].args.p_user],[tenant,user]);
active=false;assert.equal((await call("POST",valid)).statusCode,403);active=true;
signed=false;assert.equal((await call("POST",valid)).statusCode,401);signed=true;
for(const view of ["owned","requests","people"])assert.equal((await call("GET",null,view)).statusCode,200);
assert.ok(reads.every(r=>r.terms.some(([k,f,v])=>k==="eq"&&f==="tenant_id"&&v===tenant)));
assert.ok(reads[0].terms.some(([k,f,v])=>k==="eq"&&f==="assignee_id"&&v===emp));
assert.ok(reads[1].terms.some(([k,v])=>k==="or"&&v==="sender_id.eq."+emp+",recipient_id.eq."+emp));
assert.equal(rpc.length,1);
console.log("PASS handoff HTTP authentication, scoped reads, input validation and trusted RPC identity");

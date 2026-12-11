import assert from "node:assert/strict";
import {mock} from "node:test";
import {fields,compare,buildLink} from "../js/marketing-acquisition-model.js";
const day=n=>new Date(Date.parse("2026-04-01")-86400000*n).toISOString().slice(0,10);
const zeros=Object.fromEntries(Object.keys(fields).map(k=>[k,0]));
const report={
 days:Array.from({length:84},(_,i)=>({...zeros,day:day(84-i),d_ok:i===83?2:0})),
 stock:[{day:day(0),e:10,d:8,s:2}],ranking:[{content:"must-not-be-sent"}],traffic:[]
};
const model=compare(report,"m");
assert.equal(model.b.length,28);
assert.equal(model.a.length,31);
assert.equal(model.net.d,null);
assert.equal(model.current.d_visits,null);
assert.throws(()=>compare({...report,days:report.days.slice(1)},"7"));
assert.throws(()=>buildLink("https://enger.jp.example.org","x","demo","test"));
assert.throws(()=>buildLink("https://8sp.jp/member/invite.html?token=foo","x","demo","test"));
let allowed=true,record={report,refreshed_at:new Date().toISOString()},read=0,ai=0;
mock.module("../lib/auth.js",{namedExports:{requireUser:async()=>({id:"staff"})}});
mock.module("../lib/gw.js",{namedExports:{gwContext:async()=>({tenantId:"my-org"}),accessOf:()=>({marketing:allowed})}});
const client={from(v){assert.equal(v,"gw_marketing_acquisition");read++;return this;},
 select(){return this;},eq(key,val){assert.equal(key,"tenant_id");assert.equal(val,"my-org");return this;},
 maybeSingle:async()=>({data:record,error:null})};
mock.module("../lib/supabase.js",{namedExports:{userClient:()=>client}});
mock.module("../lib/ai-json.js",{namedExports:{aiConfigured:()=>true,askJson:async(_,message)=>{
 ai++;assert.ok(!message.includes("must-not-be-sent"));assert.equal(JSON.parse(message).current.d.signups,2);
 return {result:{e:"人材",d:"教育",s:"スペース"}};
}}});
const {default:handler}=await import("../api/marketing/acquisition.js");
const call=async(method,body)=>{
 const res={setHeader(){},end(s){this.body=JSON.parse(s);}};
 await handler({method,body,query:{tenantId:"other"}},res);return res;
};
allowed=false;assert.equal((await call("GET")).statusCode,403);assert.equal(read,0);
allowed=true;assert.equal((await call("GET")).body.days.length,84);
assert.equal((await call("POST",{action:"topics",period:"7"})).statusCode,400);assert.equal(ai,0);
assert.equal((await call("POST",{action:"topics",period:"7",confirmed:true,prompt:"must-not-be-sent"})).body.topics.s,"スペース");
record=null;assert.equal((await call("GET")).body.ready,false);
console.log("Acquisition API: tenant/permission, missing data, period edges, URL and AI checks passed");

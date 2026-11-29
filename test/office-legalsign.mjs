import assert from "node:assert/strict";
import {command,attachSigning,missingPreviewTable} from "../lib/office-legalsign.js";
import {createHandler as office} from "../api/office/contract-reviews.js";
import {createHandler as personal} from "../api/sign/contract-handoffs.js";

const employeeId="00000000-0000-4000-8000-000000000001", requestId="00000000-0000-4000-8000-000000000002";
const share={action:"share",employeeId,requestId,previousId:null,revision:1,title:"更新書面",url:"https://sign.example.test/doc",dueOn:null,sameDoc:true};
assert.ok(command(share).params);
for(const bad of [{url:"http://bad.example/doc"},{url:"https://user:pw@bad.example/doc"},{sameDoc:false},{title:""},{dueOn:"2026-02-30"}])assert.ok(command({...share,...bad}).hint);
assert.ok(command({...share,action:"confirm",evidence:""}).hint);
assert.ok(command({...share,action:"file",evidence:"受領した署名済みPDF",contractRef:"d1"}).params);
assert.ok(missingPreviewTable({code:"PGRST205",message:"missing gw_office_legalsign_handoffs"},true));
assert.ok(!missingPreviewTable({code:"PGRST205",message:"missing gw_office_legalsign_handoffs"},false));
const latest=new Map([[employeeId,{id:requestId,status:"sent",title:"書面",review_revision:1}]]),index={latest,pending:new Map(),signed:new Map()};
const m={employee_id:employeeId,bucket:"verify",queue:"verify",revision:1};
assert.equal(attachSigning(m,index).bucket,"action");
latest.get(employeeId).status="signed";
assert.equal(attachSigning({...m,completed_at:"2026-11-30",bucket:"done"},index).signing.status,"signed");
assert.equal(attachSigning({...m,revision:3},index).signing.status,"unverified");
let ctx={tenantId:"tenant",employee:{id:employeeId},isHr:true},identity={id:"user"},called=0,last;
const setup={requireUser:async(_req,res)=>{if(!identity){res.statusCode=401;res.end("{}");}return identity;},gwContext:async()=>ctx};
async function call(handler,method="GET",body){
  const res={setHeader(k,v){this[k]=v;},end(v){this.body=JSON.parse(v);}};
  await handler({method,body,url:"/test"},res);assert.equal(res["Cache-Control"],"private, no-store");return res;
}
const rpc=async (name,args)=>{called++;last={name,args};return {data:"ok"};};
const cfg={...setup,admin:()=>({rpc}),readOnly:false};
assert.equal((await call(office(cfg),"POST",share)).statusCode,200);
assert.equal(last.args.p_actor,"user");assert.equal(last.args.p_tenant,"tenant");
assert.equal((await call(office({...cfg,readOnly:true}),"POST",share)).statusCode,403);
ctx={...ctx,isHr:false};assert.equal((await call(office(cfg),"POST",share)).statusCode,403);assert.equal(called,1);
const external={id:requestId,title:"更新書面",due_on:null,signing_url:share.url};
function from(table){
  const filters={},q={select(cols){this.cols=cols;return this;},eq(k,v){filters[k]=v;return this;},is(k,v){filters[k]=v;return this;},order(){return this;},
    maybeSingle(){assert.equal(filters.employee_id,employeeId);assert.equal(filters.tenant_id,"tenant");return {data:{employee_id:employeeId}};},
    range(){assert.equal(filters.employee_id,employeeId);assert.equal(filters.tenant_id,"tenant");assert.equal(filters.status,"sent");
      return {data:table==="gw_office_legalsign_handoffs"?[external]:[]};}};return q;
}
const own={...setup,admin:()=>({from}),preview:false};
assert.equal((await call(personal(own),"GET")).body.pending[0].url,share.url);
assert.equal((await call(personal({...own,preview:true}),"GET")).body.pending[0].url,null);
assert.equal((await call(personal(own),"POST")).statusCode,405);
ctx={tenantId:"tenant"};assert.equal((await call(personal(own))).statusCode,403);
identity=null;assert.equal((await call(personal(own))).statusCode,401);
console.log("LegalSign handoff: recipient and tenant boundaries, Office permissions, read-only preview, evidence, chronology and validation PASS");

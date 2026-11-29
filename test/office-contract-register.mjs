import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { counts,resources,memberResult,writeCase,editFields } from "../lib/office-contract-register.js";
import { createHandler as office } from "../api/office/contract-register.js";
import { createHandler as member } from "../api/sign/contract-register.js";
import { ymd } from "../lib/jst.js";

const tenant=randomUUID(), employee=randomUUID(), actor=randomUUID(), other=randomUUID(), record=randomUUID();
const r=resources(true), buckets=new Map(), rows=[], people=[{id:employee,tenant_id:tenant,user_id:actor,display_name:"テスト本人",email:"recipient@example.invalid"}];
function table(name){
  const records=name===r.table?rows:people;
  const filters={};let mode="read",input;
  const q={select(){return q;},eq(k,v){filters[k]=v;return q;},order(){return q;},update(v){mode="update";input=v;return q;},
    insert(v){if(records.some(x=>x.id===v.id))return {error:{code:"23505"}};
      records.push({revision:1,files:[],...v});return {error:null};},
    async range(start,end){return {data:structuredClone(records.filter(match).slice(start,end+1))};},
    async maybeSingle(){const item=records.find(match);if(item && mode==="update")Object.assign(item,input);return {data:item?structuredClone(item):null};}};
  function match(row){return Object.entries(filters).every(([k,v])=>row[k]===v);}
  return q;
}
const sb={from:table,storage:{from(name){assert.equal(name,r.bucket);return {
  async createSignedUploadUrl(path){return {data:{signedUrl:path}};},async createSignedUrl(path){return {data:{signedUrl:"signed:"+path}};},
  async download(path){return {data:buckets.get(path)};},async remove(paths){paths.forEach(p=>buckets.delete(p));return {};},
};}}};
const write=(action,extra={},person=actor)=>writeCase(sb,r,tenant,person,{id:record,revision:rows[0]?.revision,action,...extra},true);
const fields={category:"renewal",title:"テスト契約",renewal:"unknown",needs_signature:true,due_on:"2026-11-30",party_name:"確認用"};
assert.throws(()=>editFields({...fields,due_on:"2026-02-30"}),e=>e.status===400);
assert.throws(()=>editFields({...fields,period_from:"2026-12-02",period_to:"2026-12-01"}),e=>e.status===400);
assert.notEqual(r.table,resources(false).table);assert.notEqual(r.bucket,resources(false).bucket);
await write("create",fields);await write("create",fields);assert.equal(rows.length,1);
const rights=async method=>{
  const res={setHeader(){},end(s){this.body=JSON.parse(s);}};
  await method({method:"GET",url:"/"},res);return res.statusCode;
};
assert.equal(await rights(office({requireUser:async()=>({id:actor}),gwContext:async()=>({tenantId:tenant}),admin:()=>sb})),403);
assert.equal(await rights(member({requireUser:async()=>({id:actor}),gwContext:async()=>({tenantId:tenant,employee:null}),admin:()=>sb})),403);
const pdf=Buffer.from("%PDF-1.7 test"), attachData={kind:"document",filename:"test.pdf",size:pdf.length};
const ticket=await write("prepareFile",attachData);buckets.set(ticket.uploadUrl,new Blob([pdf]));
await write("attach",{...attachData,fileId:ticket.fileId});await write("attach",{...attachData,fileId:ticket.fileId,revision:1});
assert.equal(rows[0].files.length,1);assert.notEqual(rows[0].state,"signed");
const mine=(who,qs="",departed=false,t=tenant)=>memberResult(sb,r,t,who,new URLSearchParams(qs),departed);
assert.equal((await mine(employee)).rows.length,0);
await assert.rejects(write("link",{employee_id:employee,confirmRecipient:false}),e=>e.status===409);
await write("link",{employee_id:employee,confirmRecipient:true});assert.equal((await mine(employee)).rows[0].files.length,1);
await assert.rejects(write("link",{employee_id:other,confirmRecipient:true}),e=>e.status===409);
const file="case="+record+"&file="+ticket.fileId;
assert.ok((await mine(employee,file)).url);assert.equal((await mine(employee,"",true)).rows.length,0);
for(const [who,ret,t] of [[other,false,tenant],[employee,true,tenant],[employee,false,randomUUID()]])
  await assert.rejects(mine(who,file,ret,t),e=>e.status===404);
assert.equal((await mine(employee)).rows[0].note,undefined);
await assert.rejects(writeCase(sb,r,tenant,actor,{id:record,action:"reserve",revision:rows[0].revision},false),e=>e.status===403);
await write("reserve");await assert.rejects(write("reserve",{},other),e=>e.status===409);
await assert.rejects(write("sent",{confirmed:true},other),e=>e.status===409);
await assert.rejects(write("save",{...fields,recipient_email:"changed@example.test"}),e=>e.status===409);
await write("sent",{confirmed:true});assert.equal(rows[0].state,"sent");assert.equal((await mine(employee)).rows[0].state,"sent");
await assert.rejects(write("reserve"),e=>e.status===409);
const final={kind:"signed",filename:"signed.pdf",size:pdf.length,confirmSigned:true};
const signed=await write("prepareFile",final);buckets.set(signed.uploadUrl,new Blob([pdf]));
await write("attach",{...final,fileId:signed.fileId});assert.equal(rows[0].state,"signed");assert.equal((await mine(employee)).rows[0].files.length,2);
assert.equal(counts(rows,"2026-12-01").overdue,0);
const sample=[{employee_id:employee,state:"checking",due_on:"2026-11-30"},{employee_id:employee,state:"sent",due_on:"2026-11-30"},{party_id:other,state:"checking",due_on:null}];
assert.equal(counts(sample,ymd("2026-11-30T14:59:59Z")).overdue,0);
assert.equal(counts(sample,ymd("2026-11-30T15:00:00Z")).overdue,1);
assert.equal(counts(sample,"2026-11-30").today,1);
assert.equal(counts(sample,"2026-11-30").total,2);
const group=randomUUID();
assert.equal(counts([{party_id:group,employee_id:employee,state:"checking"},{party_id:group,state:"checking"}]).total,1);
console.log("Contract register: file delivery, identity and tenant isolation, signing workflow, double-send protection, JST dates and counts PASS");

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { counts,resources,memberResult,writeCase,writeBatch,editFields,startOnboardingSheet } from "../lib/office-contract-register.js";
import { createHandler as office } from "../api/office/contract-register.js";
import { createHandler as member } from "../api/sign/contract-register.js";
import { ymd } from "../lib/jst.js";
import { PDFDocument, PDFName, PDFString } from "pdf-lib";

const tenant=randomUUID(), employee=randomUUID(), actor=randomUUID(), other=randomUUID(), record=randomUUID();
const r=resources(true), buckets=new Map(), rows=[], people=[{id:employee,tenant_id:tenant,user_id:actor,display_name:"テスト本人",email:"recipient@example.invalid"}];
const onboardingTemplates=[], procedures=[];
function table(name){
  const records=name===r.table?rows:name==="gw_office_onboarding_templates"?onboardingTemplates:name==="gw_procedures"?procedures:people;
  const filters={};let mode="read",input;
  const q={select(){return q;},eq(k,v){filters[k]=v;return q;},order(){return q;},update(v){mode="update";input=v;return q;},
    in(k,values){return Promise.resolve({data:structuredClone(records.filter(row=>match(row)&&values.includes(row[k])))});},
    insert(v){if(records.some(x=>x.id===v.id))return {error:{code:"23505"}};
      records.push({revision:1,files:[],...v});return {error:null};},
    async range(start,end){return {data:structuredClone(records.filter(match).slice(start,end+1))};},
    async maybeSingle(){const item=records.find(match);if(item && mode==="update")Object.assign(item,input);return {data:item?structuredClone(item):null};}};
  function match(row){return Object.entries(filters).every(([k,v])=>row[k]===v);}
  return q;
}
let syncCalls=0, batchCalls=0;
const sb={from:table,async rpc(name,args){
  if(name==="gw_office_sync_hr_contracts_preview"){assert.equal(args.p_tenant,tenant);syncCalls++;return {data:0};}
  assert.equal(name,r.applyBatch);assert.equal(args.p_tenant,tenant);assert.equal(args.p_actor,actor);batchCalls++;
  let changed=0;for(const item of args.p_items){
    const row=rows.find(x=>x.tenant_id===tenant && x.id===item.id);assert.equal(row.revision,item.revision);
    if(Object.keys(item.patch).length){Object.assign(row,item.patch);row.revision++;changed++;}
  }
  return {data:changed};
},storage:{from(name){assert.equal(name,r.bucket);return {
  async createSignedUploadUrl(path){return {data:{signedUrl:path}};},async createSignedUrl(path){return {data:{signedUrl:"signed:"+path}};},
  async upload(path,bytes){assert.ok(!buckets.has(path));buckets.set(path,new Blob([bytes]));return {error:null};},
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
const officeUrl="https://client.vwsbiz.com/contracts/test-office", signerUrl="https://client.vwsbiz.com/sign/test-recipient";
const legal=(kind,url,extra={})=>write("legalLink",{kind,url,...extra});
const signQuery="case="+record+"&legal=sign";
const unavailable=e=>e.status===404;
await assert.rejects(legal("office","https://example.invalid/test"),e=>e.status===400);
await assert.rejects(legal("signer","https://client.vwsbiz.com/login",{confirmRecipient:true}),e=>e.status===400);
await legal("office",officeUrl);
await assert.rejects(legal("signer",officeUrl,{confirmRecipient:true}),e=>e.status===400);
await assert.rejects(legal("signer",signerUrl),e=>e.status===409);
await legal("signer",signerUrl,{confirmRecipient:true});
assert.equal((await mine(employee,signQuery)).url,signerUrl);
const ownList=await mine(employee);assert.equal(ownList.rows[0].hasSigningLink,true);
assert.ok(!JSON.stringify(ownList).includes(signerUrl));assert.ok(!JSON.stringify(ownList).includes(officeUrl));
for(const [who,ret,t] of [[other,false,tenant],[employee,true,tenant],[employee,false,randomUUID()]])
  await assert.rejects(mine(who,signQuery,ret,t),unavailable);
const officeApi=office({requireUser:async()=>({id:actor}),gwContext:async()=>({tenantId:tenant,roles:["owner"]}),admin:()=>sb,resources:()=>r});
async function readOffice(q=""){
  const res={setHeader(){},end(s){this.body=JSON.parse(s);}};await officeApi({method:"GET",url:"/"+q},res);assert.equal(res.statusCode,200);return res.body;
}
assert.equal((await readOffice("?case="+record+"&legal=office")).url,officeUrl);
assert.ok(!JSON.stringify(await readOffice()).includes(signerUrl));
assert.equal(syncCalls,1);
await assert.rejects(write("archive",{confirmed:false}),e=>e.status===400);
await assert.rejects(write("archive",{confirmed:true,revision:1}),e=>e.status===409);
await write("archive",{confirmed:true});
assert.equal(counts(rows,"2026-12-01").total,0);assert.equal(counts(rows,"2026-12-01").overdue,0);
assert.equal((await mine(employee)).rows.length,0);await assert.rejects(mine(employee,signQuery),unavailable);
await assert.rejects(mine(employee,file),unavailable);
await assert.rejects(write("state",{state:"checking",confirmed:true}),e=>e.status===409);
await write("restore",{confirmed:true});assert.equal((await mine(employee)).rows[0].state,"sent");
assert.equal(counts(rows,"2026-12-01").overdue,1);await assert.rejects(mine(employee,signQuery),unavailable);
await legal("signer",signerUrl,{confirmRecipient:true});await legal("signer","");
await assert.rejects(mine(employee,signQuery),unavailable);
await assert.rejects(write("state",{state:"checking",confirmed:false}),e=>e.status===400);
await write("state",{state:"checking",confirmed:true});await write("state",{state:"new"});
assert.equal(rows[0].state,"new");
await write("save",{...fields,recipient_email:rows[0].recipient_email});assert.equal(rows[0].state,"new");
await assert.rejects(write("state",{state:"signed",confirmed:true}),e=>e.status===400);
await write("state",{state:"sent",confirmed:true});await legal("signer",signerUrl,{confirmRecipient:true});
const final={kind:"signed",filename:"signed.pdf",size:pdf.length,confirmSigned:true};
const signed=await write("prepareFile",final);buckets.set(signed.uploadUrl,new Blob([pdf]));
await write("attach",{...final,fileId:signed.fileId});assert.equal(rows[0].state,"signed");assert.equal((await mine(employee)).rows[0].files.length,2);
await assert.rejects(mine(employee,signQuery),unavailable);
await write("archive",{confirmed:true});
const copies=(await mine(employee)).rows[0];assert.equal(copies.state,"archived");assert.equal(copies.due_on,null);
assert.deepEqual(copies.files.map(f=>f.id),[signed.fileId]);
assert.ok((await mine(employee,"case="+record+"&file="+signed.fileId)).url);
await assert.rejects(mine(employee,file),unavailable);
await write("restore",{confirmed:true});assert.equal(rows[0].state,"signed");
assert.equal(counts(rows,"2026-12-01").overdue,0);
const sample=[{employee_id:employee,state:"checking",due_on:"2026-11-30"},{employee_id:employee,state:"sent",due_on:"2026-11-30"},{party_id:other,state:"checking",due_on:null}];
assert.equal(counts(sample,ymd("2026-11-30T14:59:59Z")).overdue,0);
assert.equal(counts(sample,ymd("2026-11-30T15:00:00Z")).overdue,1);
assert.equal(counts(sample,"2026-11-30").today,1);
assert.equal(counts(sample,"2026-11-30").total,2);
const group=randomUUID();
assert.equal(counts([{party_id:group,employee_id:employee,state:"checking"},{party_id:group,state:"checking"}]).total,1);
const duplicate=[{party_id:group,employee_id:employee,state:"checking",due_on:"2026-11-29",archived_at:"2026-11-30"},
  {party_id:group,state:"checking",due_on:"2026-11-29"}];
assert.equal(counts(duplicate,"2026-11-30").overdue,1);
const second=randomUUID();
await writeCase(sb,r,tenant,actor,{...fields,id:second,action:"create",party_name:"もう一人"},true);
const batch=(operation,fields={},items=rows.map(({id,revision})=>({id,revision})),canFiles=true,useTenant=tenant)=>
  writeBatch(sb,r,useTenant,actor,{operation,fields,confirmed:true,items},canFiles);
const original=structuredClone(rows);
for(const field of [{state:"signed"},{due_on:"2026-02-30"},{legalsign_signer_url:signerUrl},{employee_id:employee},{}])
  await assert.rejects(batch("edit",field),e=>e.status===400);
await assert.rejects(batch("edit",{state:"sent"}),e=>e.status===409);
await assert.rejects(batch("edit",{state:"new"},undefined,false),e=>e.status===403);
await assert.rejects(batch("archive",{},undefined,false),e=>e.status===403);
await assert.rejects(batch("edit",{renewal:"no"},[{id:record,revision:1}]),e=>e.status===409);
await assert.rejects(batch("edit",{renewal:"yes"},undefined,true,randomUUID()),e=>e.status===409);
await assert.rejects(batch("edit",{renewal:"yes"},[rows[0],rows[0]]),e=>e.status===400);
assert.equal(batchCalls,0);assert.deepEqual(rows,original);
const currentItems=rows.map(({id,revision})=>({id,revision}));
assert.deepEqual(await batch("edit",{renewal:"yes",due_on:"2026-12-09"}),{changed:2,selected:2});
assert.deepEqual(rows.map(x=>[x.due_on,x.renewal]),[["2026-12-09","yes"],["2026-12-09","yes"]]);
assert.equal(rows[0].signed_at,original[0].signed_at);assert.deepEqual(rows[0].files,original[0].files);
await assert.rejects(batch("edit",{due_on:null},currentItems),e=>e.status===409);
assert.deepEqual(await batch("edit",{renewal:"yes",due_on:"2026-12-09"}),{changed:0,selected:2});
assert.equal((await batch("edit",{due_on:null},[rows[1]])).changed,1);
assert.deepEqual(rows.map(x=>x.due_on),["2026-12-09",null]);
assert.equal((await batch("archive")).changed,2);assert.equal(counts(rows).total,0);
assert.equal((await batch("restore")).changed,2);assert.equal(counts(rows).total,2);
const newHire=randomUUID();
await writeCase(sb,r,tenant,actor,{...fields,id:newHire,category:"onboarding",employee_id:employee,action:"create"},true);
const hire=rows.find(row=>row.id===newHire);
const hiring=(action,extra={})=>writeCase(sb,r,tenant,actor,{id:newHire,revision:hire.revision,action,...extra},true);
for(const key of ["nda","privacy","orientation","requested","guarantor","number","bank"])
  await hiring("onboardingCheck",{key,checked:true});
await hiring("onboardingCheck",{key:"nda",checked:false});
assert.equal(hire.onboarding_checks.nda,false);assert.equal(hire.onboarding_checks.requested,true);assert.equal(hire.state,"new");
await assert.rejects(hiring("onboardingCheck",{key:"nda",checked:true,revision:1}),e=>e.status===409);
await assert.rejects(hiring("onboardingCheck",{key:"accountNumber",checked:true}),e=>e.status===400);
await assert.rejects(write("onboardingCheck",{key:"nda",checked:false}),e=>e.status===400);
async function blankPdf(label){
  const pdf=await PDFDocument.create();pdf.addPage().node.set(PDFName.of("TestPage"),PDFString.of(label));
  return Buffer.from(await pdf.save());
}
const pledge=await blankPdf("pledge"), contract=await blankPdf("contract");
onboardingTemplates.push({tenant_id:tenant,form_key:"nda",pdf:"\\x"+pledge.toString("hex")});
const dl={headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.body=v;}};
await officeApi({method:"GET",url:"/?onboardingForm=nda"},dl);
assert.equal(dl.statusCode,200);assert.equal(dl.headers["Content-Type"],"application/pdf");assert.deepEqual(dl.body,pledge);
await officeApi({method:"GET",url:"/?onboardingForm=missing"},dl);assert.equal(dl.statusCode,404);
const info={filename:"contract.pdf",kind:"document",size:contract.length};
const upload=await hiring("prepareFile",info);buckets.set(upload.uploadUrl,new Blob([contract]));
await hiring("attach",{...info,fileId:upload.fileId});
await assert.rejects(hiring("reserve",{contractFileId:ticket.fileId}),e=>e.status===400);
await hiring("reserve",{contractFileId:upload.fileId});
const packetId=hire.sent_file_id;
assert.notEqual(packetId,upload.fileId);assert.equal(hire.files.at(-1).contractSourceId,upload.fileId);assert.equal(hire.onboarding_checks.nda,false);
const output=await PDFDocument.load(await buckets.get([tenant,newHire,packetId+".pdf"].join("/")).arrayBuffer());
assert.deepEqual(output.getPages().map(p=>p.node.get(PDFName.of("TestPage")).decodeText()),["contract","pledge"]);
await hiring("release",{confirmed:true});await hiring("reserve",{contractFileId:upload.fileId});
assert.equal(hire.files.length,2);assert.equal(hire.sent_file_id,packetId);
await hiring("sent",{confirmed:true});assert.equal(hire.state,"sent");assert.equal(hire.onboarding_checks.nda,false);
// The dedicated sheet uses the same row and revision as the contract register.
await hiring("onboardingSheet",{fields:{staff:"テスト担当",startDate:"2026-12-01",privacy:true}});
assert.equal(hire.onboarding_checks.nda,false);assert.equal(hire.onboarding_checks.staff,"テスト担当");
await assert.rejects(hiring("onboardingSheet",{fields:{startDate:"2026-02-30"}}),e=>e.status===400);
await assert.rejects(hiring("onboardingSheet",{fields:{salary:123}}),e=>e.status===400);
await assert.rejects(hiring("onboardingSheet",{fields:{privacy:false},revision:1}),e=>e.status===409);
await assert.rejects(write("onboardingSheet",{fields:{orientation:true}}),e=>e.status===400);
const withoutAccount=randomUUID(),procedureId=randomUUID();
people.push({id:withoutAccount,tenant_id:tenant,display_name:"入社前テスト",employment_type:"アルバイト"});
procedures.push({id:procedureId,tenant_id:tenant,employee_id:withoutAccount,kind:"onboarding",target_on:"2026-12-03",status:"not_started"});
const start=()=>startOnboardingSheet(sb,r,tenant,actor,procedureId);
const [firstSheet,repeatSheet]=await Promise.all([start(),start()]);
assert.equal(firstSheet.id,repeatSheet.id);assert.equal(Number(firstSheet.created)+Number(repeatSheet.created),1);
const secondHire=rows.find(row=>row.id===procedureId);assert.equal(secondHire.category,"parttime");assert.equal(secondHire.onboarding_checks.startDate,"2026-12-03");
await assert.rejects(startOnboardingSheet(sb,r,randomUUID(),actor,procedureId),e=>e.status===404);
const secondWrite=(action,fields)=>writeCase(sb,r,tenant,actor,{id:procedureId,revision:secondHire.revision,action,...fields},true);
const secondFile=await secondWrite("prepareFile",info);buckets.set(secondFile.uploadUrl,new Blob([contract]));
await secondWrite("attach",{...info,fileId:secondFile.fileId});secondHire.needs_signature=false;
await assert.rejects(secondWrite("reserve",{contractFileId:secondFile.fileId}),e=>e.status===409);
await secondWrite("reserve",{contractFileId:secondFile.fileId,confirmOnboardingSignature:true,recipient_email:"hire@example.invalid"});
assert.equal(secondHire.needs_signature,true);assert.equal(secondHire.recipient_email,"hire@example.invalid");assert.equal(secondHire.state,"checking");
console.log("Contract register: archive/restore, status edits, private LegalSign links, retained signed copies, recipient and tenant isolation, JST counts PASS");

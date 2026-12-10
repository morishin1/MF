// PR draft API: synthetic DB and auth tests. No production calls or SQL execution.
import assert from "node:assert/strict";
import {mock} from "node:test";
import {fileURLToPath} from "node:url";
import {dirname,join} from "node:path";
import {readFileSync} from "node:fs";
import {createMemDb} from "./_memdb.mjs";

const root=dirname(dirname(fileURLToPath(import.meta.url))),at=p=>join(root,p);
const T1="a0000000-0000-4000-8000-000000000001";
const T2="a0000000-0000-4000-8000-000000000002";
const U1="a0000000-0000-4000-8000-000000000011";
const U2="a0000000-0000-4000-8000-000000000012";
let who={id:U1,tenant:T1,marketing:true};
const mem=createMemDb({schema:{gw_marketing_pr_drafts:{
  defaults:()=>({version:1,status:"draft",created_at:new Date().toISOString(),updated_at:new Date().toISOString(),registered_at:null,registered_by:null}),
  required:["tenant_id","created_by","updated_by","status","payload","version"]
}}});
const sb=mem.admin();
mock.module(at("lib/auth.js"),{namedExports:{requireUser:async(req)=>req.headers?.deny?null:{id:who.id}}});
mock.module(at("lib/gw.js"),{namedExports:{
  gwContext:async()=>({tenantId:who.tenant,roles:who.roles||[],employee:{id:"a",status:"active"}}),
  accessOf:()=>({marketing:who.marketing})
}});
mock.module(at("lib/supabase.js"),{namedExports:{admin:()=>sb}});
const {default:handler}=await import(at("api/marketing/pr-drafts.js"));
const sample={draft:{
 kind:"event",title:"AI交流イベントを開催",summary:"実際にAIを体験できる交流会を開催します。",
 company:"株式会社エイト",contact_email:"press@example.com",
 features:[{title:"体験型",body:"参加者が実際に操作できます"}],url:"https://8grp.co.jp/lp/",
 images:[]
},body_override:"",media:{}};
const invoke=async(method,body,url="/api/marketing/pr-drafts")=>{
 const res={statusCode:0,headers:{},setHeader(k,v){this.headers[k]=v;},end(t){this.body=JSON.parse(t);}};
 await handler({method,body,url,headers:{}},res);
 return res;
};
let n=0;
async function check(label,fn){await fn();console.log("ok",++n,label);}
mem.state.missing="gw_marketing_pr_drafts";
await check("SQL unapplied: GET is 503, not empty 0",async()=>{
  const r=await invoke("GET");assert.equal(r.statusCode,503);assert.equal(r.body.error,"not_ready");
});
mem.state.missing=null;
await check("Marketing denied before DB access",async()=>{
  who.marketing=false;
  const before=mem.state.log.length;
  assert.equal((await invoke("POST",{action:"save",payload:sample})).statusCode,403);
  assert.equal(mem.state.log.length,before);
  who.marketing=true;
});
await check("unknown action and malformed payload rejected",async()=>{
  assert.equal((await invoke("POST",{action:"publish",payload:sample})).statusCode,400);
  assert.equal((await invoke("POST",{action:"save",payload:{draft:{kind:"bad"}}})).statusCode,400);
});
let id,version;
await check("new draft writes one tenant-scoped record",async()=>{
  const r=await invoke("POST",{action:"save",payload:{...sample,ignored_secret:"DO_NOT_COPY"}});
  assert.equal(r.statusCode,200);
  id=r.body.item.id;version=r.body.item.version;
  assert.equal(r.body.item.status,"draft");
  assert.equal(mem.rows.gw_marketing_pr_drafts.length,1);
  assert.equal(mem.rows.gw_marketing_pr_drafts[0].tenant_id,T1);
  assert.equal(mem.rows.gw_marketing_pr_drafts[0].created_by,U1);
  assert.ok(!JSON.stringify(r.body).includes("DO_NOT_COPY"));
});
await check("GET sees own item",async()=>{
  const list=await invoke("GET");
  assert.equal(list.statusCode,200);
  assert.equal(list.body.items.length,1);
  const one=await invoke("GET",null,"/api/marketing/pr-drafts?id="+id);
  assert.equal(one.body.item.id,id);
});
await check("same tenant marketing member can read and edit shared PR without owner role",async()=>{
  who.id=U2;
  const list=await invoke("GET");assert.equal(list.body.teamScope,"shared");assert.equal(list.body.items.length,1);
  assert.equal((await invoke("GET",null,"/api/marketing/pr-drafts?id="+id)).statusCode,200);
  const saved=await invoke("POST",{action:"save",id,version,payload:sample});assert.equal(saved.statusCode,200);version=saved.body.item.version;
  assert.equal(mem.rows.gw_marketing_pr_drafts[0].created_by,U1);
  assert.equal(mem.rows.gw_marketing_pr_drafts[0].updated_by,U2);
  who.marketing=false;assert.equal((await invoke("GET")).statusCode,403);assert.equal((await invoke("POST",{action:"save",id,version,payload:sample})).statusCode,403);
  who.marketing=true;who.id=U1;
});
await check("other tenant cannot retrieve or update",async()=>{
  who.tenant=T2;
  assert.equal((await invoke("GET")).body.items.length,0);
  assert.equal((await invoke("GET",null,"/api/marketing/pr-drafts?id="+id)).statusCode,404);
  assert.equal((await invoke("POST",{action:"save",id,version,payload:sample})).statusCode,409);
  who.tenant=T1;
});
await check("cannot register without explicit confirmation",async()=>{
  assert.equal((await invoke("POST",{action:"register",id,version,confirmed:false})).statusCode,400);
});
await check("draft updates with optimistic version",async()=>{
  const r=await invoke("POST",{action:"save",id,version,payload:sample});
  assert.equal(r.statusCode,200);
  assert.equal(r.body.item.version,version+1);
  assert.equal((await invoke("POST",{action:"save",id,version,payload:sample})).statusCode,409);
  version=r.body.item.version;
});
await check("invalid required field blocks internal registration",async()=>{
  const broken={...sample,draft:{...sample.draft,contact_email:"",contact_tel:""}};
  const saved=await invoke("POST",{action:"save",id,version,payload:broken});
  assert.equal(saved.statusCode,200);version=saved.body.item.version;
  const bad=await invoke("POST",{action:"register",id,version,confirmed:true});
  assert.equal(bad.statusCode,422);assert.equal(bad.body.error,"missing_required");
});
await check("saved and reviewed original registers once",async()=>{
  const saved=await invoke("POST",{action:"save",id,version,payload:sample});
  assert.equal(saved.statusCode,200);version=saved.body.item.version;
  const r=await invoke("POST",{action:"register",id,version,confirmed:true});
  assert.equal(r.statusCode,200);assert.equal(r.body.item.status,"registered");
  assert.ok(r.body.item.registeredAt);
  assert.ok(r.body.note.includes("PR TIMESへの投稿"));
});
await check("duplicate registration and registered update are blocked",async()=>{
  assert.equal((await invoke("POST",{action:"register",id,version,confirmed:true})).statusCode,409);
  assert.equal((await invoke("POST",{action:"save",id,version,payload:sample})).statusCode,409);
  assert.equal(mem.rows.gw_marketing_pr_drafts.length,1);
});
await check("no unauthorized outside publisher state machine",async()=>{
  const api=readFileSync(at("api/marketing/pr-drafts.js"),"utf8");
  const sql=readFileSync(at("db/proposal_marketing_pr_drafts.sql"),"utf8");
  assert.doesNotMatch(api,/fetch\(|sendMail|publish\(|webhook|\.rpc\(/);
  assert.match(sql,/enable row level security/);
  assert.match(sql,/revoke all on public\.gw_marketing_pr_drafts/);
  assert.match(sql,/status in \('draft','registered'\)/);
});
await check("structured sections save and restore without HTML execution",async()=>{
 const payload=structuredClone(sample);payload.draft.sections=[{title:"自由見出し",body:"<img src=x onerror=evil()>本文",imageKey:""}];
 const r=await invoke("POST",{action:"save",payload});assert.equal(r.statusCode,200);
 const restored=await invoke("GET",null,"/api/marketing/pr-drafts?id="+r.body.item.id);
 assert.deepEqual(restored.body.item.payload.draft.sections,payload.draft.sections);
});
await check("image metadata stays name/caption/size/key only (no image ID or URL is accepted)",async()=>{
 const key="a0000000-0000-4000-8000-0000000000aa";
 const payload=structuredClone(sample);payload.draft.images=[{name:"a.png",caption:"画像",size:42,key,imageId:key,url:"https://evil.test/x.png"}];
 payload.draft.sections=[{title:"写真付き",body:"本文",imageKey:key}];
 const r=await invoke("POST",{action:"save",payload});assert.equal(r.statusCode,200);
 assert.deepEqual(r.body.item.payload.draft.images,[{name:"a.png",caption:"画像",size:42,key}]);
 payload.draft.sections=[{title:"",body:"",imageKey:"a0000000-0000-4000-8000-0000000000bb"}];
 assert.equal((await invoke("POST",{action:"save",payload})).statusCode,400);
});
await check("story answers persist and stale output cannot register",async()=>{
 const model=globalThis.MarketingStory;
 const answers={...model.blank(),theme:"AI研修",product:"実践講座",start:"試験講座を開催した"};
 const generated=model.template(answers);
 const payload=structuredClone(sample);
 payload.draft.story={answers,word:generated.word,stale:true,mode:"template"};
 const r=await invoke("POST",{action:"save",payload});
 assert.equal(r.statusCode,200);
 assert.deepEqual(r.body.item.payload.draft.story,payload.draft.story);
 const bad=await invoke("POST",{action:"register",id:r.body.item.id,version:r.body.item.version,confirmed:true});
 assert.equal(bad.statusCode,422);assert.equal(bad.body.error,"story_stale");
 payload.draft.story.stale=false;
 const saved=await invoke("POST",{action:"save",id:r.body.item.id,version:r.body.item.version,payload});
 assert.equal(saved.statusCode,200);
 assert.equal((await invoke("POST",{action:"register",id:saved.body.item.id,version:saved.body.item.version,confirmed:true})).statusCode,200);
 payload.draft.story.answers.fake="not permitted";
 assert.equal((await invoke("POST",{action:"save",payload})).statusCode,400);
});
console.log("Marketing PR save/register API: "+n+" security and lifecycle checks passed.");

process.env.VERCEL_ENV="preview";
assert.equal((await invoke("GET")).body.canSave,false);
assert.equal((await invoke("POST",{action:"save",payload:sample})).statusCode,403);
delete process.env.VERCEL_ENV;

await check("shared marketing member can hide and restore another member's PR but not another tenant's",async()=>{
 const prior=who;
 try{
  who={id:U2,tenant:T1,marketing:true};
  const r=await invoke("POST",{action:"save",payload:{...sample,draft:{...sample.draft,title:"他の担当者のPR"},body_override:"SHARED_BODY"}});assert.equal(r.statusCode,200);const otherId=r.body.item.id;
  who={id:U2,tenant:T2,marketing:true};const foreign=await invoke("POST",{action:"save",payload:{...sample,draft:{...sample.draft,title:"FOREIGN_TENANT"}}});assert.equal(foreign.statusCode,200);
  who={id:U1,tenant:T1,marketing:true,roles:[]};
  const list=await invoke("GET");assert.equal(list.statusCode,200);assert.equal(list.body.teamScope,"shared");
  const row=list.body.items.find(x=>x.id===otherId);assert.equal(row.payload.draft.title,"他の担当者のPR");assert.equal(row.payload.body_override,"SHARED_BODY");
  assert.ok(!JSON.stringify(list.body).includes("FOREIGN_TENANT"));
  const hidden=await invoke("POST",{action:"list_metadata",id:otherId,version:row.version,archived:true});assert.equal(hidden.statusCode,200);assert.equal(hidden.body.item.payload.list_meta.archived,true);
  assert.equal((await invoke("POST",{action:"list_metadata",id:otherId,version:row.version,archived:false})).statusCode,409);
  const restored=await invoke("POST",{action:"list_metadata",id:otherId,version:hidden.body.item.version,archived:false});assert.equal(restored.statusCode,200);assert.equal(restored.body.item.payload.list_meta.archived,false);
  assert.equal((await invoke("POST",{action:"list_metadata",id:foreign.body.item.id,version:1,archived:true})).statusCode,409);
  assert.equal(mem.rows.gw_marketing_pr_drafts.find(x=>x.id===otherId).payload.body_override,"SHARED_BODY");
  who.marketing=false;assert.equal((await invoke("GET")).statusCode,403);assert.equal((await invoke("POST",{action:"archive_team",id:otherId,version:restored.body.item.version,archived:true})).statusCode,403);
 }finally{who=prior;}
});

await check("server-owned Drive reference survives draft save without accepting client replacement",async()=>{
 const r=await invoke("POST",{action:"save",payload:sample});assert.equal(r.statusCode,200);
 const source={id:"fixture-file-1234",mime:"application/vnd.google-apps.document",url:"https://docs.google.com/document/d/fixture-file-1234/edit"};
 const row=mem.rows.gw_marketing_pr_drafts.find(x=>x.id===r.body.item.id);row.payload.drive_source=source;
 const saved=await invoke("POST",{action:"save",id:row.id,version:r.body.item.version,payload:{...sample,drive_source:{id:"bad"}}});
 assert.equal(saved.statusCode,200);assert.deepEqual(saved.body.item.payload.drive_source,source);
 const hidden=await invoke("POST",{action:"list_metadata",id:row.id,version:saved.body.item.version,archived:true});assert.equal(hidden.statusCode,200);assert.deepEqual(hidden.body.item.payload.drive_source,source);
});

await check("dashboard edits only metadata, owner tenant boundary, date without PR URL",async()=>{
 const prior=who;try{
  who={id:U2,tenant:T1,marketing:true};const a=await invoke("POST",{action:"save",payload:sample});assert.equal(a.statusCode,200);const id=a.body.item.id;
  const p={action:"dashboard_metadata",id,version:1,patch:{display_title:"一覧の名称",planned_on:"2026-12-20",press_date:"2026-11-01"},confirmed:true};
  who={id:U1,tenant:T1,marketing:true};who.tenant=T2;assert.equal((await invoke("POST",p)).statusCode,409);who.tenant=T1;
  const r=await invoke("POST",p);assert.equal(r.statusCode,200);assert.equal(r.body.item.payload.list_meta.display_title,"一覧の名称");assert.equal(r.body.item.payload.press_record.date,"2026-11-01");assert.equal(r.body.item.payload.list_meta.analysis,true);
  assert.equal(mem.rows.gw_marketing_pr_drafts.find(x=>x.id===id).payload.draft.title,sample.draft.title);
  assert.equal((await invoke("POST",p)).statusCode,409);
  assert.equal((await invoke("POST",{...p,version:2,patch:{press_date:"9999-12-31"}})).statusCode,400);
  assert.equal((await invoke("POST",{...p,version:2,patch:{body_override:"not allowed"}})).statusCode,400);
  who={id:U2,tenant:T1,marketing:true};const own=await invoke("GET",null,"/api/marketing/pr-drafts?id="+id);assert.equal(own.body.item.payload.press_record.url,"");
 }finally{who=prior;}
});

await check("analysis placement follows actual date independently of URLs; tenant scoped",async()=>{
 const prior=who;
 try{
  who={id:U2,tenant:T1,marketing:true};const saved=await invoke("POST",{action:"save",payload:sample});assert.equal(saved.statusCode,200);const id=saved.body.item.id;
  const base={action:"dashboard_metadata",id,version:1,confirmed:true};
  assert.equal((await invoke("POST",{...base,patch:{analysis:true}})).statusCode,400);
  const patch={analysis:true,press_date:"2026-11-01",press_url:"https://prtimes.jp/main/html/rd/p/000000001.000000123.html?utm_source=test",lp_url:"https://example.com/lp/ai"};
  for(const lp_url of ["javascript:alert(1)","https://user:pass@example.com","http://example.com"])assert.equal((await invoke("POST",{...base,patch:{...patch,lp_url}})).statusCode,400);
  who={id:U1,tenant:T1,marketing:true};who.tenant=T2;assert.equal((await invoke("POST",{...base,patch})).statusCode,409);who.tenant=T1;
  const moved=await invoke("POST",{...base,patch});assert.equal(moved.statusCode,200);assert.equal(moved.body.item.payload.list_meta.analysis,true);assert.equal(moved.body.item.payload.list_meta.lp_url,patch.lp_url);
  assert.equal(moved.body.item.payload.press_record.url,"https://prtimes.jp/main/html/rd/p/000000001.000000123.html");
  assert.equal((await invoke("POST",{...base,patch})).statusCode,409);
  who={id:U2,tenant:T1,marketing:true};
  const own=await invoke("GET",null,"/api/marketing/pr-drafts?id="+id);assert.equal(own.body.item.payload.list_meta.analysis,true);
  const edited=await invoke("POST",{action:"save",id,version:2,payload:sample});assert.equal(edited.statusCode,200);assert.equal(edited.body.item.payload.list_meta.analysis,true);
  const returned=await invoke("POST",{...base,version:3,patch:{analysis:false}});assert.equal(returned.statusCode,200);assert.equal(returned.body.item.payload.list_meta.analysis,true);assert.equal(returned.body.item.payload.list_meta.lp_url,patch.lp_url);
  const again=await invoke("POST",{...base,version:4,patch:{analysis:true}});assert.equal(again.statusCode,200);
  const cleared=await invoke("POST",{...base,version:5,patch:{press_date:null}});assert.equal(cleared.statusCode,200);assert.equal(cleared.body.item.payload.list_meta.analysis,undefined);assert.equal(cleared.body.item.payload.press_record,undefined);
 }finally{who=prior;}
});

await check("shared PR paging is bounded and contains every tenant row",async()=>{
 const previous=who;try{
  who={id:U1,tenant:T1,marketing:true,roles:[]};
  for(let n=0;n<28;n++)assert.equal((await invoke("POST",{action:"save",payload:sample})).statusCode,200);
  const first=await invoke("GET");assert.equal(first.body.items.length,25);assert.equal(first.body.more,true);assert.equal(first.body.nextPage,1);
  const second=await invoke("GET",null,"/api/marketing/pr-drafts?page=1");assert.equal(second.statusCode,200);
  const ids=[...first.body.items,...second.body.items].map(x=>x.id);assert.equal(new Set(ids).size,ids.length);
  assert.equal(ids.length,mem.rows.gw_marketing_pr_drafts.filter(x=>x.tenant_id===T1).length);
  assert.equal((await invoke("GET",null,"/api/marketing/pr-drafts?page=-1")).statusCode,400);
 }finally{who=previous;}
});

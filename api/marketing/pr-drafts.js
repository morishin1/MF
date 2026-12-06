// Marketing PR draft -> review -> internal registration. No external publication.
import {json,readJson,methodNotAllowed,dbSetupHint} from "../../lib/http.js";
import {requireUser} from "../../lib/auth.js";
import {gwContext,accessOf} from "../../lib/gw.js";
import {admin} from "../../lib/supabase.js";
import {sanitizePRSections,validPRImageKeys} from "../../lib/marketing-pr-content.js";
import {isDeepStrictEqual} from "node:util";
import {archivePrFiles} from "../../lib/marketing-drive-archive.js";
import {productionSettings} from "../../js/marketing-lp-sites.js";
import "../../js/marketing-story.js";
const Story=globalThis.MarketingStory;
const TABLE="gw_marketing_pr_drafts",SQL="db/proposal_marketing_pr_drafts.sql";
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KINDS=new Set(["service","product","event","campaign","partnership","research","corporate","other"]);
const FIELDS={
 kind:30,title:120,subtitle:120,summary:600,background:6000,future:5000,
 event_on:20,event_end_on:20,event_start:10,event_end:10,event_date:150,venue:40,
 venue_name:200,venue_address:500,fee_type:12,fee_amount:30,fee_tax:10,
 partner:600,target:500,url:1800,company:200,company_kana:200,representative:200,
 founded:200,location:600,business:2000,company_url:1800,
 contact_dept:200,contact_name:200,contact_tel:100,contact_email:250,contact_hours:200
};
const featureFields=["title","body"];
const asText=(x,n)=>typeof x==="string"&&x.length<=n?x:null;
const validDate=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
function publicHttps(value){
 if(typeof value!=="string"||!value.trim()||value.length>1900||/\s/.test(value))return null;
 try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&u.hostname?u.href:null;}catch{return null;}
}
function pressUrl(value){
 const href=publicHttps(value);if(!href)return null;
 const u=new URL(href);return u.origin==="https://prtimes.jp"&&/^\/main\/html\/rd\/p\/[^/?#\s]+$/.test(u.pathname)?u.origin+u.pathname:null;
}
function analysisReady(p){
 const date=p.press_record?.date,today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
 return validDate(date)&&date<=today&&!!pressUrl(p.press_record?.url)&&!!publicHttps(p.list_meta?.lp_url);
}
function listMeta(raw){
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
 if(raw.planned_on!==undefined&&raw.planned_on!==null&&!validDate(raw.planned_on))return null;
 if(raw.archived!==undefined&&typeof raw.archived!=="boolean")return null;
 if(raw.display_title!==undefined&&(typeof raw.display_title!=="string"||!raw.display_title.trim()||raw.display_title.length>120))return null;
 if(raw.analysis!==undefined&&typeof raw.analysis!=="boolean")return null;
 if(raw.lp_url!==undefined&&(typeof raw.lp_url!=="string"||raw.lp_url&&!publicHttps(raw.lp_url)))return null;
 return {planned_on:raw.planned_on??null,archived:raw.archived===true,...(raw.display_title?{display_title:raw.display_title.trim()}:{}),...(raw.analysis===true?{analysis:true}:{}),...(raw.lp_url?{lp_url:publicHttps(raw.lp_url)}:{})};
}
function sanitize(raw){
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
 const src=raw.draft;
 if(!src||typeof src!=="object"||Array.isArray(src))return null;
 const d={};
 for(const [key,len] of Object.entries(FIELDS)){
  const value=src[key];
  if(value!==undefined&&value!==null){
   const s=asText(value,len);
   if(s===null)return null;
   d[key]=s;
  }else d[key]="";
 }
 for(const key of ["event_allday","event_time_tbd"])d[key]=src[key]===true;
 if(d.kind&&!KINDS.has(d.kind))return null;
 if(src.features!==undefined){
  if(!Array.isArray(src.features)||src.features.length>3)return null;
  d.features=[];
  for(const feature of src.features){
   if(!feature||typeof feature!=="object")return null;
   if(asText(feature.title,120)===null||asText(feature.body,3000)===null)return null;
   d.features.push({title:feature.title,body:feature.body});
  }
 }else d.features=[];
 if(src.images!==undefined){
  if(!Array.isArray(src.images)||src.images.length>10)return null;
  d.images=[];
  for(const i of src.images){
   if(!i||typeof i!=="object"||asText(i.name,200)===null||asText(i.caption,600)===null)return null;
   const size=Number(i.size);
   if(!Number.isFinite(size)||size<0||size>10*1024*1024)return null;
   // key は本文セクションから写真を指すための参照（UUID）。画像の原本・URL ではない（画像本体は保存しない）
   d.images.push({name:i.name,caption:i.caption,size,...(i.key!==undefined?{key:i.key}:{})});
  }
 }else d.images=[];
 if(!validPRImageKeys(d.images))return null;
 d.sections=sanitizePRSections(src.sections,d.images);if(d.sections===null)return null;
 if(src.story!==undefined){d.story=Story.sanitizeStory(src.story);if(!d.story)return null;}
 const override=raw.body_override==null?"":asText(raw.body_override,20000);
 if(override===null)return null;
 const media=raw.media&&typeof raw.media==="object"&&!Array.isArray(raw.media)?raw.media:{};
 const bodies={};
 for(const [name,value]of Object.entries(media)){
  if(!["corp","dojo","space","machi","x","instagram","facebook","line","blastmail"].includes(name))return null;
  if(asText(value,12000)===null)return null;
  bodies[name]=value;
 }
 const clean={draft:d,body_override:override,media:bodies};
 if(raw.list_meta!==undefined){clean.list_meta=listMeta(raw.list_meta);if(!clean.list_meta)return null;delete clean.list_meta.analysis;delete clean.list_meta.lp_url;}
 if(raw.production!==undefined){
  clean.production=productionSettings(raw.production);
  if(!clean.production)return null;
 }
 return Buffer.byteLength(JSON.stringify(clean))<=120000?clean:null;
}
function secureUrl(value){
 if(!value)return true;
 try{const u=new URL(value);return u.protocol==="https:"&&!u.username&&!u.password&&u.href.length<=1900;}
 catch{return false;}
}
function validateRegistration(p){
 const d=p.draft,missing=[];
 if(d.story?.stale)return {error:"story_stale",hint:"ストーリーから原稿を作り直して保存してください。"};
 if(!d.title.trim())missing.push("タイトル");
 if(!d.summary.trim())missing.push("概要");
 if(!d.company.trim())missing.push("会社・団体名");
 if(!d.features.some(x=>x.title.trim()||x.body.trim()))missing.push("ポイント・特徴");
 if(!d.contact_email.trim()&&!d.contact_tel.trim())missing.push("問い合わせ先");
 if(!KINDS.has(d.kind))missing.push("リリース種別");
 if(missing.length)return {error:"missing_required",hint:"必須項目："+missing.join("・")};
 for(const key of ["url","company_url"]){
  if(!secureUrl(d[key]))return {error:"invalid_url",hint:"URLはhttps://から入力してください"};
 }
 if(d.fee_type==="paid"&&!(Number(d.fee_amount)>0))
  return {error:"invalid_fee",hint:"有料の場合は金額を設定してください"};
 if(d.event_on&&d.event_end_on&&d.event_end_on<d.event_on)
  return {error:"invalid_dates",hint:"終了日は開始日以降に設定してください"};
 if(d.images.some(i=>!i.caption.trim()))
  return {error:"image_caption",hint:"画像説明を入力してください"};
 return null;
}
const toPublic=row=>({
 id:row.id,version:row.version,status:row.status,createdAt:row.created_at,
 updatedAt:row.updated_at,registeredAt:row.registered_at,
 payload:row.payload
});
// A team list entry contains metadata only, never the draft body or file URLs.
function teamSummary(row){
 const p=row.payload||{},title=p.list_meta?.display_title||p.draft?.title;
 return {id:row.id,version:row.version,title:typeof title==="string"?title.slice(0,120):"無題",status:row.status,
  date:validDate(p.press_record?.date)?p.press_record.date:null,
  planned:validDate(p.list_meta?.planned_on)?p.list_meta.planned_on:null,
  archived:p.list_meta?.archived===true,lpOnly:p.production?.outputs==="lp",
  driveReference:!!p.drive_source,drivePending:Object.values(p.file_assets||{}).some(x=>x?.drive_pending===true),analysis:p.list_meta?.analysis===true&&analysisReady(p),pressUrl:pressUrl(p.press_record?.url),lpUrl:publicHttps(p.list_meta?.lp_url),updatedAt:row.updated_at};
}
export default async function handler(req,res){
 const user=await requireUser(req,res);if(!user)return;
 const ctx=await gwContext(user.id);
 if(!ctx.tenantId||!accessOf(ctx).marketing)return json(res,403,{error:"forbidden"});
 res.setHeader("Cache-Control","no-store");
 const sb=admin();
 const errorOut=e=>{
  if(dbSetupHint(e,SQL))return json(res,503,{error:"not_ready",hint:"PRの保存先が未準備です。管理者がSQLを適用するまで一時草案のみ利用できます。",sql:SQL});
  return json(res,500,{error:"db_error",hint:"処理できませんでした。再確認してください。"});
 };
 if(req.method==="GET"){
  const canSave=process.env.VERCEL_ENV!=="preview";
  const q=new URL(req.url||"/","https://localhost").searchParams;
  const id=q.get("id");
  let query=sb.from(TABLE).select("id,version,status,payload,created_at,updated_at,registered_at")
    .eq("tenant_id",ctx.tenantId).eq("created_by",user.id);
  if(id){
   if(!UUID.test(id))return json(res,400,{error:"invalid_id"});
   const {data,error}=await query.eq("id",id).maybeSingle();
   if(error)return errorOut(error);
   if(!data)return json(res,404,{error:"not_found"});
   return json(res,200,{ready:true,canSave,item:toPublic(data)});
  }
  const {data,error}=await query.order("updated_at",{ascending:false}).limit(40);
  if(error)return errorOut(error);
  const items=(data||[]).map(toPublic);
  // Only the company owner can see other authors' PR list metadata.
  // Keep original text, file references, editing, and individual reads owner-of-record only.
  if(!(ctx.roles||[]).includes("owner"))return json(res,200,{ready:true,canSave,items});
  const team=await sb.from(TABLE).select("id,version,status,payload,updated_at")
    .eq("tenant_id",ctx.tenantId).neq("created_by",user.id)
    .order("updated_at",{ascending:false}).order("id",{ascending:false}).limit(201);
  if(team.error)return json(res,200,{ready:true,canSave,items,teamScope:"failed",teamItems:[]});
  const teamItems=(team.data||[]).slice(0,200).map(teamSummary);
  return json(res,200,{ready:true,canSave,items,teamScope:"owner",teamItems,teamMore:(team.data||[]).length>200});
 }
 if(req.method!=="POST")return methodNotAllowed(res,["GET","POST"]);
 if(process.env.VERCEL_ENV==="preview")return json(res,403,{error:"preview_read_only",hint:"Previewでは社内原稿を保存できません。"});
 const body=await readJson(req);
 if(body?.action==="story_generate"||body?.action==="story_extract"){
  const result=await (await import("../../lib/marketing-story-ai.js")).storyAI(body);
  return json(res,result.status,result.body);
 }
 // Owner may hide/restore another author's list entry, but cannot read its contents,
 // edit its fields, alter permissions, delete files, or change publication status.
 if(body?.action==="archive_team"){
  if(!(ctx.roles||[]).includes("owner"))return json(res,403,{error:"forbidden"});
  if(!UUID.test(body.id||"")||!Number.isSafeInteger(body.version)||body.version<1||typeof body.archived!=="boolean"||
     Object.keys(body).some(k=>!["action","id","version","archived"].includes(k)))
    return json(res,400,{error:"invalid_list_metadata"});
  const scoped=q=>q.eq("tenant_id",ctx.tenantId).neq("created_by",user.id).eq("id",body.id).eq("version",body.version);
  const old=await scoped(sb.from(TABLE).select("created_by,payload")).maybeSingle();
  if(old.error)return errorOut(old.error);
  if(!old.data)return json(res,409,{error:"conflict"});
  if(body.archived)try{await archivePrFiles(sb,{tenant:ctx.tenantId,author:old.data.created_by,pr:body.id,payload:old.data.payload});}
  catch{return json(res,503,{error:"drive_backup_failed",hint:"Driveの原本保存を確認できないため、一覧から削除していません。"});}
  const meta=listMeta(old.data.payload.list_meta)||{planned_on:null,archived:false};
  const changed=await scoped(sb.from(TABLE).update({payload:{...old.data.payload,list_meta:{...meta,archived:body.archived}},version:body.version+1,updated_by:user.id,updated_at:new Date().toISOString()})).select("id,version,status,payload,updated_at").maybeSingle();
  if(changed.error)return errorOut(changed.error);
  return changed.data?json(res,200,{ready:true,teamItem:teamSummary(changed.data)}):json(res,409,{error:"conflict"});
 }
 // Dashboard edits touch only display metadata, never original text, attachments or publication.
 if(body?.action==="dashboard_metadata"){
  const patch=body.patch,keys=patch&&typeof patch==="object"&&!Array.isArray(patch)?Object.keys(patch):[];
  const allowed=["display_title","planned_on","press_date","press_url","lp_url","analysis"];
  const owner=(ctx.roles||[]).includes("owner");
  const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
  if(!UUID.test(body.id||"")||!Number.isSafeInteger(body.version)||body.version<1||!keys.length||keys.some(k=>!allowed.includes(k))||
   Object.hasOwn(patch,"display_title")&&(typeof patch.display_title!=="string"||!patch.display_title.trim()||patch.display_title.length>120)||
   Object.hasOwn(patch,"planned_on")&&patch.planned_on!==null&&!validDate(patch.planned_on)||
   Object.hasOwn(patch,"press_date")&&patch.press_date!==null&&(!validDate(patch.press_date)||patch.press_date>today)||
   Object.hasOwn(patch,"press_url")&&(typeof patch.press_url!=="string"||patch.press_url&&!pressUrl(patch.press_url))||
   Object.hasOwn(patch,"lp_url")&&(typeof patch.lp_url!=="string"||patch.lp_url&&!publicHttps(patch.lp_url))||
   Object.hasOwn(patch,"analysis")&&(typeof patch.analysis!=="boolean"||body.confirmed!==true)||
   Object.hasOwn(patch,"press_date")&&body.confirmed!==true)
    return json(res,400,{error:"invalid_dashboard_metadata",hint:"タイトル・日付・PR TIMES URLを確認してください。"});
  const scoped=q=>{q=q.eq("tenant_id",ctx.tenantId).eq("id",body.id).eq("version",body.version);return owner?q:q.eq("created_by",user.id);};
  const old=await scoped(sb.from(TABLE).select("created_by,payload")).maybeSingle();
  if(old.error)return errorOut(old.error);
  if(!old.data)return json(res,409,{error:"conflict"});
  const payload={...old.data.payload},meta=listMeta(payload.list_meta)||{planned_on:null,archived:false};
  if(Object.hasOwn(patch,"display_title"))meta.display_title=patch.display_title.trim();
  if(Object.hasOwn(patch,"planned_on"))meta.planned_on=patch.planned_on;
  if(Object.hasOwn(patch,"press_date")||Object.hasOwn(patch,"press_url")){
   const date=Object.hasOwn(patch,"press_date")?patch.press_date:payload.press_record?.date||null;
   const url=Object.hasOwn(patch,"press_url")?(pressUrl(patch.press_url)||""):payload.press_record?.url||"";
   if(!date&&Object.hasOwn(patch,"press_url")&&url)return json(res,400,{error:"invalid_dashboard_metadata",hint:"実際の配信日も入力してください。"});
   if(date)payload.press_record={date,url};
   else delete payload.press_record;
  }
  if(Object.hasOwn(patch,"lp_url")){if(patch.lp_url)meta.lp_url=publicHttps(patch.lp_url);else delete meta.lp_url;}
  if(Object.hasOwn(patch,"analysis")){if(patch.analysis)meta.analysis=true;else delete meta.analysis;}
  payload.list_meta=meta;
  if(meta.analysis&&!analysisReady(payload)){
   if(patch.analysis===true)return json(res,400,{error:"analysis_incomplete",hint:"実際の配信日・PR TIMES掲載URL・公開LP URLを登録してください。"});
   delete meta.analysis;
  }
  if(meta.analysis&&meta.archived&&patch.analysis===true)return json(res,400,{error:"analysis_archived",hint:"非表示のPRを復元してから効果分析へ移動してください。"});
  if(Buffer.byteLength(JSON.stringify(payload))>120000)return json(res,422,{error:"payload_too_large"});
  const changed=await scoped(sb.from(TABLE).update({payload,version:body.version+1,updated_at:new Date().toISOString(),updated_by:user.id})).select("id,version,status,payload,created_at,updated_at,registered_at,created_by").maybeSingle();
  if(changed.error)return errorOut(changed.error);
  if(!changed.data)return json(res,409,{error:"conflict"});
  return json(res,200,changed.data.created_by===user.id?{ready:true,item:toPublic(changed.data)}:{ready:true,teamItem:teamSummary(changed.data)});
 }
 // List metadata never publishes or deletes a PR/LP.
 if(body?.action==="list_metadata"){
  if(!UUID.test(body.id||"")||!Number.isSafeInteger(body.version)||body.version<1||
     (!Object.hasOwn(body,"planned_on")&&!Object.hasOwn(body,"archived"))||
     (Object.hasOwn(body,"planned_on")&&body.planned_on!==null&&!validDate(body.planned_on))||
     (Object.hasOwn(body,"archived")&&typeof body.archived!=="boolean"))
    return json(res,400,{error:"invalid_list_metadata"});
  const owned=q=>q.eq("tenant_id",ctx.tenantId).eq("created_by",user.id).eq("id",body.id).eq("version",body.version);
  const old=await owned(sb.from(TABLE).select("payload")).maybeSingle();
  if(old.error)return errorOut(old.error);
  if(!old.data)return json(res,409,{error:"conflict"});
  if(body.archived===true)try{await archivePrFiles(sb,{tenant:ctx.tenantId,author:user.id,pr:body.id,payload:old.data.payload});}
  catch{return json(res,503,{error:"drive_backup_failed",hint:"Driveの原本保存を確認できないため、一覧から削除していません。"});}
  const previous=listMeta(old.data.payload.list_meta)||{planned_on:null,archived:false};
  const next={...previous,...(Object.hasOwn(body,"planned_on")?{planned_on:body.planned_on}:{}),...(Object.hasOwn(body,"archived")?{archived:body.archived}:{})};
  if((old.data.payload.production?.outputs==="lp"||old.data.payload.press_record)&&Object.hasOwn(body,"planned_on")&&body.planned_on!==null)
     return json(res,400,{error:"invalid_list_metadata"});
  const changed=await owned(sb.from(TABLE).update({payload:{...old.data.payload,list_meta:next},version:body.version+1,updated_at:new Date().toISOString(),updated_by:user.id})).select("id,version,status,payload,created_at,updated_at,registered_at").maybeSingle();
  if(changed.error)return errorOut(changed.error);
  return changed.data?json(res,200,{ready:true,item:toPublic(changed.data)}):json(res,409,{error:"conflict"});
 }
 if(body?.action==="record_press"){
  const url=body.url,date=body.date;
  if(!UUID.test(body.id||"")||!Number.isSafeInteger(body.version)||!secureUrl(url)||typeof url!=="string"||
     !/^https:\/\/prtimes\.jp\/main\/html\/rd\/p\/[^?#]+$/.test(url)||typeof date!=="string"||
     !/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date)
   return json(res,400,{error:"invalid_press_record",hint:"PR TIMESの掲載URLと配信日を確認してください。"});
  const owned=q=>q.eq("tenant_id",ctx.tenantId).eq("created_by",user.id).eq("id",body.id).eq("status","registered").eq("version",body.version);
  const old=await owned(sb.from(TABLE).select("payload")).maybeSingle();
  if(old.error)return errorOut(old.error);
  if(!old.data)return json(res,409,{error:"conflict"});
  const updated=await owned(sb.from(TABLE).update({payload:{...old.data.payload,press_record:{url,date}},version:body.version+1,updated_at:new Date().toISOString(),updated_by:user.id})).select("id,version,status,payload,created_at,updated_at,registered_at").maybeSingle();
  if(updated.error)return errorOut(updated.error);
  return updated.data?json(res,200,{ready:true,item:toPublic(updated.data)}):json(res,409,{error:"conflict"});
 }
 if(body?.action!=="save"&&body?.action!=="register")return json(res,400,{error:"invalid_action"});
 if(body.action==="save"){
  const payload=sanitize(body.payload);
  if(!payload)return json(res,400,{error:"invalid_payload",hint:"入力内容のサイズ・形式を確認してください"});
  if(!body.id){
   if(body.requestId&&!UUID.test(body.requestId))return json(res,400,{error:"invalid_reference"});
   const {data,error}=await sb.from(TABLE).insert({...(body.requestId?{id:body.requestId}:{}),tenant_id:ctx.tenantId,created_by:user.id,updated_by:user.id,status:"draft",payload})
    .select("id,version,status,payload,created_at,updated_at,registered_at").single();
   if(error?.code==="23505"&&body.requestId){
    const prior=await sb.from(TABLE).select("id,version,status,payload,created_at,updated_at,registered_at").eq("tenant_id",ctx.tenantId).eq("created_by",user.id).eq("id",body.requestId).maybeSingle();
    if(prior.error)return errorOut(prior.error);
    if(!prior.data||prior.data.version!==1||!isDeepStrictEqual(prior.data.payload,payload))return json(res,409,{error:"conflict"});
    return json(res,200,{ready:true,item:toPublic(prior.data)});
   }
   if(error)return errorOut(error);
   return json(res,200,{ready:true,item:toPublic(data)});
  }
  if(!UUID.test(body.id)||!Number.isSafeInteger(body.version)||body.version<1)
   return json(res,400,{error:"invalid_reference"});
  // Keep server-owned uploaded assets and manually recorded PR dates during normal draft editing.
  const prior=await sb.from(TABLE).select("payload").eq("tenant_id",ctx.tenantId).eq("created_by",user.id).eq("id",body.id).eq("version",body.version).eq("status","draft").maybeSingle();
  if(prior.error)return errorOut(prior.error);
  if(!prior.data)return json(res,409,{error:"conflict"});
  for(const key of ["file_assets","press_record","drive_source","list_meta"])if(prior.data.payload?.[key])payload[key]=prior.data.payload[key];
  if(Buffer.byteLength(JSON.stringify(payload))>120000)return json(res,422,{error:"payload_too_large"});
  const {data,error}=await sb.from(TABLE)
   .update({payload,updated_by:user.id,version:body.version+1,updated_at:new Date().toISOString()})
   .eq("tenant_id",ctx.tenantId).eq("created_by",user.id)
   .eq("id",body.id).eq("version",body.version).eq("status","draft")
   .select("id,version,status,payload,created_at,updated_at,registered_at").maybeSingle();
  if(error)return errorOut(error);
  if(!data)return json(res,409,{error:"conflict",hint:"他の編集または本登録が行われています。原稿を読み直してください。"});
  return json(res,200,{ready:true,item:toPublic(data)});
 }
 if(!UUID.test(body.id)||!Number.isSafeInteger(body.version)||body.version<1||body.confirmed!==true)
  return json(res,400,{error:"preview_required",hint:"保存済み草案をプレビュー確認してから登録してください"});
 const {data:before,error:loadError}=await sb.from(TABLE).select("status,payload,version")
  .eq("tenant_id",ctx.tenantId).eq("created_by",user.id).eq("id",body.id).maybeSingle();
 if(loadError)return errorOut(loadError);
 if(!before)return json(res,404,{error:"not_found"});
 if(before.status!=="draft"||before.version!==body.version)
  return json(res,409,{error:"conflict",hint:"草案が変更・本登録されています。読み直してください。"});
 const validPayload=sanitize(before.payload);
 if(!validPayload)return json(res,422,{error:"invalid_payload",hint:"保存された内容が読み取れません"});
 if(validPayload.production?.outputs==="lp")return json(res,422,{error:"lp_only",hint:"LP専用原稿はPR配信の対象外です。"});
 const invalid=validateRegistration(validPayload);
 if(invalid)return json(res,422,invalid);
 const {data,error}=await sb.from(TABLE)
  .update({status:"registered",registered_at:new Date().toISOString(),registered_by:user.id,updated_by:user.id,
   version:body.version+1,updated_at:new Date().toISOString()})
  .eq("tenant_id",ctx.tenantId).eq("created_by",user.id).eq("id",body.id)
  .eq("version",body.version).eq("status","draft")
  .select("id,version,status,payload,created_at,updated_at,registered_at").maybeSingle();
 if(error)return errorOut(error);
 if(!data)return json(res,409,{error:"conflict",hint:"登録状態を確認できません。再読込してください。"});
 return json(res,200,{ready:true,item:toPublic(data),note:"社内PRの本登録が完了しました。PR TIMESへの投稿・公開ではありません。"});
}

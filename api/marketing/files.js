import {randomUUID} from "node:crypto";
import {json,readJson,methodNotAllowed} from "../../lib/http.js";
import {requireUser} from "../../lib/auth.js";
import {gwContext,accessOf} from "../../lib/gw.js";
import {admin} from "../../lib/supabase.js";
import {BUCKET,MAX_BYTES,UUID,validName,assetPath,validateAsset,checkStored} from "../../lib/marketing-file-assets.js";
import {validSlug} from "../../js/marketing-lp-sites.js";
import {archiveAsset,archiveStatus} from "../../lib/marketing-drive-archive.js";
const PR="gw_marketing_pr_drafts",LP="gw_marketing_lps";
const PR_FIELDS="id,created_by,version,status,payload,created_at,updated_at,registered_at";
const shape=p=>({id:p.id,version:p.version,status:p.status,payload:p.payload,createdAt:p.created_at,updatedAt:p.updated_at,registeredAt:p.registered_at});
const today=()=>new Date(Date.now()+9*3600000).toISOString().slice(0,10);
const actualDate=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x&&x<=today();
export default async function handler(req,res){
 res.setHeader("Cache-Control","no-store");
 if(!["GET","POST"].includes(req.method))return methodNotAllowed(res,["GET","POST"]);
 const user=await requireUser(req,res);if(!user)return;
 const ctx=await gwContext(user.id);if(!ctx.tenantId||!accessOf(ctx).marketing)return json(res,403,{error:"forbidden"});
 const read=req.method==="GET",q=new URL(req.url||"/","https://localhost").searchParams,b=read?Object.fromEntries(q):await readJson(req);
 if(!read&&process.env.VERCEL_ENV!=="production")return json(res,403,{error:"preview_read_only"});
 if(read&&q.get("driveStatus")==="1")return json(res,200,await archiveStatus(ctx.tenantId));
 if(!b||typeof b!=="object"||!UUID.test(b.pr||""))return json(res,400,{error:"invalid_reference"});
 const sb=admin(),tenant=x=>x.eq("tenant_id",ctx.tenantId);
 const fail=()=>json(res,503,{error:"file_store_unavailable",hint:"ファイル保存先・接続を確認してください。"});
 try{
  const pr=await tenant(sb.from(PR).select(PR_FIELDS)).eq("id",b.pr).maybeSingle();
  if(pr.error)return fail();if(!pr.data)return json(res,404,{error:"not_found"});
  const row=pr.data,kind=b.kind,author=row.created_by;
  // Keep the original PR creator as the immutable Storage namespace and LP FK owner.
  // The current authenticated editor is still recorded in updated_by on PR changes.
  if(!UUID.test(author||""))return fail();
  const ownLP=x=>tenant(x).eq("created_by",author);
  const backup=asset=>archiveAsset(sb,{tenant:ctx.tenantId,author,pr:row.id,kind,asset});
  const backupError=()=>json(res,503,{error:"drive_backup_failed",hint:"Google Driveへの原本保存を確認できません。権限・接続を確認して再試行してください。GWのファイルは消していません。"});
  // Registration of a new verified original must not depend on a remote backup.
  // Retain a durable pending flag on the actual attached asset, not just the browser.
  const tryBackup=async meta=>{
   try{const drive=await backup(meta);if(drive)meta.drive_backup=drive;}
   catch{meta.drive_pending=true;}
  };
  const path=id=>assetPath(ctx.tenantId,author,b.pr,kind,id);
  if(read){
   if(!["html","word","pdf"].includes(kind))return json(res,400,{error:"invalid_kind"});
   let meta;
   if(kind==="word"||kind==="pdf")meta=validateAsset(row.payload?.file_assets?.[kind],kind);
   else{
    if(!UUID.test(b.lp||""))return json(res,400,{error:"invalid_reference"});
    const lp=await ownLP(sb.from(LP).select("draft,state")).eq("pr_id",b.pr).eq("id",b.lp).maybeSingle();
    if(lp.error)return fail();if(!lp.data||lp.data.state==="archived")return json(res,404,{error:"not_found"});
    meta=validateAsset(lp.data.draft?.upload,"html");
   }
   if(!meta)return json(res,404,{error:"file_not_found"});
   const signed=await sb.storage.from(BUCKET).createSignedUrl(path(meta.id),180,{download:true});
   if(signed.error||!signed.data?.signedUrl)return fail();
   return json(res,200,{url:signed.data.signedUrl,file:meta});
  }
  if(b.action==="sync_drive"){
   if(!["html","word","pdf"].includes(kind)||!UUID.test(b.assetId||""))return json(res,400,{error:"invalid_reference"});
   let current,lp;
   if(kind==="html"){
    if(!UUID.test(b.lp||""))return json(res,400,{error:"invalid_reference"});
    const r=await ownLP(sb.from(LP).select("id,version,draft,state")).eq("pr_id",row.id).eq("id",b.lp).maybeSingle();
    if(r.error)return fail();if(!r.data||r.data.state==="archived")return json(res,404,{error:"not_found"});
    lp=r.data;current=lp.draft?.upload;
   }else current=row.payload?.file_assets?.[kind];
   const meta=validateAsset(current,kind);
   if(!meta||meta.id!==b.assetId)return json(res,409,{error:"conflict"});
   let drive;try{drive=await backup(meta);}catch{return backupError();}
   if(!drive)return json(res,409,{error:"drive_not_configured",hint:"Google Driveの保存先が未設定です。"});
   const next={...meta,drive_backup:drive};
   if(lp){
    const r=await ownLP(sb.from(LP).update({draft:{...lp.draft,upload:next},version:lp.version+1,updated_at:new Date().toISOString()})).eq("id",lp.id).eq("pr_id",row.id).eq("version",lp.version).select("id,version,state").maybeSingle();
    if(r.error)return fail();return r.data?json(res,200,{lp:r.data,file:next}):json(res,409,{error:"conflict"});
   }
   const r=await tenant(sb.from(PR).update({payload:{...row.payload,file_assets:{...row.payload.file_assets,[kind]:next}},version:row.version+1,updated_at:new Date().toISOString(),updated_by:user.id})).eq("id",row.id).eq("version",row.version).select(PR_FIELDS).maybeSingle();
   if(r.error)return fail();return r.data?json(res,200,{item:shape(r.data),file:next}):json(res,409,{error:"conflict"});
  }
  if(b.action==="record_press"){
   if(!Number.isSafeInteger(b.version)||b.version!==row.version||!actualDate(b.date)||typeof b.url!=="string"||b.url.length>1900||!/^https:\/\/prtimes\.jp\/main\/html\/rd\/p\/[^?#\s]+$/.test(b.url)||b.confirmed!==true)return json(res,400,{error:"invalid_press_record",hint:"実際の配信日とPR TIMESの公開URLを確認してください。"});
   const changed=await tenant(sb.from(PR).update({payload:{...row.payload,press_record:{date:b.date,url:b.url}},version:row.version+1,updated_at:new Date().toISOString(),updated_by:user.id})).eq("id",row.id).eq("version",row.version).select(PR_FIELDS).maybeSingle();
   if(changed.error)return fail();return changed.data?json(res,200,{item:shape(changed.data)}):json(res,409,{error:"conflict"});
  }
  if(!validName(kind,b.name)||!Number.isSafeInteger(b.size)||b.size<1||b.size>MAX_BYTES)return json(res,400,{error:"invalid_file",hint:"HTML・DOCX・PDF（10MB以内）を選んでください。"});
  if(b.action==="prepare"){
   const id=randomUUID(),signed=await sb.storage.from(BUCKET).createSignedUploadUrl(path(id),{upsert:false});
   if(signed.error||!signed.data?.signedUrl)return fail();
   return json(res,200,{uploadId:id,uploadUrl:signed.data.signedUrl});
  }
  if(b.action!=="attach"||!UUID.test(b.uploadId||""))return json(res,400,{error:"invalid_action"});
  let meta;
  try{meta=await checkStored(sb,path(b.uploadId),kind,b.name,b.size);}catch{return json(res,422,{error:"invalid_file",hint:"保存したファイルの形式・容量を確認できません。"});}
  if(kind==="word"||kind==="pdf"){
   if(row.payload?.file_assets?.[kind]?.id===meta.id&&row.payload.file_assets[kind].sha256===meta.sha256)return json(res,200,{item:shape(row)});
   if(b.version!==row.version)return json(res,409,{error:"conflict"});
   try{
    if(row.payload?.file_assets?.[kind])await backup(row.payload.file_assets[kind]);
   }catch{return backupError();}
   await tryBackup(meta);
   const payload={...row.payload,file_assets:{...row.payload.file_assets,[kind]:meta}};
   const changed=await tenant(sb.from(PR).update({payload,version:row.version+1,updated_at:new Date().toISOString(),updated_by:user.id})).eq("id",row.id).eq("version",row.version).select(PR_FIELDS).maybeSingle();
   if(changed.error)return fail();return changed.data?json(res,200,{item:shape(changed.data)}):json(res,409,{error:"conflict"});
  }
  // Uploaded LPs use the existing LP state machine, not a second unrelated database.
  if(typeof b.title!=="string"||!b.title.trim()||b.title.length>120||!validSlug(b.slug))return json(res,400,{error:"invalid_lp",hint:"タイトルとURL用ページ名を確認してください。"});
  const draft={title:b.title.trim(),upload:meta};
  if(b.lp){
   if(!UUID.test(b.lp)||!Number.isSafeInteger(b.lpVersion))return json(res,400,{error:"invalid_reference"});
   const old=await ownLP(sb.from(LP).select("id,version,draft,state,slug,site_id")).eq("id",b.lp).eq("pr_id",row.id).maybeSingle();
   if(old.error)return fail();
   if(old.data?.draft?.upload?.id===meta.id&&old.data.draft.upload.sha256===meta.sha256&&old.data.slug===b.slug&&old.data.site_id==="corp"&&old.data.state!=="archived")return json(res,200,{lp:{id:old.data.id,version:old.data.version,state:old.data.state},file:old.data.draft.upload});
   if(!old.data||!old.data.draft?.upload||old.data.state==="archived"||old.data.version!==b.lpVersion||old.data.slug!==b.slug||old.data.site_id!=="corp")return json(res,409,{error:"conflict",hint:"差し替え対象・URL・更新状態を確認してください。"});
   try{await backup(old.data.draft.upload);}catch{return backupError();}
   await tryBackup(meta);
   const changed=await ownLP(sb.from(LP).update({draft,version:b.lpVersion+1,draft_version:b.lpVersion+1,updated_at:new Date().toISOString(),...(old.data.state==="review"?{state:"draft"}:{})})).eq("id",b.lp).eq("pr_id",row.id).eq("version",b.lpVersion).select("id,version,state").maybeSingle();
   if(changed.error)return fail();return changed.data?json(res,200,{lp:changed.data,file:meta}):json(res,409,{error:"conflict"});
  }
  await tryBackup(meta);
  const created=await sb.from(LP).insert({id:meta.id,tenant_id:ctx.tenantId,created_by:author,pr_id:row.id,site_id:"corp",slug:b.slug,is_default:false,draft}).select("id,version,state").single();
  if(created.error){
   if(created.error.code!=="23505")return fail();
   const prior=await ownLP(sb.from(LP).select("id,version,state,draft")).eq("id",meta.id).eq("pr_id",row.id).eq("site_id","corp").eq("slug",b.slug).maybeSingle();
   if(prior.data?.draft?.upload?.sha256===meta.sha256&&prior.data.state!=="archived")return json(res,200,{lp:{id:prior.data.id,version:prior.data.version,state:prior.data.state},file:prior.data.draft.upload});
   return json(res,409,{error:"route_conflict",hint:"URLが使用済みです。別のページ名を入力してください。"});
  }
  return json(res,200,{lp:created.data,file:meta});
 }catch{return fail();}
}

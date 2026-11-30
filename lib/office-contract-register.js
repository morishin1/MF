import { randomUUID, createHash } from "node:crypto";
import { pages, validId, validDate } from "./office-legalsign.js";
import { ymd } from "./jst.js";
import { checkDocBytes, cleanFilename } from "./hr-docs.js";
import { forbiddenMemberFilename, MEMBER_DOC_MAX_BYTES } from "./member-documents.js";
import { checkLegalSignUrl } from "./hr-offer-docs.js";
import { createOnboardingPacket, isOnboardingCase, updateOnboardingCheck, updateOnboardingSheet } from "./office-onboarding-forms.js";

export const CATEGORIES = ["renewal","promotion","original","onboarding","parttime","return","corporation","contractor","ses","offboarding"];
const RENEWALS = ["unknown","yes","no","na"];
export const resources = (preview = process.env.VERCEL_ENV === "preview") => ({
  table: "gw_office_contract_cases" + (preview ? "_preview" : ""),
  bucket: "office-contract-register" + (preview ? "-preview" : ""),
  applyBatch: "gw_office_apply_contract_batch" + (preview ? "_preview" : ""),
  preview,
});
export const closed = row => ["signed","done"].includes(row.state);
export const overdue = (row,today) => !row.archived_at && !closed(row) && !!row.due_on && row.due_on < today;
export function personKeyOf(rows) {
  const linked=new Map(rows.filter(row=>row.employee_id && row.party_id).map(row=>[row.party_id,row.employee_id]));
  return row=>row.employee_id || linked.get(row.party_id) || row.party_id;
}
export function counts(rows,today = ymd()) {
  const personKey=personKeyOf(rows);
  const active=rows.filter(row=>!row.archived_at);
  const unique = predicate => new Set(active.filter(predicate).map(personKey)).size;
  return {total:unique(()=>true), open:unique(row=>!closed(row)), overdue:unique(row=>overdue(row,today)),
    today:unique(row=>!closed(row) && row.due_on === today), sent:unique(row=>row.state === "sent")};
}
export function problem(status, hint) { throw Object.assign(new Error(hint),{status,hint}); }
const vendorHosts="vwsbiz.com,*.vwsbiz.com,legalsign-biz.com,*.legalsign-biz.com";
function documentLink(value) {
  const allowed=process.env.LEGALSIGN_ALLOWED_HOSTS?.trim() || vendorHosts;
  const checked=checkLegalSignUrl(value,{LEGALSIGN_ALLOWED_HOSTS:allowed});
  if(checked.error) problem(400,checked.error);
  const url=new URL(checked.url);
  if(url.port || (url.pathname==="/" && !url.search && !url.hash) || /^\/(?:login|signin)\/?$/i.test(url.pathname))
    problem(400,"LegalSignで対象の書類を開き、その書類専用のURLを入力してください。");
  return checked.url;
}
export function officeDocumentLink(row) {
  if(!row.legalsign_office_url) problem(404,"書類の管理用URLが登録されていません。");
  return {url:documentLink(row.legalsign_office_url)};
}
const conflict = () => problem(409,"別の担当者が更新しました。台帳を再読み込みしてください。");
const tidy = (v,max,required=false) => {
  const text = typeof v === "string" ? v.trim() : "";
  if ((required && !text) || text.length > max) problem(400,"文字数と必須項目を確認してください。");
  return text;
};
function dateField(value) {
  if (value == null || value === "") return null;
  if (!validDate(value)) problem(400,"日付が正しくありません。");
  return value;
}
export function editFields(body) {
  const period_from=dateField(body.period_from), period_to=dateField(body.period_to);
  if (period_from && period_to && period_from > period_to) problem(400,"契約終了日は開始日以降で入力してください。");
  if (!CATEGORIES.includes(body.category) || !RENEWALS.includes(body.renewal)) problem(400,"手続き区分と更新有無を確認してください。");
  const recipient_email=tidy(body.recipient_email,254) || null;
  if(recipient_email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient_email)) problem(400,"署名依頼のメールアドレスを確認してください。");
  return {recipient_email,title:tidy(body.title,150,true),category:body.category,reference:tidy(body.reference,60),period_from,period_to,
    due_on:dateField(body.due_on),renewal:body.renewal,note:tidy(body.note,1500),needs_signature:body.needs_signature===true,priority:body.priority===true};
}
export const fileInfo = f => ({id:f.id,name:f.name,kind:f.kind,at:f.at});
export const ownerQuery = (sb,r,tenant) => sb.from(r.table).select("*").eq("tenant_id",tenant);
const objectPath = (row,id) => [row.tenant_id,row.id,id+".pdf"].join("/");
async function one(query) {
  const {data,error}=await query.maybeSingle();
  if(error) throw error;
  if(!data) problem(404,"対象の記録が見つかりません。");
  return data;
}
export async function rowsOf(sb,r,tenant) {
  return await pages(()=>ownerQuery(sb,r,tenant).order("created_at").order("id"));
}
export async function fileUrl(sb,r,row,id,download=false) {
  const f=row.files.find(item=>item.id===id);
  if(!f) problem(404,"ファイルが見つかりません。");
  const {data,error}=await sb.storage.from(r.bucket).createSignedUrl(objectPath(row,id),90,download?{download:f.name}:undefined);
  if(error || !data?.signedUrl) problem(503,"PDFを開けませんでした。");
  return {url:data.signedUrl,filename:f.name};
}
function memberFiles(row) {
  if(!row.archived_at || row.state==="done") return row.files;
  return row.files.filter(file=>file.kind==="signed");
}
export async function memberResult(sb,r,tenant,employeeId,query,retired=false) {
  const own = () => {
    let q=ownerQuery(sb,r,tenant).eq("employee_id",employeeId);
    return retired?q.eq("category","offboarding"):q;
  };
  if(query.has("file") || query.get("legal")==="sign") {
    if(!validId(query.get("case"))) problem(404,"書類が見つかりません。");
    const row=await one(own().eq("id",query.get("case")));
    if(query.get("legal")==="sign") {
      if(row.archived_at || row.state!=="sent" || !row.legalsign_signer_url) problem(404,"利用できる署名リンクがありません。");
      return {url:documentLink(row.legalsign_signer_url)};
    }
    if(!validId(query.get("file"))) problem(404,"ファイルが見つかりません。");
    return await fileUrl(sb,r,{...row,files:memberFiles(row)},query.get("file"),query.get("download")==="1");
  }
  const all=await pages(()=>own().order("created_at",{ascending:false}).order("id"));
  const rows=all.map(row=>({id:row.id,title:row.title,state:row.archived_at?"archived":row.state,
    due_on:row.archived_at?null:row.due_on,hasSigningLink:!row.archived_at && row.state==="sent" && !!row.legalsign_signer_url,
    files:memberFiles(row).map(fileInfo)}));
  return {preview:r.preview,today:ymd(),rows:rows.filter(row=>row.files.length || row.state==="sent")};
}
export const handleError = (res,json,e) => json(res,e.status||503,{hint:e.hint||"契約台帳に接続できませんでした。再読み込みしてください。"});
async function account(sb,tenant,id) {
  if(!validId(id)) problem(400,"本人のアカウントを選んでください。");
  const e=await one(sb.from("gw_employees").select("id,display_name,email,user_id,status").eq("tenant_id",tenant).eq("id",id));
  if(!e.user_id) problem(409,"ログイン可能な本人アカウントを選んでください。");
  return e;
}
function changeState(row, next, actor, now, confirmed, canFiles) {
  if(row.prepared_by && row.prepared_by!==actor) problem(409,"ほかの担当者が送付を準備しています。");
  if(!["new","checking","sent","done"].includes(next)) problem(400,"締結済みにするには締結済みPDFを登録してください。");
  if(next===row.state && !row.prepared_by) return {};
  const regulated=row.prepared_by || row.state==="sent" || closed(row) || next==="sent" || next==="done";
  if(regulated && !canFiles) problem(403,"契約書類を扱う権限が必要です。");
  if(regulated && confirmed!==true) problem(400,"書類と現在の送付状況を確認してください。");
  const reset={prepared_by:null,prepared_at:null,legalsign_signer_url:null};
  if(next==="sent") {
    if(closed(row)) problem(409,"完了した行は確認中に戻してから署名依頼を記録してください。");
    const current=row.files.at(-1);
    return {...reset,state:next,needs_signature:true,sent_at:now,sent_file_id:row.sent_file_id||(current?.kind==="document"?current.id:null)};
  }
  if(next==="done") {
    if(row.needs_signature || !row.files.length) problem(409,"確認したPDFを登録してください。署名が必要な手続きは締結済みPDFで完了します。");
    return {...reset,state:next};
  }
  return {...reset,state:next,sent_file_id:null,sent_at:null,signed_at:null};
}
function changeLink(row,b) {
  const field=b.kind==="office"?"legalsign_office_url":b.kind==="signer"?"legalsign_signer_url":null;
  if(!field || typeof b.url!=="string") problem(400,"リンクの種類とURLを確認してください。");
  const url=b.url.trim()?documentLink(b.url):null;
  if(url && b.kind==="signer") {
    if(row.state!=="sent" || !row.employee_id || b.confirmRecipient!==true) problem(409,"署名待ちの書類と、紐付け済みの本人の宛先を確認してください。");
    if(url===row.legalsign_office_url) problem(400,"担当者の管理画面とは別の、本人専用の署名URLを指定してください。");
  }
  if(url && b.kind==="office" && url===row.legalsign_signer_url) problem(400,"Office用には管理者が開く書類のURLを指定してください。");
  return {[field]:url};
}
function archiveChanges(row,restore,actor,now,confirmed,canFiles) {
  if((row.files.length || row.state==="sent" || row.prepared_by) && !canFiles) problem(403,"この行の公開状態を変更する権限が必要です。");
  if(restore!==!!row.archived_at) conflict();
  if(confirmed!==true) problem(400,"対象の行を確認してください。");
  if(restore) return {archived_at:null,archived_by:null};
  if(row.prepared_by && row.prepared_by!==actor) problem(409,"ほかの担当者が送付を準備しています。先に送付状況を確認してください。");
  return {archived_at:now,archived_by:actor,prepared_by:null,prepared_at:null,legalsign_signer_url:null,...(row.prepared_by?{sent_file_id:null}:{})};
}

export async function writeBatch(sb,r,tenant,actor,b,canFiles) {
  const {operation,items,fields={}}=b;
  if(b.confirmed!==true || !["edit","archive","restore"].includes(operation) || !Array.isArray(items) || !items.length)
    problem(400,"選択した契約と操作を確認してください。");
  if(!fields || typeof fields!=="object" || Array.isArray(fields)) problem(400,"変更する項目を確認してください。");
  const keys=Object.keys(fields);
  if(keys.some(k=>!["due_on","renewal","state"].includes(k)) || (operation==="edit")!==Boolean(keys.length))
    problem(400,"変更する項目を選んでください。");
  const values={};
  if(Object.hasOwn(fields,"due_on")) values.due_on=dateField(fields.due_on);
  if(Object.hasOwn(fields,"renewal")){
    if(!RENEWALS.includes(fields.renewal)) problem(400,"更新有無を選んでください。");
    values.renewal=fields.renewal;
  }
  if(Object.hasOwn(fields,"state") && !["new","checking","sent","done"].includes(fields.state))
    problem(400,"締結済みにするには個別に締結済みPDFを登録してください。");
  const expected=new Map();
  for(const item of items){
    if(!validId(item?.id) || !Number.isSafeInteger(item.revision) || item.revision<1 || expected.has(item.id.toLowerCase()))
      problem(400,"対象の行を選び直してください。");
    expected.set(item.id.toLowerCase(),item.revision);
  }
  const ids=[...expected.keys()], updates=[], now=new Date().toISOString();
  // Bound each GET's URL length. All writes go through a single transaction.
  for(let i=0;i<ids.length;i+=40){
    const group=ids.slice(i,i+40);
    const {data:rows,error}=await ownerQuery(sb,r,tenant).in("id",group);
    if(error) throw error;
    if(rows.length!==group.length) conflict();
    for(const row of rows){
      if(row.revision!==expected.get(row.id)) problem(409,row.party_name+" の行が更新されています。選び直してください。");
      let patch;
      try{
        if(operation==="edit"){
          if(row.archived_at) problem(409,"削除済みの行は先に一覧に戻してください。");
          patch={...values};
          if(Object.hasOwn(fields,"state") && row.state!==fields.state)
            Object.assign(patch,changeState(row,fields.state,actor,now,b.confirmed,canFiles));
        }else patch=archiveChanges(row,operation==="restore",actor,now,b.confirmed,canFiles);
      }catch(e){
        if(!e.hint) throw e;
        problem(e.status,row.party_name+"（"+row.title+"）　"+e.hint);
      }
      for(const key of Object.keys(patch)) if(patch[key]===(row[key]??null)) delete patch[key];
      updates.push({id:row.id,revision:row.revision,patch});
    }
  }
  const result=await sb.rpc(r.applyBatch,{p_tenant:tenant,p_actor:actor,p_items:updates});
  if(result.error?.code==="40001" || result.error?.code==="40P01") conflict();
  if(result.error) throw result.error;
  return {changed:result.data,selected:items.length};
}
export async function startOnboardingSheet(sb,r,tenant,actor,id) {
  if(!validId(id)) problem(400,"入社者を選んでください。");
  const p=await one(sb.from("gw_procedures").select("id,employee_id,target_on,status")
    .eq("tenant_id",tenant).eq("id",id).eq("kind","onboarding"));
  if(["cancelled","done"].includes(p.status)) problem(409,"この入社手続きはすでに終了しています。");
  const e=await one(sb.from("gw_employees").select("id,display_name,employment_type")
    .eq("tenant_id",tenant).eq("id",p.employee_id));
  if(e.employment_type==="業務委託") problem(400,"雇用の入社手続きを選んでください。");
  const {data:matches,error}=await ownerQuery(sb,r,tenant).eq("employee_id",e.id).in("category",["onboarding","parttime"]);
  if(error) throw error;
  const active=matches.filter(row=>!row.archived_at);
  if(active.length>1) problem(409,"複数の入社記録があります。対象の契約を選び直してください。");
  if(active.length===1) return {id:active[0].id,created:false};
  const category=["アルバイト","パート","パートタイム"].includes(e.employment_type)?"parttime":"onboarding";
  // A procedure has one stable id even when two Office users open its first sheet together.
  const inserted=await sb.from(r.table).insert({id:p.id,tenant_id:tenant,party_id:e.id,employee_id:e.id,party_name:e.display_name,
    category,title:"入社時の労働契約書",state:"new",renewal:"unknown",needs_signature:true,onboarding_checks:{startDate:p.target_on || ""},updated_by:actor});
  if(inserted.error?.code==="23505") {
    const existing=await one(ownerQuery(sb,r,tenant).eq("id",p.id));
    if(existing.employee_id===e.id && !existing.archived_at && isOnboardingCase(existing)) return {id:existing.id,created:false};
    conflict();
  }
  if(inserted.error) throw inserted.error;
  return {id:p.id,created:true};
}

export async function writeCase(sb,r,tenant,actor,b,canFiles) {
  if(!validId(b.id)) problem(400,"対象の行を選び直してください。");
  const now=new Date().toISOString();
  const scope=()=>ownerQuery(sb,r,tenant).eq("id",b.id);
  if(b.action==="create") {
    const fields=editFields(b);
    let emp=null, party=tidy(b.party_name,120), partyId=b.id;
    if(b.sameParty) {
      if(!validId(b.sameParty)) problem(400,"対象者を確認してください。");
      const base=await one(ownerQuery(sb,r,tenant).eq("id",b.sameParty));
      if(base.archived_at) problem(409,"削除済みの行です。対象者を選び直してください。");
      emp=base.employee_id;party=base.party_name;partyId=base.party_id;
    } else if(b.employee_id) {
      const e=await account(sb,tenant,b.employee_id);emp=e.id;party=e.display_name;partyId=e.id;
    }
    if(!party) problem(400,"氏名または契約法人名を入力してください。");
    const {error}=await sb.from(r.table).insert({...fields,id:b.id,tenant_id:tenant,party_id:partyId,employee_id:emp,party_name:party,state:"new",updated_by:actor});
    if(error?.code==="23505") {
      const existing=await one(scope());
      if(existing.updated_by===actor && existing.title===fields.title && existing.party_name===party) return {id:b.id};
      conflict();
    }
    if(error) throw error;
    return {id:b.id};
  }
  const row=await one(scope());
  if(["prepareFile","attach","reserve","sent","release","link","finish","legalLink"].includes(b.action) && !canFiles) problem(403,"契約書類を扱う権限が必要です。");
  if(row.archived_at && b.action!=="restore") problem(409,"この行は削除済みです。編集するには一覧に戻してください。");
  if(b.action==="attach" && validId(b.fileId) && row.files.some(f=>f.id===b.fileId)) return {id:row.id};
  if(!Number.isInteger(b.revision) || row.revision!==b.revision) conflict();
  let changes, newPacketPath;
  if(b.action==="archive" || b.action==="restore") {
    changes=archiveChanges(row,b.action==="restore",actor,now,b.confirmed,canFiles);
  } else if(b.action==="state") {
    changes=changeState(row,b.state,actor,now,b.confirmed,canFiles);
  } else if(b.action==="legalLink") {
    changes=changeLink(row,b);
  } else if(b.action==="onboardingCheck") {
    changes={onboarding_checks:updateOnboardingCheck(row,b.key,b.checked)};
  } else if(b.action==="onboardingSheet") {
    changes={onboarding_checks:updateOnboardingSheet(row,b.fields)};
  } else if(b.action==="link") {
    if(row.employee_id || b.confirmRecipient!==true) problem(409,"氏名とアカウントを確認してください。");
    const e=await account(sb,tenant,b.employee_id);
    changes={employee_id:e.id};
  } else if(b.action==="save") {
    const fields=editFields({...b, recipient_email:canFiles?b.recipient_email:row.recipient_email});
    if((row.prepared_by || row.state==="sent" || closed(row)) && (fields.recipient_email!==row.recipient_email || fields.needs_signature!==row.needs_signature || fields.title!==row.title || fields.category!==row.category))
      problem(409,"送付準備中・送付済み・完了した書面の種類や署名設定は固定されています。");
    // Changing the kind of an already published file could alter retiree visibility.
    if(row.employee_id && row.files.length && fields.category!==row.category) problem(409,"公開後の手続き区分は変更できません。");
    changes=fields;
  } else if(b.action==="prepareFile" || b.action==="attach") {
    if(!["document","signed"].includes(b.kind) || !b.filename || !/\.pdf$/i.test(b.filename) || forbiddenMemberFilename(b.filename)
      || !Number.isSafeInteger(b.size) || b.size<=0 || b.size>MEMBER_DOC_MAX_BYTES) problem(400,"10MB以内の契約書PDFを選んでください。");
    const final=b.kind==="signed";
    if(final && row.prepared_by && row.prepared_by!==actor) problem(409,"ほかの担当者が送付を準備しています。");
    if((closed(row) && !(final && row.state==="done")) || (final && b.confirmSigned!==true) ||
       (!final && (row.prepared_by || (row.state==="sent" && row.files.length)))) problem(409,"書面の状態と締結確認を確かめてください。");
    const storage=sb.storage.from(r.bucket);
    if(b.action==="prepareFile") {
      const fileId=randomUUID();
      const {data,error}=await storage.createSignedUploadUrl(objectPath(row,fileId),{upsert:false});
      if(error || !data?.signedUrl) throw error||Error();
      return {fileId,uploadUrl:data.signedUrl};
    }
    if(!validId(b.fileId)) problem(400,"アップロードをやり直してください。");
    const path=objectPath(row,b.fileId);
    const {data,error}=await storage.download(path);
    if(error || !data) problem(409,"ファイルの転送を確認できません。");
    const bytes=Buffer.from(await data.arrayBuffer());
    if(checkDocBytes(bytes).format!=="pdf" || bytes.length!==b.size) {
      if(checkDocBytes(bytes).format!=="pdf") await storage.remove([path]);
      problem(400,"PDFの形式またはサイズが一致しません。");
    }
    const doc={id:b.fileId,name:cleanFilename(b.filename),kind:b.kind,at:now,sha256:createHash("sha256").update(bytes).digest("hex"),actor};
    changes={files:[...row.files,doc],state:final?"signed":(row.state==="new"?"checking":row.state)};
    if(final) Object.assign(changes,{needs_signature:true,signed_at:now,prepared_by:null,prepared_at:null,legalsign_signer_url:null});
  } else if(b.action==="reserve") {
    const sheetPacket=b.confirmOnboardingSignature===true && isOnboardingCase(row) && validId(b.contractFileId);
    if((!row.needs_signature && !sheetPacket) || closed(row) || row.state==="sent" || row.prepared_by || !row.files.length) problem(409,"署名待ち・準備中の依頼とPDFを確認してください。");
    if(row.files.at(-1).kind==="signed") problem(409,"次に送付する契約書PDFを登録してください。");
    const recipient=(sheetPacket && tidy(b.recipient_email,254)) || row.recipient_email || (row.employee_id ? (await account(sb,tenant,row.employee_id)).email : null);
    if(!recipient || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient)) problem(400,"署名依頼の宛先を入力して保存してください。");
    changes={recipient_email:recipient,prepared_by:actor,prepared_at:now,sent_file_id:row.files.at(-1).id};
    if(sheetPacket) changes.needs_signature=true;
    if(b.contractFileId!=null) {
      if(!validId(b.contractFileId)) problem(400,"労働契約書を選んでください。");
      const packet=await createOnboardingPacket(sb,r,row,b.contractFileId,actor,now);
      changes.sent_file_id=packet.file.id;
      if(packet.newPath) { newPacketPath=packet.newPath; changes.files=[...row.files,packet.file]; }
    }
  } else if(b.action==="sent" || b.action==="release") {
    if(!row.prepared_by || (row.prepared_by!==actor && b.action!=="release") || b.confirmed!==true) problem(409,"担当者とLegalSignの送付状況を確認してください。");
    changes={prepared_by:null,prepared_at:null};
    if(b.action==="sent") Object.assign(changes,{state:"sent",sent_at:now});
    else changes.sent_file_id=null;
  } else if(b.action==="finish") {
    changes=changeState(row,"done",actor,now,true,canFiles);
  } else problem(400,"操作が正しくありません。");
  const {data,error}=await sb.from(r.table).update({...changes,revision:row.revision+1,updated_at:now,updated_by:actor})
    .eq("tenant_id",tenant).eq("id",row.id).eq("revision",row.revision).select("id").maybeSingle();
  if(error && newPacketPath) {
    // A lost response can follow a successful write. Keep any PDF already attached.
    const latest=await scope().maybeSingle();
    if(!latest.error) {
      if(latest.data?.files.some(f=>f.id===changes.sent_file_id)) return {id:row.id};
      await sb.storage.from(r.bucket).remove([newPacketPath]);
    }
  }
  if(error) throw error;
  if(!data) {
    if(newPacketPath) await sb.storage.from(r.bucket).remove([newPacketPath]);
    conflict();
  }
  return {id:row.id};
}

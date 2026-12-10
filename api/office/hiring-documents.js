// Office人事労務が正式な労働条件通知書・契約書を準備するための最小受付。
// 面談・採用判断・履歴・給与の値は返さない。給与が見えない人は書類APIにも入れない。
import {createHash} from 'node:crypto';
import {officeAgreementSource,readPdfFlowSummaries} from '../../lib/hr-pdf-flow-guard.js';
import {requireUser} from '../../lib/auth.js';
import {gwContext,canOfficeHr,canSeeSalary} from '../../lib/gw.js';
import {admin} from '../../lib/supabase.js';
import {officeHistory,officeRequest,officeRequestSource,officeTask,RECEIVED} from '../../lib/hr-office-queue.js';
import {progressRecord,readProgressEvents} from '../../lib/hr-progress.js';
import {json,readJson,methodNotAllowed} from '../../lib/http.js';
import {offerTypeLabel} from '../../lib/hr-offer-types.js';
import {officeHandoffSummary,OFFICE_DOC_KINDS} from '../../lib/hr-office-handoff.js';
export function createHandler(deps={}){
 const D={requireUser,gwContext,admin,canSeeSalary,...deps};
 return async function handler(req,res){
 res.setHeader('Cache-Control','private,no-store');
 const user=await D.requireUser(req,res);if(!user)return;
 const ctx=await D.gwContext(user.id);
 if(!ctx.tenantId||!canOfficeHr(ctx))return json(res,403,{error:'forbidden',hint:'Office人事労務の権限が必要です。'});
 if(!['GET','POST'].includes(req.method))return methodNotAllowed(res,['GET','POST']);
 const receiving=req.method==='POST',b=receiving?await readJson(req):null;
 if(receiving&&(b?.action!=='receive'||typeof b.requestKey!=='string'||!b.requestKey||!/^[a-f0-9-]{36}$/i.test(b.id||'')))return json(res,400,{error:'invalid_request'});
 const sb=D.admin();
 const unavailable=()=>json(res,503,{ready:false,error:'not_ready',hint:'HRからの依頼状況を確認できません。再読み込みしてください。'});
 const history=await officeHistory(sb,ctx.tenantId,b?.id);
 if(!history)return unavailable();
 const applicants=()=>sb.from('gw_hr_applicants')
   .select('id,name,email,stage,status,decision,lead_category,offer_type,employee_id,updated_at')
   .eq('tenant_id',ctx.tenantId);
 const all=new Map();
 if(receiving){
   const r=await applicants().eq('id',b.id);
   if(r.error)return unavailable();
   for(const a of r.data||[])all.set(a.id,a);
 }else{
   for(let from=0;;from+=500){
     const r=await applicants().eq('decision','hired').order('id').range(from,from+499);
     if(r.error)return unavailable();
     for(const a of r.data||[])all.set(a.id,a);
     if((r.data||[]).length<500)break;
   }
   const extra=[...history.manual].filter(id=>!all.has(id));
   for(let start=0;start<extra.length;start+=100){
     const r=await applicants().in('id',extra.slice(start,start+100));
     if(r.error)return unavailable();
     for(const a of r.data||[])all.set(a.id,a);
   }
 }
 let rows=[...all.values()].filter(a=>!['declined','position_closed','passed'].includes(a.status)
   &&a.offer_type!=='training'&&a.lead_category!=='mugendojo');
 const ids=rows.map(a=>a.id);let documents=[],oldOffers=null,pdf,events;
 if(ids.length){
   // 新しいPDFに加えて、移行前の旧オファー（gw_hr_offers）も確認する。
   const [d,legacy,flows,progress]=await Promise.all([
     sb.from('gw_hr_candidate_documents')
       .select('applicant_id,kind,status,created_at')
       .eq('tenant_id',ctx.tenantId).in('applicant_id',ids)
       .in('status',['draft','published'])
       .order('created_at',{ascending:false}).limit(1000),
     sb.from('gw_hr_offers')
       .select('applicant_id,notice_pdf_path,sent_at,accepted_at,handoff_at,declined_at,revoked_at,created_at,version')
       .eq('tenant_id',ctx.tenantId).in('applicant_id',ids)
       .order('version',{ascending:false}).limit(1000),
     readPdfFlowSummaries(sb,ctx.tenantId,ids),readProgressEvents(sb,ctx.tenantId,ids)
   ]);
   if(!progress.ready)return unavailable();
   events=progress.events;
   if(!flows.ready)return json(res,503,{ready:false,error:'pdf_flow_unavailable',hint:'本人の回答状況を確認できません。再読み込みしてください。'});
   pdf=flows;
   rows=rows.filter(a=>!['declined','cancelled'].includes(pdf.byApplicant.get(a.id)?.phase));
   if(d.error)return json(res,503,{ready:false,error:'not_ready',hint:'書類の状況を確認できません。管理者にご連絡ください。'});
   documents=d.data||[];
   // ページ上限まで達した場合、未取得を「未アップロード」と誤判定しない。
   if(documents.length>=1000)return json(res,503,{ready:false,error:'documents_truncated',
     hint:'書類が多いため全件を確認できませんでした。管理者にご連絡ください。'});
   // 旧DBの列が未適用なら「未アップロード」と誤表示せず「HRで確認」とする。
   if(!legacy.error)oldOffers=legacy.data||[];
 }
 const candidates=rows.map(a=>{
   const applicantDocs=documents.filter(d=>d.applicant_id===a.id);
   const offers=oldOffers?.filter(o=>o.applicant_id===a.id)??null;
   const offer=offers?.find(o=>!o.revoked_at),flow=pdf.byApplicant.get(a.id);
   const progress=progressRecord(a,events,flow);
   const source=officeRequestSource(a,progress,pdf,offer);
   // 依頼取り消し・選考への差し戻しを反映。完了済みの契約書は引き続き参照できる。
   if(!source&&!(a.decision==='hired'&&(a.employee_id||a.status==='done'||flow?.phase==='joined')))return null;
   const request=officeRequest(a,source,progress,flow,offer,history);
   const agreementSource=officeAgreementSource(a,pdf,offer);
   const joined=flow?.phase==='joined';
   const status=joined?'done':agreementSource?'accepted':a.status==='accepted'?null:a.status;
   const workflow=officeHandoffSummary({...a,status},applicantDocs,offers);
   // Officeの表示は「アップロード済／未アップロード」の二値だけ。
   // draft / published は両方ともアップロード済として扱い、署名や契約完了を推定しない。
   const uploadedKinds=Object.fromEntries(OFFICE_DOC_KINDS.map(kind=>[kind,
     applicantDocs.some(doc=>doc.kind===kind)]));
   // 契約書が主書類。労働条件通知書は別紙を保管するときだけ追加。
   const primaryKind=a.decision==='hired'?workflow.contractKind||null:null;
   const nextAction=officeTask(a,source,primaryKind,uploadedKinds,flow);
   const availableKinds=primaryKind==='employment_contract'
     ?['employment_contract','terms']
     :primaryKind==='contractor_contract'?['contractor_contract']:[];
   return {id:a.id,name:a.name,email:a.decision==='hired'?a.email||null:null,request,nextAction,preliminary:a.decision!=='hired',
     plannedCategory:offerTypeLabel(a.offer_type)||'未設定',
     stage:a.stage,status:a.status,updatedAt:a.updated_at,
     agreementSource,workflow,uploadedKinds,primaryKind,availableKinds};
 }).filter(Boolean).sort((a,b)=>Number(!!b.request?.isNew)-Number(!!a.request?.isNew)
   ||String(b.request?.at||b.updatedAt||'').localeCompare(String(a.request?.at||a.updatedAt||'')));
 if(receiving){
   const request=candidates.find(a=>a.id===b.id)?.request;
   if(!request||request.key!==b.requestKey)return json(res,409,{error:'stale',hint:'依頼が変更されています。一覧を再読み込みしてください。'});
   if(request.isNew){
     // 複数の担当者が同時に受け取っても、同一依頼の受取記録は最初の1件だけにする。
     const receiptId=createHash('sha256').update(JSON.stringify([RECEIVED,ctx.tenantId,b.id,request.key])).digest('hex').slice(0,32);
     const saved=await sb.from('gw_hr_timeline').insert({id:receiptId,tenant_id:ctx.tenantId,applicant_id:b.id,
       event_key:RECEIVED,label:'OFFICEが依頼を受け取りました',detail:request.key,created_by:user.id,occurred_at:new Date().toISOString()});
     if(saved.error&&saved.error.code!=='23505')return unavailable();
   }
   return json(res,200,{ok:true});
 }
 const newCount=candidates.filter(a=>a.request?.isNew).length;
 // 画面の未対応件数も書類の有無で数える（旧フローの公開・署名待ちを混ぜない）。
 const pending=candidates.filter(a=>{
   if(a.workflow.completed)return false;
   // 区分が未設定の候補者の書類を勝手に決めない。
   return Boolean(a.primaryKind&&!a.uploadedKinds[a.primaryKind]);
 }).length;
 return json(res,200,{ready:true,candidates,pending,newCount,canManageDocuments:D.canSeeSalary(ctx),
   note:'内定によって労働契約が成立する場合は、内定時に必要な労働条件を明示してください。アップロードや公開だけでは本人の合意・署名にはなりません。'});
 };}
export default createHandler();

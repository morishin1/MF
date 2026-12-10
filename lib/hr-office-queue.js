// HR のタブと OFFICE の受付で同じ判定を使う。書類準備の依頼は本人の承諾を意味しない。
import {officeAgreementSource} from './hr-pdf-flow-guard.js';
import {PROGRESS_EVENT} from './hr-progress.js';

export const RECEIVED='office_request_received';
export function officeRequestSource(a,progress,pdf,offer){
  const flow=pdf.byApplicant.get(a.id);
  if(a.lead_category==='mugendojo'||a.offer_type==='training'||a.employee_id||
    ['rejected','hold'].includes(a.decision)||['declined','passed','position_closed','done'].includes(a.status)||
    ['declined','cancelled','joined'].includes(flow?.phase))return null;
  if(officeAgreementSource(a,pdf,offer))return 'agreement';
  if(a.decision==='hired'&&offer?.handoff_at&&!offer.revoked_at&&!offer.declined_at)return 'handoff';
  if(progress.manualProgress)return progress.manualProgress.phase==='office'?'manual':null;
  // 採用決定時に既存の書類準備依頼が送られる。送信失敗時もこの一覧で確認できる。
  return a.decision==='hired'?'hired':null;
}

// 採用決定前の明示的な依頼も探す。履歴だけでは表示せず、最新の状態と照合する。
export async function officeHistory(sb,tenantId,onlyId){
  const manual=new Set(),hired=new Map(),receipts=new Map();
  for(let from=0;;from+=1000){
    let q=sb.from('gw_hr_timeline').select('id,applicant_id,event_key,detail,occurred_at')
      .eq('tenant_id',tenantId).in('event_key',[PROGRESS_EVENT,'decision_hired',RECEIVED]);
    if(onlyId)q=q.eq('applicant_id',onlyId);
    const {data,error}=await q.order('occurred_at',{ascending:false}).order('id',{ascending:false}).range(from,from+999);
    if(error)return null;
    for(const e of data||[]){
      const id=e.applicant_id;
      if(e.event_key===PROGRESS_EVENT){
        try{if(JSON.parse(e.detail)?.phase==='office')manual.add(id);}catch{/* 古い形式は対象外 */}
      }else if(e.event_key==='decision_hired'&&!hired.has(id))hired.set(id,e);
      else if(e.event_key===RECEIVED)receipts.set(id+'/'+e.detail,e.occurred_at);
    }
    if((data||[]).length<1000)return {manual,hired,receipts};
  }
}

export function officeRequest(a,source,progress,flow,offer,history){
  if(!source)return null;
  const decision=history.hired.get(a.id);
  // メモ変更等で更新される updated_at は使わない。再依頼・本人承諾は別の受付。
  const [revision,at]=source==='agreement'?[flow?.id||offer?.version,flow?.acceptedAt||offer?.accepted_at]
    :source==='handoff'?[offer.version,offer.handoff_at]
    :source==='manual'?[progress.progressRevision,progress.manualProgress.recordedAt]
    :[decision?.id||a.id,decision?.occurred_at];
  const key=[source,revision,at].join(':');
  const receivedAt=history.receipts.get(a.id+'/'+key)||null;
  return {source,key,at:at||null,receivedAt,isNew:!receivedAt,
    message:source==='manual'?progress.manualProgress.officeMessage||'':''};
}

export function officeTask(a,source,primaryKind,uploaded,flow){
  if(!source)return '';
  if(!a.offer_type)return 'HRに採用区分を確認する';
  const contractor=['contractor','spot'].includes(a.offer_type);
  if(a.decision!=='hired')return contractor?'HRに委託条件と稼働開始日を確認する':'HRに雇用条件と入社予定日を確認する';
  if(flow?.phase==='terms_preparing')return '労働条件通知書を準備する';
  if(flow?.phase==='terms_waiting')return '労働条件への本人の回答を確認する';
  if(!uploaded[primaryKind])return contractor?'委託条件を確認し、業務委託契約書を準備する':'雇用条件を確認し、雇用契約書を準備する';
  if(source!=='agreement')return 'HRに本人の回答状況を確認する';
  return contractor?'契約締結と稼働開始日を確認する':'契約締結と入社準備の進捗を確認する';
}

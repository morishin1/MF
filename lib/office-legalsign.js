import { checkLegalSignUrl } from "./hr-offer-docs.js";
import { normalizeEvidence } from "./hr-contract.js";

export const HANDOFFS = "gw_office_legalsign_handoffs";
export const validId = value => typeof value === "string" && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value);
export const validDate = s => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0,10) === s;

export function missingPreviewTable(error, preview) {
  return preview && ["PGRST205","42P01"].includes(error?.code) && String(error.message).includes(HANDOFFS);
}
export async function pages(makeQuery, allowMissing = false) {
  const all = [], size = 250;
  for (let start=0; ; start+=size) {
    const {data,error} = await makeQuery().range(start,start+size-1);
    if (missingPreviewTable(error,allowMissing)) return [];
    if (error || !Array.isArray(data)) throw error || Error("list unavailable");
    all.push(...data);
    if (data.length<size) return all;
  }
}

export function command(body) {
  const { action, employeeId, requestId, previousId=null, revision, title, dueOn=null } = body;
  if (!["share","confirm","file","withdraw"].includes(action) || !validId(employeeId) || !validId(requestId)
    || (previousId!==null && !validId(previousId)) || !Number.isSafeInteger(revision) || revision<0)
    return {hint:"対象者と書面を選び直してください。"};
  const params={p_action:action,p_employee:employeeId,p_request:requestId,p_previous:previousId,p_revision:revision,
    p_title:null,p_url:null,p_due:null,p_evidence:null,p_ref:null,p_complete_review:false};
  if (action==="share" || action==="file") {
    if (typeof title!=="string" || !title.trim() || title.trim().length>120) return {hint:"書類名を120文字以内で入力してください。"};
    params.p_title=title.trim();
  }
  if (action==="share") {
    if (dueOn!==null && !validDate(dueOn)) return {hint:"署名期限を確認してください。"};
    if (body.sameDoc!==true) return {hint:"本人の宛先と文書の版を確認してください。"};
    const u=checkLegalSignUrl(body.url);
    if (u.error) return {hint:u.error};
    params.p_url=u.url; params.p_due=dueOn;
  }
  if (action==="confirm" || action==="file") {
    if (typeof body.evidence!=="string" || body.evidence.length>1000 || (body.contractRef && (typeof body.contractRef!=="string" || body.contractRef.length>200))) return {hint:"締結の確認記録を入力してください。"};
    const proof=normalizeEvidence(body);
    if (proof.error) return {hint:proof.hint};
    params.p_complete_review=body.completeReview===true;
    params.p_evidence=proof.value.evidence; params.p_ref=proof.value.contractRef||null;
  }
  return {params};
}

export async function signingByEmployee(sb,tenant,preview) {
  const table=(name,cols)=>sb.from(name).select(cols).eq("tenant_id",tenant);
  const [handovers, signatures, contracts] = await Promise.all([
    pages(()=>table(HANDOFFS,"id,employee_id,title,due_on,status,created_at,closed_at,review_revision,evidence,document_ref")
      .order("created_at",{ascending:false}).order("id",{ascending:false}),preview),
    pages(()=>table("gw_sign_requests","id,employee_id,title,due_on,contract_id,status,signed_at,created_at")
      .eq("doc_kind","employment").in("status",["sent","signed"]).order("created_at",{ascending:false}).order("id")),
    pages(()=>table("gw_contracts","id,employee_id,confirmed_at,created_at,period_from")
      .eq("status","active").order("period_from",{ascending:false,nullsFirst:false}).order("confirmed_at",{ascending:false,nullsFirst:false}).order("created_at",{ascending:false}).order("id")),
  ]);
  const latest=new Map(), active=new Map(), pending=new Map(), signed=new Map();
  for (const c of contracts) if (!active.has(c.employee_id)) active.set(c.employee_id,c);
  for (const h of handovers) if (!latest.has(h.employee_id)) latest.set(h.employee_id,h);
  for (const s of signatures) {
    const c=active.get(s.employee_id);
    if (s.status==="sent" && !s.signed_at &&
      (!c || c.id===s.contract_id || s.created_at >= (c.confirmed_at || c.created_at)) && !pending.has(s.employee_id)) pending.set(s.employee_id,s);
    if (s.status==="signed" && s.signed_at && c && c.id===s.contract_id && !signed.has(s.employee_id)) signed.set(s.employee_id,s);
  }
  return {latest,pending,signed};
}

export function attachSigning(member,index) {
  const id=member.employee_id, h=index.latest.get(id), open=index.pending.get(id), nativeSigned=index.signed.get(id);
  const newerReview=member.queue && !member.completed_at && member.revision> (h?.review_revision ?? -1);
  const externalSigned=h?.status==="signed" && !newerReview;
  const currentSigned=nativeSigned && (!member.queue || member.completed_at);
  const status=h?.status==="sent"?"sent":open?"gw_sent":externalSigned?"signed":currentSigned?"gw_signed":"unverified";
  const source=status==="gw_sent"?open:status==="gw_signed"?nativeSigned:h;
  return {...member, bucket:(status==="sent" || status==="gw_sent")?"action":member.bucket || (externalSigned || currentSigned ? "done" : null),
    signing:{status,previousId:h?.id||null,title:source?.title||null,dueOn:source?.due_on||null,
      requestId:source?.id||null,evidence:externalSigned?h.evidence:null,documentRef:externalSigned?h.document_ref:null,recordedAt:source?.closed_at||source?.signed_at||null}};
}

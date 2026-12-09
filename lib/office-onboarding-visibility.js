import {pages,validId} from "./office-legalsign.js";
import {problem,ownerQuery} from "./office-contract-register.js";
import {isOnboardingCase} from "./office-onboarding-forms.js";
const kinds=["case","procedure"],modes=["excluded","included","default"],reasons=["辞退","不採用","応募なし","入社済み","重複・誤登録","その他"];
const table=r=>"gw_office_onboarding_visibility"+(r.preview?"_preview":"");
export function applicantDisposition(a,agreed){
  if(["passed","declined","position_closed"].includes(a.status)||a.decision==="rejected")return "closed";
  if(["training","contractor","spot"].includes(a.offer_type))return "outside";
  if(a.status==="done")return "joined";
  return agreed?"agreed":"review";
}
export async function readOnboardingVisibility(sb,r,tenant,rows){
  const relevant=rows.filter(isOnboardingCase);
  const [visibility,procedures]=await Promise.all([
    pages(()=>sb.from(table(r)).select("subject_kind,subject_id,mode,reason,revision").eq("tenant_id",tenant).order("subject_kind").order("subject_id")),
    pages(()=>sb.from("gw_procedures").select("id,employee_id,status,target_on").eq("tenant_id",tenant).eq("kind","onboarding").order("id"))
  ]);
  const byProcedure={};
  for(const p of procedures){if(!Object.hasOwn(byProcedure,p.employee_id))byProcedure[p.employee_id]=p;else byProcedure[p.employee_id]=null;}
  const direct=[...new Set(relevant.map(x=>x.hr_applicant_id).filter(Boolean))];
  const employeeIds=[...new Set([...relevant.map(x=>x.employee_id),...procedures.map(x=>x.employee_id)].filter(Boolean))];
  const applicants=new Map();
  for(const [column,ids] of [["id",direct],["employee_id",employeeIds]])for(let i=0;i<ids.length;i+=40){
    const group=ids.slice(i,i+40);
    const data=await pages(()=>sb.from("gw_hr_applicants").select("id,employee_id,status,decision,offer_type").eq("tenant_id",tenant).in(column,group).order("id"));
    for(const a of data)applicants.set(a.id,a);
  }
  const agreed=new Set();
  const ids=[...applicants.keys()];
  for(let i=0;i<ids.length;i+=40){
    const data=await pages(()=>sb.from("gw_office_hr_contract_agreements").select("applicant_id").eq("tenant_id",tenant).in("applicant_id",ids.slice(i,i+40)).order("applicant_id"));
    for(const a of data)agreed.add(a.applicant_id);
  }
  const byApplicant={},byEmployee={};
  for(const a of applicants.values()){
    const d=applicantDisposition(a,agreed.has(a.id));byApplicant[a.id]=d;
    if(a.employee_id){if(!Object.hasOwn(byEmployee,a.employee_id))byEmployee[a.employee_id]={applicantId:a.id,disposition:d};else byEmployee[a.employee_id]=null;}
  }
  return {visibility,byApplicant,byEmployee,byProcedure};
}
export async function changeOnboardingVisibility(sb,r,tenant,actor,b){
  if(!validId(b.subjectId)||!kinds.includes(b.subjectKind)||!modes.includes(b.mode)||b.confirmed!==true||
    !Number.isInteger(b.revision)||b.revision<0||((b.mode==="excluded")?!reasons.includes(b.reason):Boolean(b.reason)))
    problem(400,"対象と理由を確認してください。");
  if(b.subjectKind==="case"){
    const source=await ownerQuery(sb,r,tenant).eq("id",b.subjectId).maybeSingle();
    if(source.error)throw source.error;
    if(!source.data||source.data.archived_at||!isOnboardingCase(source.data))problem(404,"対象の入社記録が見つかりません。");
  }else{
    const source=await sb.from("gw_procedures").select("id,employee_id,status").eq("tenant_id",tenant).eq("kind","onboarding").eq("id",b.subjectId).maybeSingle();
    if(source.error)throw source.error;
    if(!source.data||source.data.status==="cancelled")problem(404,"対象の入社手続きが見つかりません。");
    const emp=await sb.from("gw_employees").select("id,employment_type").eq("tenant_id",tenant).eq("id",source.data.employee_id).maybeSingle();
    if(emp.error)throw emp.error;
    if(!emp.data||emp.data.employment_type==="業務委託")problem(404,"対象の入社手続きが見つかりません。");
  }
  const patch={mode:b.mode,reason:b.mode==="excluded"?b.reason:"",updated_at:new Date().toISOString(),updated_by:actor,revision:b.revision+1};
  const result=b.revision===0
    ? await sb.from(table(r)).insert({tenant_id:tenant,subject_kind:b.subjectKind,subject_id:b.subjectId,...patch}).select("revision").maybeSingle()
    : await sb.from(table(r)).update(patch).eq("tenant_id",tenant).eq("subject_kind",b.subjectKind).eq("subject_id",b.subjectId).eq("revision",b.revision).select("revision").maybeSingle();
  if(result.error?.code==="23505"||(!result.error&&!result.data))problem(409,"別の担当者が更新しました。最新の一覧を確認してください。");
  if(result.error)throw result.error;
  return {revision:result.data.revision};
}

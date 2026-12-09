// List visibility does not change a contract, an employment relationship, or a hiring decision.
const employeeOf=c=>c.row?.employee_id||c.procedure?.employeeId;
export const personKey=c=>employeeOf(c)||c.row?.hr_applicant_id||c.row?.party_id||c.key;
export function visibilityOf(c,meta){
  const v=meta?.visibility||[];
  const procedure=c.procedure?.id||meta?.byProcedure?.[employeeOf(c)]?.id;
  const caseId=c.row?.id;
  const exact=caseId&&v.find(x=>x.subject_kind==="case"&&x.subject_id===caseId);
  const prior=procedure&&v.find(x=>x.subject_kind==="procedure"&&x.subject_id===procedure);
  const setting=exact||prior||null;
  const identity=setting?{kind:setting.subject_kind,id:setting.subject_id}:caseId?{kind:"case",id:caseId}:{kind:"procedure",id:procedure};
  return {identity,setting};
}
export function classify(c,meta,today=""){
  const {setting}=visibilityOf(c,meta);
  const e=employeeOf(c),p=meta?.byProcedure?.[e];
  const hr=c.row?.hr_applicant_id?meta?.byApplicant?.[c.row.hr_applicant_id]:meta?.byEmployee?.[e]?.disposition;
  if(["closed","outside"].includes(hr))return {group:"excluded",reason:hr==="closed"?"HR：辞退・不採用等":"HR：雇用対象外",automatic:true};
  if(setting?.mode==="excluded")return {group:"excluded",reason:setting.reason,automatic:false};
  if(hr==="joined"||p?.status==="cancelled"||(p?.status==="done"&&p.target_on&&today&&p.target_on<today))return {group:"history",reason:p?.status==="cancelled"?"入退社手続き取消":"入社手続き完了",automatic:true};
  if(c.row?.archived_at)return {group:"history",reason:"契約台帳で削除済み",automatic:true};
  if(setting?.mode==="included")return {group:"current",reason:"OFFICEで入社予定に確認済み"};
  if(hr==="agreed")return {group:"current",reason:"HR：本人合意済み"};
  return {group:"review",reason:c.row?.hr_applicant_id||meta?.byEmployee?.[e]?"HRの合意を再確認":"HR未連携・旧記録"};
}
export function collectChoices(rows,procedures){
  const next=new Map(),byEmployee=new Map(procedures.map(p=>[p.employeeId,p])),linked=new Set();
  for(const row of rows){
    if(!["onboarding","parttime"].includes(row.category))continue;
    const p=byEmployee.get(row.employee_id);
    if(row.archived_at){
      if(p&&(row.id===p.id||p.targetOn&&(row.onboardingChecks?.startDate===p.targetOn||row.period_from===p.targetOn)))linked.add(row.employee_id);
      continue;
    }
    if(row.employee_id)linked.add(row.employee_id);
    next.set(row.id,{key:row.id,name:row.party_name,row,procedure:p});
  }
  for(const p of procedures)if(!linked.has(p.employeeId)&&!next.has(p.id))next.set(p.id,{key:p.id,name:p.name,procedure:p});
  return next;
}

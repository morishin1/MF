// Presentation only: never changes an HR/Office/contract source record.
export const GROUPS = [
  { key:"contract", label:"契約書", description:"雇用契約書・誓約書" },
  { key:"intake", label:"入社情報", description:"本人情報・必要書類" },
  { key:"labor", label:"労務手続き", description:"社労士・社会保険・給与" },
  { key:"preparation", label:"入社準備", description:"アカウント・備品・研修" }
];
const done = value => value === true;
export function progressOf(choice, checks = choice?.row?.onboardingChecks || {}) {
  if (!choice) return {count:0,groups:{},status:"pending"};
  // A sent document, HR offer acceptance or a mere upload is not a signature.
  // Legacy signature packet contains the NDA only, not the unified approved pledge.
  const agreed=choice.row?.hr_agreed_at;
  const current = at => !agreed || (Boolean(at) && Date.parse(at)>=Date.parse(agreed));
  const contract = (done(checks.contractConfirmed) && current(checks.contractConfirmedAt)) ||
    (["signed","done"].includes(choice.row?.state) && Boolean(choice.row?.signed_at) && current(choice.row.signed_at) && done(checks.nda) && done(checks.privacy) &&
      (done(checks.guarantor) || done(checks.guarantorNotRequired)));
  const intake = choice.procedure?.intakeComplete === true || done(checks.intakeConfirmed);
  const labor = done(checks.laborConfirmed);
  const preparation = done(checks.preparationConfirmed);
  const groups={contract,intake,labor,preparation};
  const count=Object.values(groups).filter(Boolean).length;
  return {groups,count,status:count===4?"ready":count>0?"working":"pending"};
}
export function joiningDate(choice,checks=choice?.row?.onboardingChecks||{}) {
  return checks.startDate || choice?.procedure?.targetOn || choice?.row?.period_from || "";
}
export function sortChoices(a,b) {
  return (joiningDate(a)||"9999-12-31").localeCompare(joiningDate(b)||"9999-12-31") ||
    a.name.localeCompare(b.name,"ja") || a.key.localeCompare(b.key);
}
// Only a submitted profile and a nonempty, verified required document checklist
// can provide automatic evidence. My Number is handled outside the portal.
export function intakeComplete(profileStatus, items) {
  if(profileStatus!=="submitted" || !Array.isArray(items)) return false;
  const needed=items.filter(i=>i.owner==="employee" && i.required!==false && i.item_key!=="doc_mynumber" && i.title!=="マイナンバー確認書類");
  return needed.some(i=>i.category==="document") && needed.every(i=>["submitted","done","na"].includes(i.status));
}

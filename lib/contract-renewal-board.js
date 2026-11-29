// A read-only view of the confirmed contract register, not a signing workflow.
const DAY = 86400000;
const nonTermTypes = new Set(["役員"]);
const actionLabels = {
  missing: "現契約書を照合", overdue: "更新状況を確認", soon: "面談・更新判断を確認",
  later: "確認日までに面談を調整", renew: "新契約書の締結状況を確認",
  end: "終了方針・手続きの状況を確認", change: "新しい条件と書面を確認",
  done: "決定内容と締結状況を確認",
};
const day = v => new Date(v + "T00:00:00Z").getTime();
const valid = v => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v)
  && Number.isFinite(day(v)) && new Date(day(v)).toISOString().slice(0, 10) === v;
const delta = (a, b) => (day(a) - day(b)) / DAY;
const groups = ["overdue", "soon", "missing", "later", "recorded"];

export function buildRenewalBoard({people, contracts, milestones, today}) {
  const byPerson = new Map(), decisions = new Map();
  for (const c of contracts.filter(c => c.status === "active")) {
    if (!byPerson.has(c.employee_id)) byPerson.set(c.employee_id, []);
    byPerson.get(c.employee_id).push(c);
  }
  // Consider only renewal decisions on the exact contract, never a decision on an earlier contract.
  for (const m of milestones) {
    if (m.kind !== "renewal_decision" || m.dismissed_at || !valid(m.due_on)) continue;
    if (!decisions.has(m.contract_id)) decisions.set(m.contract_id, []);
    decisions.get(m.contract_id).push(m);
  }
  const rows = [];
  for (const p of people) {
    if (p.status !== "active") continue; // onboarding and departures are handled elsewhere
    const cs = byPerson.get(p.id) || [];
    const c = cs.length === 1 ? cs[0] : null;
    if (!cs.length && nonTermTypes.has(p.employment_type)) continue;
    if (c?.fixed_term === false && !c.period_to) continue;

    const basic = {employeeId:p.id, name:p.display_name,
      contractType:c?.contract_type || p.employment_type || "区分未確認"};
    if (!c || c.fixed_term !== true || !valid(c.period_from) || !valid(c.period_to)
      || c.period_to < c.period_from) {
      rows.push({...basic, group:"missing", daysLeft:null, periodFrom:null, periodTo:null,
        reviewOn:null, decision:null, reason:cs.length>1 ? "確定済みの契約が複数あります"
          : c ? "契約区分または期間を確認" : "確定済みの契約記録が見つかりません",
        nextAction:actionLabels.missing});
      continue;
    }
    const options = (decisions.get(c.id)||[]).filter(m =>
      m.employee_id === p.id && m.due_on >= c.period_from && m.due_on <= c.period_to);
    const m = [...options].sort((a,b) => b.due_on.localeCompare(a.due_on))[0];
    const decision = ["renew","end","change","done"].includes(m?.decision) ? m.decision : null;
    const notice = Number.isInteger(c.renewal_notice_days) && c.renewal_notice_days > 0
      && c.renewal_notice_days <= 366 ? c.renewal_notice_days : 30;
    const reviewOn = m?.due_on || new Date(Math.max(day(c.period_from),day(c.period_to) - notice * DAY)).toISOString().slice(0,10);
    const daysLeft = delta(c.period_to,today);
    const group = decision ? "recorded" : (daysLeft < 0 || reviewOn < today) ? "overdue"
      : (daysLeft <= 30 || delta(reviewOn,today) <= 30) ? "soon" : "later";
    rows.push({...basic, group, daysLeft, periodFrom:c.period_from, periodTo:c.period_to, reviewOn, decision,
      reason:null, nextAction:decision ? actionLabels[decision] : c.renewable===false
        ? "更新なしの記載と満了手続きを確認" : actionLabels[group]});
  }
  rows.sort((a,b) => groups.indexOf(a.group)-groups.indexOf(b.group)
    || (a.reviewOn || "9999").localeCompare(b.reviewOn || "9999")
    || (a.periodTo || "9999").localeCompare(b.periodTo || "9999")
    || a.name.localeCompare(b.name,"ja"));
  return {today, rows};
}

async function all(make) {
  const out = [];
  const size = 250;
  for (let start=0; start<10000; start+=size) {
    const {data,error} = await make().order("id").range(start,start+size-1);
    if (error || !Array.isArray(data)) throw Error("renewal_register_unavailable");
    out.push(...data);
    if (data.length<size) return out;
  }
  throw Error("renewal_register_limit");
}

export async function readRenewalBoard(sb, tenantId, today) {
  const [people, contracts, milestones] = await Promise.all([
    all(() => sb.from("gw_employees").select("id,display_name,employment_type,status")
      .eq("tenant_id",tenantId).eq("status","active")),
    all(() => sb.from("gw_contracts").select("id,employee_id,status,contract_type,fixed_term,period_from,period_to,renewable,renewal_notice_days")
      .eq("tenant_id",tenantId).eq("status","active")),
    all(() => sb.from("gw_contract_milestones").select("id,contract_id,employee_id,kind,due_on,decision,dismissed_at")
      .eq("tenant_id",tenantId).eq("kind","renewal_decision").is("dismissed_at",null)),
  ]);
  return buildRenewalBoard({people,contracts,milestones,today});
}

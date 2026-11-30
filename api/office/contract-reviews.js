import { requireUser } from "../../lib/auth.js";
import { gwContext, canOfficeHr } from "../../lib/gw.js";
import { admin } from "../../lib/supabase.js";
import { json, readJson, methodNotAllowed } from "../../lib/http.js";

import { validId, validDate, pages, signingByEmployee, attachSigning, command } from "../../lib/office-legalsign.js";

const ROSTER = "gw_office_contract_review_roster";
const REVIEWS = "gw_office_contract_reviews";

const fields = "employee_id,display_name,queue,context,next_action,follow_up_on,completed_at,revision,period_to,step,source_id,check_on,bucket,today";
const conflict = (res) => json(res, 409, { hint: "別の担当者が更新しました。最新の内容を確認してください。" });
async function list(sb, tenant, summary, readOnly, res, loadSigning) {
  const [roster, index] = await Promise.all([
    pages(() => sb.from(ROSTER).select(fields).eq("tenant_id", tenant).order("employee_id")),
    loadSigning(sb, tenant, readOnly),
  ]);
  const members = roster.map(m => attachSigning(m, index));
  return json(res, 200, summary ? {count:members.filter(m => m.bucket === "action").length} : {members,readOnly});
}

async function handoff(sb, tenant, actor, body, res) {
  const {params,hint} = command(body);
  if (!params) return json(res,400,{hint});
  const {data,error} = await sb.rpc("gw_office_legalsign_act",{...params,p_tenant:tenant,p_actor:actor});
  if (error) throw error;
  if (data === "conflict") return conflict(res);
  if (data === "not_found") return json(res,404,{hint:"このメンバーの在籍状況を確認してください。"});
  if (data === "no_account") return json(res,409,{hint:"本人のダッシュボードを利用するにはGWアカウントの登録が必要です。"});
  if (data !== "ok") throw Error("handoff unavailable");
  return json(res,200,{ok:true});
}

async function save(sb, tenant, actor, body, res) {
  const { employeeId, revision, action } = body || {};
  if (!validId(employeeId) || !Number.isSafeInteger(revision) || revision < 0 || !["save","complete"].includes(action))
    return json(res, 400, { hint: "対象者と操作を確認してください。" });
  let changes;
  if (action === "save") {
    const { queue, context = "", nextAction, followUpOn } = body;
    if (!["priority","verify"].includes(queue) || typeof context !== "string" || context.length > 300
      || typeof nextAction !== "string" || !nextAction.trim() || nextAction.length > 300
      || (followUpOn != null && !validDate(followUpOn)))
      return json(res, 400, { hint: "確認区分、次にすること（300文字まで）、確認日を確認してください。" });
    changes = { queue, context: context.trim(), next_action: nextAction.trim(), follow_up_on: followUpOn || null, completed_at: null };
  } else if (revision > 0) {
    changes = { completed_at: new Date().toISOString() };
  } else {
    return json(res, 400, { hint: "完了にする確認事項を選んでください。" });
  }
  const { data: member, error } = await sb.from(ROSTER).select("revision,completed_at")
    .eq("tenant_id", tenant).eq("employee_id", employeeId).maybeSingle();
  if (error) throw error;
  if (!member) return json(res, 404, { hint: "現在の社内雇用の確認対象に含まれていません。" });
  if (member.revision !== revision || (action === "complete" && member.completed_at)) return conflict(res);

  const values = { ...changes, updated_by: actor, revision: revision + 1 };
  const query = revision === 0
    ? sb.from(REVIEWS).insert({ ...values, tenant_id: tenant, employee_id: employeeId })
    : sb.from(REVIEWS).update(values).eq("tenant_id", tenant).eq("employee_id", employeeId).eq("revision", revision);
  const result = await query.select("revision").maybeSingle();
  if (result.error?.code === "23505" || (!result.error && !result.data)) return conflict(res);
  if (result.error) throw result.error;
  return json(res, 200, { revision: result.data.revision });
}

export function createHandler(deps = {}) {
  const D = { requireUser, gwContext, admin, signingByEmployee, readOnly: process.env.VERCEL_ENV === "preview", ...deps };
  return async function handler(req, res) {
    res.setHeader("Cache-Control", "private, no-store");
    const user = await D.requireUser(req, res);
    if (!user) return;
    const ctx = await D.gwContext(user.id);
    if (!ctx.tenantId || !canOfficeHr(ctx)) return json(res, 403, { error: "forbidden", hint: "Office人事・労務の権限が必要です。" });
    try {
      if (req.method === "GET") return await list(D.admin(), ctx.tenantId, new URL(req.url, "http://localhost").searchParams.get("summary") === "1", D.readOnly, res, D.signingByEmployee);
      if (req.method === "POST" && D.readOnly) return json(res, 403, { hint: "プレビューでは確認事項を閲覧できます。" });
      if (req.method === "POST") {
        const body = await readJson(req);
        if (["share","file","confirm","withdraw"].includes(body?.action)) return await handoff(D.admin(),ctx.tenantId,user.id,body,res);
        return await save(D.admin(),ctx.tenantId,user.id,body,res);
      }
      return methodNotAllowed(res, ["GET","POST"]);
    } catch {
      return json(res, 503, { hint: "契約見直しの記録に接続できません。再読み込みして状況を確認してください。" });
    }
  };
}
export default createHandler();

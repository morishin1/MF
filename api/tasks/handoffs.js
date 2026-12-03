import { json, readJson, methodNotAllowed } from "../../lib/http.js";
import { requireUser } from "../../lib/auth.js";
import { gwContext, canManageHr } from "../../lib/gw.js";
import { admin } from "../../lib/supabase.js";
import { previewUsesLiveCalendar } from "../../lib/calendar-handoff-guard.js";
import { ymd } from "../../lib/jst.js";
import { isLeftEmployee } from "../../lib/left-gate.js";
import { UUID } from "../../lib/calendar-work.js";

const reasons = {
  conflict: [409, "更新されています。再読み込みして確認してください。"],
  slot_unavailable: [409, "その時間には受け入れできません。別の日時を提案してください。"],
  invalid_recipient: [400, "現在この社員を相手に指定できません。"],
  not_transferable: [409, "この仕事は受け渡しの対象外です。"],
  in_progress: [409, "実施中の予定枠は保持します。終了後に操作してください。"],
  forbidden: [403, "この操作を行う権限がありません。"],
  not_found: [404, "この依頼を確認できません。"],
  invalid_terms: [400, "件名・日時・引継事項を確認してください。"],
};
const columns = "id,title,due_on,priority,status,category,created_by,updated_at,planned_starts_at,planned_ends_at,calendar_visibility,box_duration,box_visibility";
const requestColumns = "id,task_id,sender_id,recipient_id,title,due_on,done_condition,purpose,estimated_ms,note,reply,kind,state,starts_at,ends_at,revision,updated_at";
const missing = e => ["42P01","42703","PGRST202","PGRST204","PGRST205"].includes(e?.code);
const offline = res => json(res, 503, {error:"handoff_unavailable",hint:"受け渡しの準備中です。時間をおいて再読み込みしてください。"});
export default async function handler(req, res) {
  const user = await requireUser(req, res);
  if (!user) return;
  const ctx = await gwContext(user.id);
  if (!ctx.tenantId || !ctx.employee?.id || (!["active","leaving"].includes(ctx.employee.status) || isLeftEmployee(ctx.employee))) return json(res,403,{error:"forbidden"});
  const sb = admin(), employee = ctx.employee.id, tenant = ctx.tenantId;
  res.setHeader("Cache-Control","private, no-store");
  if (req.method === "GET") {
    const params = new URL(req.url,"http://localhost").searchParams;
    const view = params.get("view"), offset = Number(params.get("offset") || 0);
    const fullList = view === "owned" && params.get("list") === "1";
    if (!Number.isSafeInteger(offset) || offset < 0) return json(res,400,{error:"invalid_offset"});
    let query;
    if (view === "people") {
      query = sb.from("gw_employees").select("id,display_name,department").eq("tenant_id",tenant)
        .or("status.eq.active,and(status.eq.leaving,or(left_on.is.null,left_on.gte."+ymd()+"))").not("user_id","is",null).neq("id",employee).order("display_name");
    } else if (view === "owned") {
      query = sb.from("gw_tasks").select(fullList ? columns+",accepted_at,occ_key,template_id" : columns).eq("tenant_id",tenant).eq("assignee_id",employee)
        .eq("is_template",false).in("status",["todo","doing"])
        .order("due_on",{ascending:true,nullsFirst:false});
      if (!fullList) query = query.or("occ_key.is.null,template_id.not.is.null").or("created_by.eq."+user.id+",accepted_at.not.is.null");
    } else if (view === "requests") {
      query = sb.from("gw_task_handoffs").select(requestColumns).eq("tenant_id",tenant)
        .or("sender_id.eq."+employee+",recipient_id.eq."+employee).order("updated_at",{ascending:false});
      if (params.get("open")==="1") query=query.in("state",["pending","countered"]);
    } else return json(res,400,{error:"invalid_view"});
    const {data,error} = await query.order("id").range(offset,offset+99);
    if (missing(error)) return offline(res);
    if (error) return json(res,500,{error:"read_failed",hint:"一覧を取得できませんでした。"});
    const rows = view === "owned" ? data.map(({created_by, accepted_at, occ_key, template_id, ...task}) => ({
      ...task, requestedByOther: created_by !== user.id,
      ...(fullList && {canEdit:created_by===user.id || canManageHr(ctx),needsAccept:created_by!==user.id && !accepted_at,
        listOnly:(created_by!==user.id && !accepted_at) || (occ_key!=null && template_id==null)}),
    })) : data;
    return json(res,200,{rows,more:data.length===100});
  }
  if (req.method !== "POST") return methodNotAllowed(res,["GET","POST"]);
  if (previewUsesLiveCalendar())
    return json(res,403,{error:"preview_readonly",hint:"このプレビューは閲覧専用です。"});
  const b = await readJson(req);
  if (!UUID.test(b?.id) || !UUID.test(b?.op) || !["request","accept","decline","cancel","counter"].includes(b?.action))
    return json(res,400,{error:"invalid_request"});
  const data = {};
  if (b.action === "request") {
    if (!UUID.test(b.recipient) || b.shareConfirmed !== true || !["handoff","return"].includes(b.kind) ||
        (b.task && (!UUID.test(b.task) || !Number.isFinite(Date.parse(b.expected)))) ||
        (!b.task && (!b.title?.trim?.() || b.title.length>200))) return json(res,400,{error:"invalid_request"});
    Object.assign(data,{task:b.task || null,expected:b.expected,recipient:b.recipient,kind:b.kind,title:b.title,due:b.due || null});
  } else {
    if (!Number.isSafeInteger(b.revision) || b.revision<1) return json(res,400,{error:"invalid_revision"});
    data.revision=b.revision;
  }
  if (b.action==="request" || b.action==="counter") {
    if ((b.startsAt || b.endsAt) && !(Date.parse(b.startsAt)<Date.parse(b.endsAt))) return json(res,400,{error:"invalid_terms"});
    Object.assign(data,{startsAt:b.startsAt||null,endsAt:b.endsAt||null});
  }
  data.note=String(b.note || "");
  const {data:id,error}=await sb.rpc("gw_calendar_handoff",{p_tenant:tenant,p_user:user.id,p_action:b.action,p_id:b.id,p_op:b.op,p_data:data});
  if (missing(error)) return offline(res);
  if (error) {
    const [status,hint] = reasons[error.message] || (error.code==="23505"?[409,"このタスクには既に依頼があります。"]:
      error.code?.startsWith("22")?[400,"入力を確認してください。"]:[500,"依頼を保存できませんでした。"]);
    return json(res,status,{error:"handoff_failed",hint});
  }
  return json(res,200,{id});
}

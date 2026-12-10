import { json,readJson,methodNotAllowed } from "../../lib/http.js";
import { requireUser } from "../../lib/auth.js";
import { canManageHr,gwContext } from "../../lib/gw.js";
import { userClient,admin } from "../../lib/supabase.js";
import { UUID } from "../../lib/calendar-work.js";
import { previewUsesLiveCalendar } from "../../lib/calendar-handoff-guard.js";
import { syncSlackWork } from "../../lib/slack-work-sync.js";
import { slackTaskConfig } from "../../lib/slack-task-intake.js";

const cols="id,title,body,assignee_id,category,created_by,created_at,status,updated_at,accepted_at,due_on,planned_starts_at,planned_ends_at,calendar_visibility,box_visibility,occ_key,template_id,link,assignee:gw_employees!gw_tasks_assignee_id_fkey(display_name,user_id)";
const hints={conflict:"この行は更新されています。一覧を読み直してください。",pending_handoff:"正式な引継ぎの回答待ちです。",pending_legacy:"従来の依頼は先に受諾してください。",managed_task:"このタスクは元の業務画面で操作してください。",
  private_task:"非公開のタスクは担当変更できません。",invalid_recipient:"有効な社員を選択してください。",slot_unavailable:"その人の予定と重なっています。別の時間を選んでください。",forbidden:"このタスクを変更する権限がありません。",invalid_terms:"入力内容を確認してください。",not_found:"タスクが見つかりません。"};
const actions=new Set(["create","assign","edit","plan","status","remove","restore"]);
export function workInput(b){
  if(!actions.has(b?.action)||!UUID.test(b.id||"")||(b.action!=="create"&&!Number.isFinite(Date.parse(b.version))))return null;
  const data={};
  if(["create","assign","plan"].includes(b.action)&&b.owner!=null){if(!UUID.test(b.owner))return null;data.owner=b.owner;}
  if(b.action==="assign"&&!data.owner)return null;
  if(["create","edit"].includes(b.action)){
    if(b.action==="create"||"title" in b){if(typeof b.title!=="string"||!b.title.trim()||b.title.trim().length>200)return null;data.title=b.title.trim();}
    if("due" in b){if(b.due!==null&&(!/^\d{4}-\d{2}-\d{2}$/.test(b.due)||!Number.isFinite(Date.parse(b.due))||new Date(b.due).toISOString().slice(0,10)!==b.due))return null;data.due=b.due;}
    if("note" in b){if(typeof b.note!=="string"||b.note.length>2000)return null;data.note=b.note;}
  }
  if(b.action==="plan"||(b.action==="create"&&("start" in b||"end" in b))){
    if(!(b.start===null&&b.end===null)&&(!Number.isFinite(Date.parse(b.start))||!(Date.parse(b.end)>Date.parse(b.start))))return null;
    data.start=b.start;data.end=b.end;
  }
  if(b.action==="status"){if(!["todo","doing","done"].includes(b.status))return null;data.status=b.status;}
  return data;
}
const isSlack=t=>t.category==="Slack依頼";
function linkFor(t){
  if(!isSlack(t)||!t.link)return null;
  try{const url=new URL(t.link);return url.protocol==="https:"&&!url.username&&!url.password&&!url.port&&/^[a-z0-9-]+\.slack\.com$/i.test(url.hostname)&&/^\/archives\/[CDG][A-Z0-9]+\/p\d+$/.test(url.pathname)?url.href:null;}catch{return null;}
}
async function readList(req,res,user,ctx,params){
  const offset=Number(params.get("offset")||0),done=params.get("done")==="1";
  if(!Number.isSafeInteger(offset)||offset<0||offset>Number.MAX_SAFE_INTEGER-100)return json(res,400,{error:"invalid_offset"});
  const me=ctx.employee.id, tenant=ctx.tenantId;
  const {data,error}=await userClient(req).from("gw_tasks").select(cols).eq("tenant_id",tenant).eq("is_template",false)
    .in("status",done?["done"]:["todo","doing"]).order("created_at",{ascending:false}).order("id").range(offset,offset+100);
  if(error)return json(res,503,{error:"tasks_unavailable",hint:"タスクを取得できませんでした。"});
  const page=data.slice(0,100),slackIds=page.filter(isSlack).map(t=>t.id),ids=page.map(t=>t.id);
  const [origins,requests]=await Promise.all([
    slackIds.length?admin().from("gw_slack_task_imports").select("task_id").eq("tenant_id",tenant).in("task_id",slackIds):{data:[]},
    ids.length?admin().from("gw_task_handoffs").select("task_id").eq("tenant_id",tenant).in("task_id",ids).in("state",["pending","countered"]):{data:[]}
  ]);
  if(requests.error)return json(res,503,{error:"handoffs_unavailable"});
  const shared=new Set((origins.data||[]).map(x=>x.task_id)),pending=new Set(requests.data.map(x=>x.task_id));
  const tasks=[];
  for(const t of page){
    const own=t.assignee_id===me,privateTask=t.category==="private"||(t.calendar_visibility||t.box_visibility||"shared")!=="shared"||(isSlack(t)&&!shared.has(t.id));
    if(!own&&privateTask)continue;
    const locked=pending.has(t.id)?"正式な引継ぎの回答待ち":t.occ_key&&!t.template_id&&!isSlack(t)?"元の業務画面で変更":
      t.assignee_id&&t.created_by&&t.created_by!==t.assignee?.user_id&&!t.accepted_at&&!isSlack(t)?"従来の依頼の受諾待ち":"";
    const canEdit=!locked&&(own||t.created_by===user.id||canManageHr(ctx));
    tasks.push({id:t.id,title:t.title,note:t.body||"",owner:t.assignee_id,name:t.assignee?.display_name||"未割り当て",due:t.due_on,status:t.status,
      created:t.created_at,version:t.updated_at,start:t.planned_starts_at,end:t.planned_ends_at,slack:isSlack(t),link:linkFor(t),
      canEdit,canAssign:canEdit&&!privateTask&&t.status!=="done",canHandoff:own&&canEdit&&!privateTask&&(!t.occ_key||!!t.template_id)&&(t.created_by===user.id||!!t.accepted_at)&&t.status!=="done",locked});
  }
  return json(res,200,{tasks,more:data.length>100,next:offset+page.length,me,readonly:previewUsesLiveCalendar()});
}
export default async function handler(req,res){
  const user=await requireUser(req,res);if(!user)return;
  const ctx=await gwContext(user.id);if(!ctx.tenantId||!ctx.employee?.id)return json(res,403,{error:"employee_required"});
  res.setHeader("Cache-Control","private, no-store");
  const params=new URL(req.url,"http://localhost").searchParams;
  if(req.method==="GET"){
    if(params.get("view")==="sync"){
      const {data,error}=await admin().from("gw_slack_task_sync").select("last_attempt,last_success,last_error,last_added,lease_until")
        .eq("tenant_id",ctx.tenantId).maybeSingle();
      return json(res,200,{state:data||{},available:!error&&slackTaskConfig()?.tenantId===ctx.tenantId,readonly:previewUsesLiveCalendar()});
    }
    return readList(req,res,user,ctx,params);
  }
  if(req.method!=="POST")return methodNotAllowed(res,["GET","POST"]);
  if(previewUsesLiveCalendar())return json(res,403,{error:"preview_readonly",hint:"このプレビューは本番データの閲覧専用です。"});
  const body=await readJson(req);
  if(body?.action==="sync"){
    if(ctx.tenantId!==process.env.SLACK_TASK_TENANT_ID)return json(res,503,{error:"not_configured",hint:"Slack同期の初期設定が必要です。"});
    try{const r=await syncSlackWork(admin(),ctx.tenantId);return json(res,r.error?503:200,{...r,hint:r.error});}
    catch{return json(res,503,{error:"sync_failed",hint:"同期記録を確認できませんでした。"});}
  }
  const data=workInput(body);if(!data)return json(res,400,{error:"invalid_terms",hint:hints.invalid_terms});
  if(body.action!=="create"){
    const {data:visible,error}=await userClient(req).from("gw_tasks").select("id").eq("tenant_id",ctx.tenantId).eq("id",body.id).maybeSingle();
    if(error||!visible)return json(res,error?503:404,{error:error?"read_failed":"not_found"});
  }
  const {data:version,error}=await admin().rpc("gw_work_task",{p_tenant:ctx.tenantId,p_user:user.id,p_manager:canManageHr(ctx),
    p_action:body.action,p_id:body.id,p_version:body.action==="create"?null:body.version,p_data:data});
  if(error){
    const kind=error.message;
    if(hints[kind])return json(res,kind==="forbidden"?403:kind==="not_found"?404:["invalid_terms","invalid_recipient"].includes(kind)?400:409,{error:kind,hint:hints[kind]});
    return json(res,503,{error:"write_unavailable",hint:"変更を保存できませんでした。タスク管理DBの適用状況を確認してください。"});
  }
  return json(res,200,{id:body.id,version});
}

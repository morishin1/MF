import { inspectInvoice } from "../../lib/invoice-checks.js";
import { randomUUID } from "node:crypto";
import { json, readJson, methodNotAllowed } from "../../lib/http.js";
import { requireUser } from "../../lib/auth.js";
import { gwContext, canAccessOffice } from "../../lib/gw.js";
import { admin, userClient } from "../../lib/supabase.js";
import { isBillingMonth } from "../../lib/billing-progress.js";
import { previewUsesLiveCalendar } from "../../lib/calendar-handoff-guard.js";
import { UUID } from "../../lib/calendar-work.js";
import { allowed, taskId, monthSheet, validDate } from "../../lib/invoice-plan.js";
import { monthData } from "./index.js";

import { boardStatus, workflow } from "../../lib/board-status.js";
const condition="Boardで請求・送付状況を確認し、依頼者へ結果を報告する";
export default async function handler(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  const u=await requireUser(req,res);
  if(!u) return;
  const ctx=await gwContext(u.id);
  if (!canAccessOffice(ctx)) return json(res, 403, { error: "forbidden" });
  const c=ctx;
  if(!allowed(c)) return json(res,403,{error:"forbidden"});
  if(!["GET","POST"].includes(req.method)) return methodNotAllowed(res,["GET","POST"]);
  const month=new URL(req.url,"http://localhost").searchParams.get("month");
  if(!isBillingMonth(month)) return json(res,400,{error:"invalid_month"});
  const fail=(hint,status=503)=>json(res,status,{error:"invoice_plan",hint});
  const tenant=c.tenantId, me=c.employee.id, sb=admin();
  const out=await monthData(req,c,month);
  if(out.status!==200||out.body.notReady||out.body.accessNotReady) return fail("月次業務を読み込めません。");
  const rows=out.body.rows;
  const board=await boardStatus(tenant,month);
  const readOnly=previewUsesLiveCalendar() || process.env.VERCEL_ENV==="preview";
  const b=req.method==="POST"?await readJson(req):null;
  if(req.method==="POST" && readOnly) return fail("プレビューは閲覧専用です。",403);
  if(req.method==="POST" && b?.action!=="verify"){
    const row=rows.find(r=>r.siteContractId===b?.contract);
    if(!row?.progressId||row.marks.board_created||row.marks.sent) return fail("月次進捗の登録・作成状況を確認してください。",409);
    const state=board.get(row.siteContractId);
    if(state && !["未請求","請求OK"].includes(state))
      return fail("Boardの請求状況を確認してください。",409);
    try {
      const source=await monthSheet(tenant,month,rows);
      const candidate=source?.items[rows.indexOf(row)];
      if(candidate && [candidate.created,candidate.sent].includes("済"))
        return fail("月初シートに作成・送付の記録があります。月次業務で確認してください。",409);
    } catch { return fail("管理シートを確認できないため登録を保留しました。"); }
    const id=taskId(tenant,month,row.siteContractId);
    if(b.action==="create"&&validDate(b.due)){
      const {error}=await userClient(req).from("gw_tasks").insert({
        id,tenant_id:tenant,created_by:u.id,assignee_id:me,category:"月次請求",
        title:month+" 請求対応 "+id.slice(0,8),due_on:b.due,done_condition:condition,
        body:"invoice-plan:"+month+":"+row.siteContractId+"\n/library.html?month="+month+"#office-plan"
      });
      if(error) return fail(error.code==="23505"?"登録済みです。再読み込みしてください。":"タスクを登録できません。",409);
      return json(res,200,{id});
    }
    if(b.action!=="request"||!UUID.test(b.recipient)||b.recipient===me||b.confirm!==true||!UUID.test(b.op))
      return fail("引継ぎ先と同意を確認してください。",400);
    const {data:person}=await sb.from("gw_employees").select("user_id").eq("tenant_id",tenant).eq("id",b.recipient).maybeSingle();
    const target=person?.user_id?await gwContext(person.user_id):null;
    if(!target||!allowed(target)||target.employee.id!==b.recipient||target.tenantId!==tenant)
      return fail("経理・月次業務の両方を利用できる担当者を選択してください。",403);
    const {data:t}=await sb.from("gw_tasks").select("updated_at,due_on,title").eq("tenant_id",tenant)
      .eq("id",id).eq("assignee_id",me).in("status",["todo","doing"]).maybeSingle();
    if(!t?.due_on||t.updated_at!==b.version) return fail("期限または担当が変わりました。更新してください。",409);
    const {error}=await sb.rpc("gw_calendar_handoff",{p_tenant:tenant,p_user:u.id,p_action:"request",
      p_id:randomUUID(),p_op:b.op,p_data:{task:id,expected:t.updated_at,recipient:b.recipient,kind:"handoff",
        title:t.title,due:t.due_on,note:condition+"。確認者："+c.employee.display_name}});
    if(error) return fail("依頼を保存できません。カレンダーの引継ぎ状況を確認してください。",409);
    return json(res,200,{id});
  }
  let sheetFailed=false, dates=null, sheet="管理シート未接続";
  try {
    dates=await monthSheet(tenant,month,rows);
    if(dates) sheet="月初シート"+dates.suffix+" 参照中（氏名・区分による候補）";
  } catch {
    sheetFailed=true;
    console.error("invoice_plan_sheet_read_failed");
    sheet="管理シートの取得に失敗。権限・対象月・列を確認してください。";
  }
  const tasks=new Map(),waiting=new Set(),checks=new Map();
  const action="office.invoice_verified";
  const target=id=>"invoice:"+month+":"+id;
  for(let i=0;i<rows.length;i+=60){
    const ids=rows.slice(i,i+60).map(r=>taskId(tenant,month,r.siteContractId));
    const [logs,ts,hs]=await Promise.all([
      sb.from("gw_activity_log").select("target,detail").eq("tenant_id",tenant).eq("action",action)
        .in("target",rows.slice(i,i+60).map(r=>target(r.siteContractId))),
      sb.from("gw_tasks").select("id,assignee_id,due_on,status,updated_at,assignee:gw_employees!gw_tasks_assignee_id_fkey(display_name)").eq("tenant_id",tenant).in("id",ids),
      sb.from("gw_task_handoffs").select("task_id").eq("tenant_id",tenant).in("task_id",ids).in("state",["pending","countered"])
    ]);
    if(logs.error) return fail("確認履歴を読み込めません。再読み込みしてください。");
    for(const log of logs.data){
      const d=log.detail;
      if(d?.version && d.at && (!checks.has(log.target)||checks.get(log.target).at<d.at))checks.set(log.target,d);
    }
    if(ts.error||hs.error) return fail("タスク・引継ぎ状況を取得できません。");
    for(const t of ts.data) tasks.set(t.id,t);
    for(const h of hs.data) waiting.add(h.task_id);
  }
  const items=rows.map((r,i)=>{
    const id=taskId(tenant,month,r.siteContractId),t=tasks.get(id);
    const item={contract:r.siteContractId,ref:id.slice(0,8),company:r.primeCompany||r.siteCompany||"未設定",
      item:r.employeeName,board:board.get(r.siteContractId),
      sent:r.marks.sent,created:r.marks.board_created,
      due:t?.due_on,candidate:dates?.items[i],
      owner:t?.assignee?.display_name,waiting:waiting.has(id),progress:!!r.progressId,
      task:t?{mine:t.assignee_id===me,status:t.status,version:t.updated_at}:null};
    const check=inspectInvoice(r,t,item.waiting,item.board,item.candidate,sheetFailed,out.body.today);
    const last=checks.get(target(r.siteContractId));
    const verified=!check.missing.length && last?.version===check.version;
    return {...item,...check,verified,review:verified?{name:last.name,at:last.at}:null,
      status:verified?"確認済み":item.waiting?"受諾待ち":(!check.missing.length||item.sent||t?.status==="done"||last)?"確認待ち":workflow(item)};
  });
  if(b?.action==="verify"){
    const item=items.find(x=>x.contract===b.contract);
    if(!item||item.version!==b.version||item.missing.length||b.checked!==true)
      return fail("未確認の工程があるか、情報が更新されました。再読み込みしてください。",409);
    if(!item.verified){
      const {error}=await sb.from("gw_activity_log").insert({tenant_id:tenant,actor_id:u.id,action,target:target(item.contract),
        detail:{version:item.version,at:new Date().toISOString(),name:c.employee.display_name}});
      if(error)return fail("最終確認を保存できませんでした。");
    }
    return json(res,200,{verified:true});
  }
  if(req.method==="GET" && new URL(req.url,"http://localhost").searchParams.get("summary")==="1"){
    const open=items.filter(x=>!x.verified);
    return json(res,200,{total:items.length,open:open.length,overdue:open.filter(x=>x.priority===0).length});
  }
  return json(res,200,{boardNote:board.note,sheet,sheetUrl:dates?.url,readOnly,today:out.body.today,rows:items});
}

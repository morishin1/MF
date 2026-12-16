import { boardStatus } from "./board-status.js";
import { createHash } from "node:crypto";
import { canOfficeFinance, canAccessOffice, gwContext } from "./gw.js";
import { getAccessToken } from "./gdrive.js";
import { notify } from "./notify.js";

export const allowed = ctx => Boolean(ctx.tenantId && ctx.employee?.id &&
  ctx.employee.tenant_id === ctx.tenantId && canOfficeFinance(ctx) && canAccessOffice(ctx));

export function taskId(tenant,month,contract) {
  const h=createHash("sha256").update(["invoice-plan",tenant,month,contract].join(":")).digest("hex");
  return [h.slice(0,8),h.slice(8,12),"4"+h.slice(13,16),"a"+h.slice(17,20),h.slice(20,32)].join("-");
}
export function validDate(s) {
  return /^\d{4}-\d{2}-\d{2}$/.test(s) && Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0,10)===s;
}

import { parseMonthTab, candidates } from "./invoice-sheet.js";
export async function monthSheet(tenant,month,rows) {
  const {INVOICE_PLAN_TENANT,INVOICE_PLAN_SHEET_ID:id,INVOICE_PLAN_MONTH_OFFSET:offset}=process.env;
  if(!id||tenant!==INVOICE_PLAN_TENANT) return null;
  if(!/^[\w-]+$/.test(id)||!["0","1"].includes(offset)) throw Error("sheet_config");
  const date=new Date(month+"-01T00:00:00Z");
  date.setUTCMonth(date.getUTCMonth()+Number(offset));
  const suffix="【"+date.getUTCFullYear()+"."+(date.getUTCMonth()+1)+"】";
  const token=await getAccessToken("https://www.googleapis.com/auth/spreadsheets.readonly");
  const url=new URL("https://sheets.googleapis.com/v4/spreadsheets/"+id+"/values:batchGet");
  const kinds=["PP","BP"];
  for(const kind of kinds) url.searchParams.append("ranges","'"+kind+suffix+"'!A1:Q");
  const response=await fetch(url,{headers:{Authorization:"Bearer "+token},signal:AbortSignal.timeout(6000)});
  if(!response.ok) throw Error("sheet_read");
  const {valueRanges}=await response.json();
  const tabs=new Map(kinds.flatMap((kind,i)=>[...parseMonthTab(kind,valueRanges[i].values)]));
  return {suffix,url:"https://docs.google.com/spreadsheets/d/"+id+"/edit",items:candidates(rows,tabs)};
}

export async function remind(sb,today) {
  const limit=new Date(Date.parse(today)+3*86400000).toISOString().slice(0,10);
  const {data,error}=await sb.from("gw_tasks").select("id,tenant_id,assignee_id,due_on,body")
    .eq("category","月次請求").like("body","invoice-plan:%").lte("due_on",limit).in("status",["todo","doing"]);
  if(error) throw error;
  const messages=[], people=new Map(), boards=new Map();
  for(const t of data) {
    const [,month,id]=/^invoice-plan:(\d{4}-\d{2}):([a-f0-9-]{36})\n/.exec(t.body)||[];
    if(!id||!t.assignee_id||taskId(t.tenant_id,month,id)!==t.id) continue;
    const {data:p,error:e}=await sb.from("gw_billing_progress").select("sent,board_created")
      .eq("tenant_id",t.tenant_id).eq("billing_month",month).eq("site_contract_id",id).maybeSingle();
    if(e) throw e;
    if(!p||p.sent||p.board_created) continue;
    const key=t.tenant_id+":"+month;
    if(!boards.has(key))boards.set(key,await boardStatus(t.tenant_id,month));
    const state=boards.get(key).get(id);
    if(state && !["未請求","請求OK"].includes(state)) continue;
    if(!people.has(t.assignee_id)){
      const {data:emp}=await sb.from("gw_employees").select("user_id").eq("tenant_id",t.tenant_id)
        .eq("id",t.assignee_id).maybeSingle();
      people.set(t.assignee_id,emp?.user_id?await gwContext(emp.user_id):null);
    }
    const c=people.get(t.assignee_id);
    if(!c||!allowed(c)||c.tenantId!==t.tenant_id||c.employee.id!==t.assignee_id) continue;
    const stage=t.due_on<today?"期限超過":t.due_on===today?"本日期限":"期限間近";
    messages.push({tenantId:t.tenant_id,employeeId:t.assignee_id,kind:"general",
      title:"請求対応・"+stage,body:"対応期限 "+t.due_on,link:"/library.html?month="+month+"#office-plan",
      dedupeKey:["invoice-plan",t.id,t.due_on,stage].join(":")});
  }
  if(!messages.length) return 0;
  const result=await notify(messages,{replace:false});
  if(result.error) throw Error("notify");
  return result.created;
}

import assert from "node:assert/strict";
import { parseMonthTab,candidates } from "../lib/invoice-sheet.js";
const row={employeeName:"例 示",engagementKind:"bp"};
for(const kind of ["PP","BP"]){
  const pp=kind==="PP";
  const head=[],line=[];
  head[pp?4:6]="技術者名";
  head[pp?6:9]=pp?"請求書\n作成済":"請求書\n作成完了";
  head[pp?2:3]=pp?"請求書":"請求書\n送付済み";
  head[pp?13:16]="請求書提出期限";
  line[pp?4:6]="例　示";
  line[pp?6:9]="TRUE";
  line[pp?2:3]=false;
  line[pp?13:16]="第三営業日";
  const source=[...Array(pp?3:2),head,line];
  const tab=parseMonthTab(kind,source);
  const r={...row,engagementKind:kind.toLowerCase()};
  assert.deepEqual(candidates([r],tab),[{kind,line:pp?5:4,created:"済",sent:"未",rule:"第三営業日"}]);
  assert.deepEqual(candidates([r,r],tab),[null,null]);
  assert.deepEqual(candidates([r],parseMonthTab(kind,[...source,line])),[null]);
  assert.throws(()=>parseMonthTab(kind,[[]]));
}


import { boardStatus, workflow } from "../lib/board-status.js";
import { classify } from "../js/invoice-plan.js";
const config={BOARD_TENANT_ID:"t",BOARD_API_KEY:"test",BOARD_API_TOKEN:"test",
  BOARD_MONTH_OFFSET:"1",BOARD_PROJECT_MAP:JSON.stringify({a:41,b:42,c:43})};
const records=[41,42,42,43].map((project_id,i)=>({project_id,invoice_status:[2,1,3,5][i],invoice_date:"2027-01-01",total:999}));
let calls=0;
const read=async (url,options)=>{
  calls++;
  assert.equal(options.method,"GET");
  assert.equal(new URL(url).searchParams.get("invoice_date_gteq"),"2027-01-01");
  assert.equal(new URL(url).searchParams.get("invoice_date_lteq"),"2027-01-31");
  return {ok:true,json:async()=>records};
};
assert.equal((await boardStatus("another","2026-12",config,read)).get("a"),null);
assert.equal(calls,0);
const info=await boardStatus("t","2026-12",config,read);
assert.deepEqual(["a","b","c","d"].map(info.get),["請求済","要照合","一部入金済","未照合"]);
assert.equal(workflow({}),"未対応");
assert.equal(workflow({waiting:true}),"受諾待ち");
assert.equal(workflow({task:{status:"doing"}}),"対応中");
assert.equal(workflow({task:{status:"done"}}),"確認待ち");
for(const board of ["取得失敗","回収不能","要照合","未照合"])assert.equal(workflow({board}),"確認待ち");
for(const board of ["一部入金済","請求済","入金済"]){
  assert.equal(classify({status:workflow({board}),due:"2026-12-12"},"2026-12-17"),0);
}
assert.equal(workflow({sent:true,board:"未請求"}),"確認待ち");
assert.equal(classify({due:"2026-12-17"},"2026-12-17"),1);
assert.equal(classify({due:"2026-12-20"},"2026-12-17"),2);
const broken=await boardStatus("t","2026-12",config,async()=>({ok:false}));
assert.equal(broken.get("a"),"取得失敗");

import { inspectInvoice } from "../lib/invoice-checks.js";
const record={siteContractId:"c",progressId:"p",employeeId:"e",marks:{timesheet_received:true,work_confirmed:true,board_created:true,sent:true}};
const done={status:"done",due_on:"2026-12-16",assignee_id:"emp"};
const inspect=(r=record,t=done,wait=false,b="請求済",fail=false)=>inspectInvoice(r,t,wait,b,null,fail,"2026-12-17");
assert.deepEqual(inspect().missing,[]);
assert.equal(inspect().priority,0);
assert.equal(classify({verified:true,due:done.due_on},"2026-12-17"),5);
assert.ok(inspect({...record,marks:{...record.marks,sent:false}}).missing.includes("送付履歴を確認"));
assert.ok(inspect({...record,usesVendor:true}).missing.includes("BP請求書を受領"));
assert.ok(inspect(record,done,true).missing.length);
assert.ok(inspect(record,done,false,"取得失敗").missing.length);
assert.ok(inspect(record,done,false,"請求済",true).missing.length);
assert.ok(inspect(record,{...done,status:"doing"}).missing.length);
assert.notEqual(inspect().version,inspect(record,{...done,assignee_id:"other"}).version);
assert.notEqual(inspect().version,inspect(record,done,false,"入金済").version);
const open=inspect({...record,marks:{}},null,false,null);
assert.ok(open.missing.includes("担当者を設定"));
assert.ok(open.missing.includes("対応期限を設定"));

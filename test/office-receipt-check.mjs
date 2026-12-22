import assert from "node:assert/strict";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { receiptAccess, receiptCommand, runReceiptCommand, receiptView } from "../lib/office-receipt-check.js";

const actor={tenant_id:"t",id:randomUUID(),display_name:"経理 太郎"};
const ctx={tenantId:"t",employee:actor,roles:["finance"],apps:["office"]};
assert.equal(receiptAccess(ctx,"t"),true);
assert.equal(receiptAccess(ctx,"other"),false);
assert.equal(receiptAccess({...ctx,roles:["hr"]},"t"),false);
assert.equal(receiptAccess({...ctx,employee:{...actor,tenant_id:"x"}},"t"),false);
const month="2027-01";
for(const input of [{action:"install",month},{action:"start",month:"2027-13",version:""},{action:"close",month,version:""},{action:"review",version:randomUUID(),month,row:"x",decision:"ok"}]){
  assert.equal(receiptCommand(input,actor),null);
}
const cmd=receiptCommand({action:"start",month,version:"",name:"偽名",actor:"fake"},actor);
assert.equal(cmd.actor,actor.id);
assert.equal(cmd.name,actor.display_name);
const utilities={computeDigest:(_,s)=>[...createHash("sha256").update(s).digest()],
  computeHmacSha256Signature:(s,k)=>[...createHmac("sha256",k).update(s).digest()],
  DigestAlgorithm:{SHA_256:"SHA_256"},Charset:{UTF_8:"utf8"}, getUuid:randomUUID};
const app=vm.createContext({Utilities:utilities,Date,console});
for(const file of ["Mailbox","Reconcile","Bridge"]){
  vm.runInContext(readFileSync(new URL("../docs/office-receipts/"+file+".gs",import.meta.url),"utf8"),app);
}
const key="a".repeat(64),endpoint="https://script.google.com/macros/s/example/exec";
const config={key,endpoint};
const response=await runReceiptCommand(cmd,config,async(url,req)=>{
  assert.equal(url,endpoint);
  const payload=app.authenticate_(req.body,key,Date.now());
  assert.equal(payload.month,month);
  assert.throws(()=>app.authenticate_(req.body.replace(month,"2027-02"),key,Date.now()),/denied/);
  assert.throws(()=>app.authenticate_(req.body,key,Date.now()+100000),/denied/);
  return {ok:true,json:async()=>({month,rows:[],pending:true,version:randomUUID(),secret:"private"})};
});
assert.equal(response.data.pending,true);
assert(!("secret" in response.data));
assert.equal((await runReceiptCommand(cmd,{key,endpoint:"http://example.com"})).error,"unconfigured");
assert.equal(app.shift_(month,-2),"2026-11");
assert.equal(app.notice_("x@the-board.jp","[board]捺印申請承認：請求書"),"Board捺印通知");
const r=(label,received="",amount=null)=>({label,received,amount,due:"",payment:""});
const cur=[r("水道","済み",100),r("仕入先"),r("新規","済み"),r("不定期"),r("人A ／ 会社"),r("人B ／ 会社"),r("定期","済み"),r("単発")];
const old=[r("水道","済み",90),r("仕入先","済み"),r("前月のみ","済み"),r("定期","済み"),r("単発","済み")];
const rules=[["単発","単発"],["毎月","毎月"],["終了","毎月","","2027-01"],["除外","毎月","2027-01",""]];
const m=(name,hash)=>[month,name,100,"要確認",null,"secret@example.test","private","secret-link",null,"","",hash,"message-"+hash];
const mail=[m("仕入先","pdf"),m("仕入先","pdf"),m("","other")];
const bp=[["now","会社 担当","2026-11","請求書","upload"]];
const test=(saved=[])=>app.reconcile_(month,cur,old,rules,mail,bp,saved,"2027-01-30");
const {rows,summaries}=test();
const has=(s,k)=>rows.some(r=>r.label===s&&r.flags.includes(k));
assert(has("前月のみ","missing"));assert(has("水道","difference"));assert(has("新規","new"));
assert(has("仕入先","duplicate"));assert(has("毎月","missing"));assert(!has("仕入先","missing"));
assert(has("BPフォーム 2 行目","review"));assert(has("経営台帳 4 行目","review"));
assert(!rows.some(r=>["単発","終了","除外","不定期"].includes(r.label)));
const state={month,rows,version:randomUUID(),scannedAt:new Date().toISOString()};
assert.doesNotMatch(JSON.stringify([receiptView(state,month),summaries]),/secret|private|fingerprint|message-|upload/);
assert.throws(()=>app.review_(state,{action:"close"}),/incomplete/);
for(const row of rows)app.review_(state,{action:"review",row:row.id,decision:"ok",name:"担当"},"now");
assert(test(rows).rows.every(r=>r.decision==="ok"));
cur[0].amount=101;
assert.equal(test(rows).rows.find(r=>r.label==="水道").decision,"");
app.review_(state,{action:"close",name:"担当"},"now");
assert.equal(state.closedBy,"担当");
assert.throws(()=>app.review_(state,{action:"review"}),/stale/);
assert.throws(()=>app.review_({...state,pending:true,closedAt:""},{action:"close"}),/stale/);
console.log("受取請求書チェックの権限・月次照合・確認状況・非公開情報のテストに合格");

// Preserve prior periods, handwritten cells and formulas, even across gaps.
const blank=()=>Array(7).fill("");
const sharedRows=[["2026-12","前月","Gmail",1],blank(),["備考"],blank(),[month,"既存","Gmail",1],[month,"既存2","Gmail",1]];
const shared={getRange:(start,col,n)=>({
  getValues:()=>sharedRows,getFormulas:()=>sharedRows.map((_,i)=>[i===1?"=IF(...)":""]),
  setValues:values=>{assert.equal(values.length,n);sharedRows.splice(start-5,n,...values)},setValue:()=>{}
})};
app.stamp_=d=>d.toISOString().slice(0,10);
app.writeSummary_(shared,month,[["更新済","Gmail",1,"原本要確認","同額"]]);
assert.equal(sharedRows[0][1],"前月");assert.equal(sharedRows[2][0],"備考");
assert.equal(sharedRows[4][1],"更新済");assert.deepEqual([...sharedRows[5]],blank());
assert.throws(()=>app.writeSummary_(shared,month,Array(5).fill([])),/full/);
assert.equal(sharedRows[4][1],"更新済");
const bpBefore=app.reconcile_(month,[r("担当 ／ 会社")],[r("担当 ／ 会社")],[],[],[["now","会社","2026-10","請求書","doc"]],[],"");
assert(bpBefore.rows[0].flags.includes("missing"));

// Read, button, resume, concurrent actions, review and completion with a fake Google environment.
let snapshot={month,version:"",pending:false,rows:[]}, scans=0, summariesWritten=0;
Object.assign(app,{
  FORM:"test",BP_TAB:1,
  stateFor_:()=>structuredClone(snapshot),
  saveState_:(_,s)=>{snapshot=structuredClone(s)},
  privateStore_:()=>({tab:{getParent:()=>({}),getDataRange:()=>({getValues:()=>[[]]})}}),
  target_:()=>({getParent:()=>({}),getRange:()=>({getValues:()=>[]})}),
  monthRows_:(_,ym)=>[r("月額",ym===month?"":"済み")],
  checkAccount_:()=>{},Gmail:{Users:{Labels:{list:()=>({})}}},
  import_:()=>++scans>=2,writeSummary_:()=>summariesWritten++,
  SpreadsheetApp:{flush:()=>{},openById:()=>({getSheetByName:()=>({
    getSheetId:()=>1,getLastRow:()=>1,getRange:()=>({getDisplayValue:()=>"請求対象月",getValues:()=>[]})
  })})}
});
const action=(action,extra={})=>app.execute_({...cmd,action,version:snapshot.version,...extra},Date.now());
action("read");assert.equal(scans,0);
assert(action("start").pending);assert.equal(summariesWritten,0);
assert.throws(()=>action("start"),/stale/);
action("read");assert.equal(scans,1);
assert.equal(action("next").pending,false);
assert.equal(summariesWritten,1);
assert.throws(()=>action("review",{version:randomUUID()}),/stale/);
action("review",{row:snapshot.rows[0].id,decision:"waiting"});
assert.throws(()=>action("close"),/incomplete/);
action("review",{row:snapshot.rows[0].id,decision:"none"});
assert(action("close").closedAt);
assert.equal(scans,2);
assert.equal(action("start").closedAt,"");
assert.equal(snapshot.rows[0].decision,"none");
console.log("月別の書き込み、手動開始、再開、同時更新と完了のテストに合格");

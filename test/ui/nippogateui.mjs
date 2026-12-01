// 翌営業日の予定が未登録または確認不能でも提出可能（画面 + 再確認）のブラウザテスト。
import { launch, BASE } from "../_browser.mjs";
const br=await launch();
const page=await br.newPage({viewport:{width:1280,height:960},timezoneId:"Asia/Tokyo"});
const assert=(ok,label)=>{if(!ok)throw new Error("NG "+label);console.log("OK "+label)};
const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
let allow=false,gateError=false,postCount=0;
const errors=[];
page.on("pageerror",e=>errors.push(String(e)));
page.on("dialog",d=>d.accept());
await page.addInitScript(()=>{
 localStorage.setItem("kp_session",JSON.stringify({access_token:"x",email:"member@test.co.jp"}));
 localStorage.setItem("kp_layout",JSON.stringify({appRole:"member",name:"担当者",shows:{},stage:null}));
});
await page.route("**/api/**",route=>{
 const req=route.request(),url=new URL(req.url());
 const send=(o,s=200)=>route.fulfill({status:s,contentType:"application/json",body:JSON.stringify(o)});
 if(url.pathname==="/api/me")return send({email:"member@test.co.jp",appRole:"member",isAdmin:false,shows:{},
   gw:{tenantId:"tenant-1",roles:[],stage:null,employee:{id:"employee-1",display_name:"担当者",status:"active"}}});
 if(url.pathname==="/api/schedule/day-gate"){
   if(gateError)return send({error:"schedule_check_unavailable",hint:"DB確認エラー"},503);
   return send({ready:allow,targetDate:"2026-10-21",count:allow?1:0});
 }
 if(url.pathname==="/api/schedule")return send({events:[],bookings:[],tasks:[],external:{events:[]},googleLink:{}});
 if(url.pathname==="/api/tasks/focus")return send({today:today,tomorrowDate:"2026-10-21",todayTasks:[],tomorrowTasks:[],
    tomorrowState:null,openTasks:[],carryOver:[],people:[],qualityLevels:[],max:3});
 if(url.pathname==="/api/nippo/plan")return send({plan:null});
 if(url.pathname==="/api/nippo"){
   if(req.method()==="POST"){postCount++;return send({ok:true,ai:{configured:false}});}
   return send({date:today,weekStart:today,me:{userId:"member",name:"担当者"},today:null,recent:[],replies:[],
     evals:[],aiConfigured:false,thanks:[],weekly:null,weekClosing:{isToday:false,filled:true},
     openActions:[],todayActions:[],criteria:[],kpisToday:[],team:[],notSubmitted:[]});
 }
 if(url.pathname==="/api/notifications")return send({notifications:[],unread:0});
 return send({});
});
await page.goto(BASE+"/nippo.html");
await page.locator("#f-work .np-item").first().waitFor();
assert(!await page.locator("#np-schedule-gate").isVisible(), "予定案内を日報入力から分離");
assert(await page.locator("#write-card").isVisible(), "入力欄を表示");
assert(await page.locator("#np-submit-top").getAttribute("data-can-submit") === "true", "予定が0件でも提出可");
assert(!await page.locator("#np-schedule-gate").evaluate(el => el.open), "予定案内は必要なときに開く");
assert(await page.locator("#np-gate-calendar").getAttribute("href") === "/calendar.html?date=2026-10-21", "対象日へ移動できる");

async function submit(count, button) {
  const row = page.locator("#f-work .np-item").first();
  await row.locator("[data-k=task]").fill("テスト業務");
  await row.locator(".did .yes").click();
  await row.locator("textarea[data-k=result], input[data-k=result]").fill("提出できることを確認");
  const posted = page.waitForResponse(r => new URL(r.url()).pathname === "/api/nippo" && r.request().method() === "POST");
  await page.locator(button).click();
  await posted;
  await page.waitForFunction(() => !document.getElementById("pane-mine").inert);
  assert(postCount === count, "クリック1回で提出");
}
await submit(1, "#np-submit-top");
allow = true;
await page.locator("#tab-plan").click();
await page.locator("#np-submit-recheck").click();
await page.locator("#np-schedule-gate").waitFor({state:"hidden"});
assert(await page.locator("#np-submit-top").getAttribute("data-can-submit") === "true", "予定登録後も提出可");
allow = false;
await submit(2, "#submit-btn");
gateError = true;
await page.reload();
await page.locator("#f-work .np-item").first().waitFor();
assert((await page.locator("#np-submit-status").innerText()).includes("未確認"), "確認障害は未登録と区別");
await submit(3, "#np-submit-top");
assert(errors.length === 0, "JSエラーなし: " + errors.join(" / "));
await br.close();
console.log("日報提出は翌営業日の予定確認から独立");

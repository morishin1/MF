// Real dashboard HTML/report renderer with synthetic APIs; no business writes.
import assert from "node:assert/strict";
import {Script} from "node:vm";
import {readFileSync} from "node:fs";
import {resolve,dirname} from "node:path";
import {fileURLToPath} from "node:url";
import {launch} from "../_browser.mjs";
const root=resolve(dirname(fileURLToPath(import.meta.url)),"../..");
const browser=await launch();
try {
for(const width of [1280,390]){
 const page=await browser.newPage({viewport:{width,height:900}});
 page.setDefaultTimeout(10000);
 const errors=[];page.on("pageerror",e=>errors.push(e.message));
 const metric={matchingCount:2,unsubmittedMatchedCount:0,proposalSentCount:2,meetingEventCount:1,meetingCohortCount:1,conversionRate:50,closedCount:1,byOwner:[],blastCompanies:[],lossReasons:[{label:"理由未取得",count:1}],byCompany:[{companyName:"架空企業",sentCount:2,meetingCount:1,rate:50}],roleRows:{proposal:[],cs:[],closing:[]},sentRecords:[],wonCohortCount:0,dailyTrend:[{date:"2026-10-30",sent:2,meetings:1}],sentByHour:[{hour:10,label:"10時",count:2}]};
 const report={engerRevenue:{monthly_forecast:600000,monthly_confirmed:800000,referral_forecast:150000,referral_confirmed:1200000,excluded_count:1},period:{from:"2026-10-30",to:"2026-10-30"},previousPeriod:{from:"2026-10-29",to:"2026-10-29"},metrics:metric,previousMetrics:metric,insights:{issues:[],improvements:[],actions:[]}};
 const queue={total:6,rows:Array.from({length:6},(_,i)=>({id:"c"+i,name:"架空企業"+i,next:"確認",statusLabel:"未対応"}))};
 const decision={metrics:{openCases:5,proposalToVerify:2,contactToInspect:2,interviewToInspect:1},partial:false,note:"Salesに同期済み",updatedAt:"2026-11-03T02:00:00Z",priority:[{title:"架空の確認案件",companyName:"架空企業",statusLabel:"提案前の条件確認",sourceProposalId:null,hasRegisteredOwner:true}]};
 const apiFixture=`window.__analyticsQueries=[];window.API={api:async(url)=>{if(url==="/api/sales/company-registrations?countOnly=1")return {total:3};if(url.startsWith("/api/sales/decision-brief"))return (${JSON.stringify(decision)});if(url==="/api/sales/enger-focus")return ({source:"enger",complete:true,jobs:{count:1,rows:[{id:"11111111-1111-4111-8111-111111111111",no:123,title:"検証用の注力案件",role:"AI",skills:["Python"],decisionDue:null}]},talents:{count:1,rows:[{id:"22222222-2222-4222-8222-222222222222",no:456,initials:"AB",role:"エンジニア",skills:["React"],decisionDue:null}]}});window.__analyticsQueries.push(url);return (${JSON.stringify(report)});},salesDashboard:async()=>({sections:${JSON.stringify({click:queue,replied:queue,follow:queue,attack:queue})}}),listSalesApproaches:async()=>({approaches:[]}),warm(){},swr:async(k,f,cb)=>cb(await f()),morph:(el,html)=>el.innerHTML=html};`;
 new Script(apiFixture); // Fail immediately if the generated mock is not valid JavaScript.
 await page.route("**/*",async route=>{
  const u=new URL(route.request().url()),path=u.pathname;
  if(["fonts.googleapis.com","fonts.gstatic.com"].includes(u.host)) return route.continue();
  if(u.host!=="dashboard.test") return route.abort();
  if(path==="/js/api-client.js")return route.fulfill({contentType:"application/javascript",body:apiFixture});
  if(path==="/js/layout-marketing.js")return route.fulfill({contentType:"application/javascript",body:""});
  if(path==="/js/sales-layout.js")return route.fulfill({contentType:"application/javascript",body:'window.SalesLayout={esc:v=>String(v??"").replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;"),fmt:v=>v||"",fmtDay:v=>v||"",ago:()=>"",allows:()=>true,init:async()=>({})};'});
  if(!["/sales/index.html","/js/sales-company-registrations.js","/js/sales-dashboard-report.js","/js/sales-dashboard-tabs.js","/js/sales-decision-board.js","/js/sales-enger-focus.js","/js/sales-company-reference.js","/js/sales-visuals.js","/css/app.css","/css/sales-dashboard.css","/css/sales-design.css","/css/sales-dashboard-issue.css","/img/logo.svg"].includes(path))return route.abort();
  return route.fulfill({body:readFileSync(resolve(root,"."+path)),contentType:path.endsWith(".js")?"application/javascript":path.endsWith(".css")?"text/css":path.endsWith(".svg")?"image/svg+xml":"text/html"});
 });
 await page.goto("https://dashboard.test/sales/index.html");
 await page.waitForFunction(()=>window.SalesDashboardReport&&window.SalesDashboardTabs&&window.SalesDecisionBoard, null, {timeout:5000});
 assert.deepEqual(errors,[], "page scripts must initialize without errors");
 assert.equal(await page.locator("#db-panel-today").isVisible(),true);
 assert.equal(await page.locator('.db-page-actions a[href="https://enger.jp/business/agent"]').count(),1);
 assert.equal(await page.locator('.db-action-grid a').count(),3);
 assert.equal(await page.locator('.db-period-help').getAttribute('open'),null);
 assert.equal(await page.locator('[data-meeting-launch]').count(),0);

 assert.equal(await page.locator("#db-panel-analysis").isVisible(),false);
 assert.equal(await page.locator("#db-global-period-summary").isVisible(),true);
 await page.getByRole("button",{name:"今日",exact:true}).click();
 assert.match(page.url(),/period=today/);
 assert.match(await page.locator("#db-global-period-summary").innerText(),/今日/);
 await page.getByRole("link",{name:"新着企業 承認待ち 3件"}).waitFor();
 assert.match(await page.locator("#sales-new-companies").getAttribute("href"),/view=registrations#registrations$/);
 await page.locator('#db-overview-content .db-overview-kpi').first().waitFor();
 assert.match(await page.locator('#db-overview-content').innerText(),/提案送信/);
 const revenue = page.getByRole("region", { name: "ENGERの売上見込み・成約確定" });
 assert.match(await revenue.getByRole("row", { name: /SES月額/ }).innerText(), /600,000.*800,000/s);
 assert.match(await revenue.getByRole("row", { name: /人材紹介成功報酬/ }).innerText(), /150,000.*1,200,000/s);
 assert.match(await page.evaluate(()=>window.__analyticsQueries.at(-1)),/period=today/);
 const sharedCount=await page.evaluate(()=>window.__analyticsQueries.length);

 await page.locator(".db-focus-optional > summary").click();
 await page.locator("#db-decision-board .db-decision-item").first().waitFor();
 await page.locator("#db-focus-jobs-list .db-focus-row").first().waitFor();
 assert.match(await page.locator("#db-focus-jobs-list").innerText(),/検証用の注力案件/);
 assert.match(await page.locator("#db-focus-talents-list").innerText(),/AB/);
 assert.equal(await page.locator('#db-decision-board [data-metric="openCases"]').count(),1,"Clickable open-case count");
 assert.ok(await page.locator('.db-focus-steps a[href*="matching?tab=job"]:visible').count()>0);
 assert.ok(await page.locator('.db-focus-steps a[href*="matching?tab=talent"]:visible').count()>0);
 assert.equal(await page.locator("#list-click .sl-row").count(),0,"Legacy attack queue must not fetch on initial paint");
 assert.equal(await page.locator("#db-legacy-queue").getAttribute("open"),null);
 assert.equal(await page.locator("#sec-history").getAttribute("open"),null);
 await page.locator("#db-merged-rankings > summary").click();
 await page.locator("#db-rankings-content").getByText("案件の確認優先 TOP10",{exact:false}).waitFor();
 assert.match((await page.evaluate(()=>window.__analyticsQueries.at(-1))),/period=today/);
 await page.getByRole("tab",{name:"詳細分析"}).click();
 assert.equal(await page.evaluate(()=>window.__analyticsQueries.length),sharedCount,"tab switches reuse the summary report");
 const beforeSwitch=await page.evaluate(()=>window.__analyticsQueries.length);
 await page.getByRole("button",{name:"先週",exact:true}).click();
 await page.waitForFunction(n=>window.__analyticsQueries.length>n,beforeSwitch);
 assert.match((await page.evaluate(()=>window.__analyticsQueries.at(-1))),/period=last_week/);
 assert.equal(await page.locator("#db-panel-analysis").isVisible(),true);
 await page.locator("#db-business-content .sv-line svg").waitFor();
 await page.locator("#db-business-content .sv-ring").waitFor();
 assert.ok(await page.locator(".sv-bar-fill").count()>0,"Visual histogram and funnel render");
 await page.locator(".db-deep-dive > summary").click();
 await page.getByText("提案先企業別（分母・面談率）",{exact:true}).click();
 assert.equal(await page.getByRole("cell",{name:"架空企業",exact:true}).count(),1);
 await page.getByRole("button",{name:"直近7日",exact:true}).click();
 assert.equal(await page.getByRole("button",{name:"直近7日",exact:true}).getAttribute("aria-pressed"),"true");
 await page.getByRole("button",{name:"期間指定",exact:true}).click();
 await page.locator("#db-period-from").fill("2026-10-01");
 await page.locator("#db-period-to").fill("2026-10-30");
 await page.getByRole("button",{name:"この期間で表示"}).click();
 assert.match(page.url(),/period=custom/);
 assert.match(page.url(),/from=2026-10-01/);
 assert.match(page.url(),/to=2026-10-30/);
 await page.getByRole("tab",{name:"営業サマリー"}).click();
 assert.equal(await page.locator("#db-panel-today").isVisible(),true);
 assert.equal(await page.locator("#db-decision-board").isVisible(),true);
 assert.equal(await page.locator("#sec-click").isVisible(),false);
 await page.locator("#db-legacy-queue > summary").click();
 await page.locator("#list-click .sl-row").first().waitFor();
 assert.equal(await page.locator("#sec-click").isVisible(),true);
 assert.equal(await page.locator("#sec-attack").isVisible(),false);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false);
 assert.deepEqual(errors,[]);
 await page.close();
}

// Exercise individual and bulk approvals with isolated applicants. No live registration is changed.
for (const width of [1280,390]) {
 const page=await browser.newPage({viewport:{width,height:900}});
 const rows=[
   {user_id:"new",application_id:"r1",company_name:"新規株式会社",contact_name:"確認担当",email:"new@example.invalid",submitted_at:"2026-12-14T02:00:00Z",companies:[],has_match:false},
   {user_id:"existing",application_id:"r2",company_name:"既存株式会社",email:"existing@example.invalid",submitted_at:"2026-12-13T02:00:00Z",companies:[{id:"matched",name:"既存株式会社",company_no:"203",website:"https://example.invalid"}],has_match:true},
   {user_id:"new2",application_id:"r3",company_name:"新規二株式会社",email:"new2@example.invalid",submitted_at:"2026-12-12T02:00:00Z",companies:[],has_match:false},
   {user_id:"blocked",application_id:"r4",company_name:"要確認株式会社",email:"blocked@example.invalid",submitted_at:"2026-12-11T02:00:00Z",companies:[],has_match:true},
   {user_id:"retry",application_id:"r5",company_name:"再試行株式会社",email:"retry@example.invalid",submitted_at:"2026-12-10T02:00:00Z",companies:[],has_match:false}
 ];
 await page.route("**/*",async route=>{
   const url=new URL(route.request().url());
   if(url.host!=="registrations.test") return route.abort();
   const type=url.pathname.endsWith(".js")?"application/javascript":url.pathname.endsWith(".css")?"text/css":"text/html";
   if(url.pathname==="/sales/company-segments.html"||url.pathname==="/js/sales-company-registrations.js")
     return route.fulfill({contentType:type,body:readFileSync(resolve(root,"."+url.pathname))});
   if(url.pathname==="/js/api-client.js") return route.fulfill({contentType:type,body:
     'const records='+JSON.stringify(rows)+';let failOnce=true;window.calls=[];window.API={isLoggedIn:()=>true,api:async(url,options)=>{if(options){window.calls.push(options.body);if(options.body.userId==="retry"&&failOnce){failOnce=false;throw {hint:"照合を再確認"}}records.splice(records.findIndex(r=>r.user_id===options.body.userId),1);return {approved:true}}return {total:records.length,items:records}}};'});
   return route.fulfill({contentType:type,body:""});
 });
 await page.goto("https://registrations.test/sales/company-segments.html?view=registrations#registrations");
 await page.getByText("承認待ち 5件",{exact:true}).waitFor();
 const existing=page.getByRole("row").filter({hasText:"既存株式会社"});
 const blocked=page.getByRole("row").filter({hasText:"要確認株式会社"});
 const all=page.getByRole("checkbox",{name:"このページの承認可能な企業をすべて選択"});
 const bulk=page.getByRole("button",{name:"選択した企業を承認"});
 assert.equal(await bulk.isDisabled(),true);
 assert.equal(await existing.getByRole("button",{name:"承認する"}).isDisabled(),true);
 assert.equal(await existing.getByRole("checkbox").isDisabled(),true);
 assert.equal(await blocked.getByRole("checkbox").isDisabled(),true);
 await all.check();
 assert.equal(await page.locator("#registration-selected").textContent(),"3件選択中");
 await all.uncheck();
 await existing.getByRole("combobox").selectOption("matched");
 await existing.getByRole("checkbox").check();
 await existing.getByRole("combobox").selectOption("");
 assert.equal(await existing.getByRole("checkbox").isChecked(),false);
 await existing.getByRole("combobox").selectOption("matched");
 await existing.getByRole("button",{name:"承認する"}).click();
 await page.getByText("承認待ち 4件",{exact:true}).waitFor();
 await all.check();
 page.once("dialog",dialog=>dialog.dismiss());
 await bulk.click();
 assert.equal(await page.evaluate(()=>window.calls.length),1);
 page.once("dialog",dialog=>dialog.accept());
 await bulk.click();
 await page.getByText("承認待ち 2件",{exact:true}).waitFor();
 await page.getByText(/2件を承認しました。 1件未完了/).waitFor();
 assert.equal(await bulk.isDisabled(),true);
 assert.equal(await blocked.getByRole("button",{name:"承認する"}).isDisabled(),true);
 const retry=page.getByRole("row").filter({hasText:"再試行株式会社"});
 await retry.getByRole("button",{name:"承認する"}).click();
 await page.getByText("承認待ち 1件",{exact:true}).waitFor();
 assert.deepEqual(await page.evaluate(()=>window.calls),[
   {userId:"existing",applicationId:"r2",createCompany:false,companyId:"matched"},
   {userId:"new",applicationId:"r1",createCompany:true,companyId:null},
   {userId:"new2",applicationId:"r3",createCompany:true,companyId:null},
   {userId:"retry",applicationId:"r5",createCompany:true,companyId:null},
   {userId:"retry",applicationId:"r5",createCompany:true,companyId:null}
 ]);
 assert.equal(await page.locator("#registration-list tbody tr").count(),1);
 await page.close();
}
console.log("PASS Sales dashboard PC/mobile graphs, company table, compact queues, period control, overflow");
} finally {await browser.close();}

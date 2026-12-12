import assert from "node:assert/strict";
import {launch,BASE} from "../_browser.mjs";
const browser=await launch();
try{
 for(const width of [1280,390]){
  const ctx=await browser.newContext({viewport:{width,height:860}});
  await ctx.route("**/js/api-client.js*",r=>r.fulfill({contentType:"application/javascript",body:`
window.__row={id:"00000000-0000-4000-8000-000000000001",version:1,status:"draft",payload:{draft:{title:"配信対象のPR",summary:"テスト原稿",features:[],images:[]}}};
window.__writes=[];
window.API={isLoggedIn:()=>true,api:async(path,opt={})=>{
 if(path==="/api/marketing/pr-drafts"){
  if(opt.method==="POST"){const p=opt.body.patch||{};window.__writes.push(opt.body);const row=window.__row,meta=row.payload.list_meta||{};
   if(opt.body.action==="list_metadata"){meta.archived=opt.body.archived;row.payload.list_meta=meta;row.version++;return {item:structuredClone(row)};}
   if(Object.hasOwn(p,"analysis"))meta.analysis=p.analysis;if(Object.hasOwn(p,"lp_url"))meta.lp_url=p.lp_url;
   if(p.display_title)meta.display_title=p.display_title;row.payload.list_meta=meta;
   if(Object.hasOwn(p,"press_date")){if(p.press_date)row.payload.press_record={date:p.press_date,url:p.press_url||row.payload.press_record?.url||""};else delete row.payload.press_record;}else if(p.press_url)row.payload.press_record.url=p.press_url;
   row.version++;return {item:structuredClone(row)};
  }
  return {ready:true,canSave:true,items:[structuredClone(window.__row)]};
 }
 return {items:[],sources:[],employees:[],videoSites:[],readsReady:true,openCount:0};
}};
`}));
  await ctx.route("**/js/marketing-layout.js*",r=>r.fulfill({contentType:"application/javascript",body:"window.MarketingLayout={init:async()=>{document.body.classList.add('marketing-app','of-app');return {};},esc:s=>String(s??''),fmt:s=>s||'',fmtDay:s=>s||'',pill:s=>String(s)};"}));
  await ctx.route(/^https:\/\/fonts\./,r=>r.fulfill({contentType:"text/css",body:""}));
  const page=await ctx.newPage();page.on("dialog",d=>d.accept());const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(BASE+"/marketing/?view=files");
  await page.locator("#savedPrList").getByRole("button",{name:"配信対象のPR",exact:true}).click();
  const modal=page.locator(".spr-detail-dialog");
  await modal.getByLabel("実際の配信日",{exact:true}).fill("2026-11-01");
  await modal.getByRole("button",{name:"保存する",exact:true}).click();
  await page.locator("#mkt-panel-analytics").waitFor();
  const analysis=page.locator("#marketing-pr-analysis");
  await analysis.getByRole("button",{name:"配信対象のPR",exact:true}).waitFor();
  assert.equal(await page.locator("#savedPrList").getByRole("button",{name:"配信対象のPR",exact:true}).count(),0);
  assert.equal(await analysis.getByRole("button",{name:"URL未設定",exact:true}).count(),2);
  await analysis.getByRole("button",{name:"配信対象のPR",exact:true}).click();
  await modal.getByLabel("PR TIMES掲載URL",{exact:true}).fill("https://prtimes.jp/main/html/rd/p/test.html");
  await modal.getByLabel("公開LP URL",{exact:true}).fill("https://example.com/lp");
  await modal.getByRole("button",{name:"保存する",exact:true}).click();
  await modal.waitFor({state:"hidden"});
  assert.equal(await analysis.getByRole("link",{name:"PRを見る"}).getAttribute("href"),"https://prtimes.jp/main/html/rd/p/test.html");
  assert.equal(await analysis.getByRole("link",{name:"LPを見る"}).getAttribute("href"),"https://example.com/lp");
  await analysis.getByLabel("配信対象のPRを選択",{exact:true}).check();
  await analysis.getByRole("button",{name:"非表示へ移動",exact:true}).click();
  await analysis.getByRole("button",{name:"配信対象のPR",exact:true}).waitFor({state:"hidden"});
  await analysis.getByRole("button",{name:"非表示のPR",exact:true}).click();
  const list=page.locator("#savedPrList");
  await list.getByRole("button",{name:"配信対象のPR",exact:true}).waitFor();
  await list.getByLabel("配信対象のPRを選択",{exact:true}).check();
  await list.getByRole("button",{name:"一覧に戻す",exact:true}).click();
  await list.getByRole("button",{name:"配信対象のPR",exact:true}).waitFor({state:"hidden"});
  await page.locator("#mkt-tab-analytics").click();
  await analysis.getByRole("button",{name:"配信対象のPR",exact:true}).waitFor();
  await analysis.getByRole("button",{name:"配信対象のPR",exact:true}).click();
  await modal.getByLabel("実際の配信日",{exact:true}).fill("");
  await modal.getByRole("button",{name:"保存する",exact:true}).click();
  await modal.waitFor({state:"hidden"});
  await list.getByRole("button",{name:"PR一覧へ戻る",exact:true}).click();
  await list.getByRole("button",{name:"配信対象のPR",exact:true}).waitFor();
  assert.equal(await analysis.getByRole("button",{name:"配信対象のPR",exact:true}).count(),0);
  assert.equal(await page.evaluate(()=>window.__writes.length),5);
  assert.deepEqual(errors,[]);await ctx.close();
 }
}finally{await browser.close();}
console.log("Automatic analysis placement, URL editing, hide/restore, and date correction passed.");

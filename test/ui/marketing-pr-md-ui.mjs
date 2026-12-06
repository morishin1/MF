import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {launch,BASE} from "../_browser.mjs";
const browser=await launch();
try{
 for(const width of [1280,390]){
  const context=await browser.newContext({viewport:{width,height:860},acceptDownloads:true});
  await context.route("**/js/api-client.js*",r=>r.fulfill({contentType:"application/javascript",body:"window.__writes=[];window.API={isLoggedIn:()=>true,api:async(path,opt={})=>{if(opt.method&&opt.method!=='GET')window.__writes.push(opt);if(path==='/api/marketing/pr-drafts')return {ready:true,canSave:true,items:[]};return {items:[],sources:[],employees:[],videoSites:[],readsReady:true,openCount:0};}};"}));
  await context.route("**/js/marketing-layout.js*",r=>r.fulfill({contentType:"application/javascript",body:"window.MarketingLayout={init:async()=>{document.body.classList.add('marketing-app','of-app');return {};},esc:s=>String(s??''),fmt:s=>s||'',fmtDay:s=>s||'',pill:s=>String(s)};"}));
  await context.route(/^https:\/\/fonts\./,r=>r.fulfill({contentType:"text/css",body:""}));
  const page=await context.newPage();const errors=[];page.on("pageerror",e=>errors.push(e.message));
  await page.goto(BASE+"/marketing/?step=pr&tab=production&period=30&prSite=&contentType=pr");
  const form=page.locator("#marketing-pr-md");
  await form.getByLabel("タイトル",{exact:true}).fill("地域AI研修");
  assert.equal(await form.locator("[data-pr-md-field]").count(),10);
  assert.equal(await page.locator("#marketing-legacy-editor").evaluate(e=>e.open),false);
  assert.equal(await page.locator("#marketing-handoff-pr-composer").isVisible(),false);
  await form.locator("details").filter({hasText:"メインビジュアル"}).locator("summary").click();
  await form.getByLabel("メインビジュアル",{exact:true}).fill("写真.jpg");
  await form.locator("details").filter({hasText:"実績・具体的な事例"}).locator("summary").click();
  await form.getByLabel("実績・具体的な事例",{exact:true}).fill("参加10人");
  const dl=page.waitForEvent("download");
  await form.getByRole("button",{name:"MDをダウンロード",exact:true}).click();
  const file=await dl;assert.match(file.suggestedFilename(),/地域AI研修.*\.md$/);
  const md=readFileSync(await file.path(),"utf8");assert.match(md,/> 写真\.jpg/);assert.match(md,/> 参加10人/);assert.match(md,/### 10\. 会社概要・問い合わせ先/);
  assert.equal(await page.evaluate(()=>window.__writes.length),0);
  await form.getByRole("button",{name:"完成ファイルをアップロード"}).click();
  const upload=page.locator(".mf-file-dialog");await upload.waitFor();
  assert.equal(await upload.locator("input").first().inputValue(),"地域AI研修");
  await upload.getByRole("button",{name:"閉じる ×"}).click();
  assert.equal(await page.locator("#mkt-panel-list").isVisible(),true);
  await page.getByRole("button",{name:"企画を作る",exact:true}).click();
  assert.equal(await form.getByLabel("タイトル",{exact:true}).inputValue(),"地域AI研修");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.equal(await page.evaluate(()=>window.__writes.length),0);
  assert.deepEqual(errors,[]);
  await context.close();console.log(width+"px MD download and upload handoff passed");
 }
}finally{await browser.close();}

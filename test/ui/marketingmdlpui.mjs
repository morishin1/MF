import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {BASE,launch} from "../_browser.mjs";
const sample=readFileSync(new URL("../fixtures/marketing/pr-lp-sample.md",import.meta.url),"utf8");
const browser=await launch();
try{
 for(const [width,output] of [[390,"both"],[768,"press"],[1440,"lp"]]){
  const context=await browser.newContext({viewport:{width,height:880}});
  const page=await context.newPage();
  const errors=[];page.on("pageerror",e=>errors.push(e.message));
  const pr="00000000-0000-4000-8000-000000000123",id="00000000-0000-4000-8000-000000000456";
  let source,item,saves=0,lpAttempts=0;
  await context.route("**/js/api-client.js*",r=>r.fulfill({contentType:"text/javascript",body:'window.API={isLoggedIn:()=>true,api:async(path,opts)=>{const r=await fetch(path,{method:opts?.method||"GET",body:opts?.body?JSON.stringify(opts.body):undefined});if(!r.ok)throw Error("fixture");return r.json();}}'}));
  await context.route("**/js/marketing-layout.js*",r=>r.fulfill({contentType:"text/javascript",body:'window.MarketingLayout={init:async()=>({me:{access:{marketing:true}}}),esc:s=>String(s??""),fmt:s=>s||"",fmtDay:s=>s||"",pill:s=>String(s)};'}));
  await context.route("**/api/**",async route=>{
   const req=route.request(),u=new URL(req.url()),post=req.method()==="POST",body=post?req.postDataJSON():{};
   let data={items:[],sources:[],employees:[],videoSites:[],readsReady:true};
   if(u.pathname.endsWith("/pr-drafts")){
    if(post){saves++;source={id:pr,version:1,status:"draft",payload:body.payload};}
    data=post?{item:source}:{ready:true,items:source?[source]:[]};
   }
   if(u.pathname.endsWith("/lps")){
    if(post){
     lpAttempts++;assert.equal(body.pr,pr);assert.equal(body.action,"save");
     if(width===390&&lpAttempts===1)return route.fulfill({status:503,json:{error:"not_ready"}});
     item={id,pr,version:1,state:"draft",site:body.site,slug:body.slug,draft:body.draft,title:body.draft.title,url:null};
    }
    data=u.searchParams.has("list")?{items:item?[item]:[],more:false}:{ready:true,item,canSave:true,canPublish:false,reason:"公開先は準備中です。"};
   }
   await route.fulfill({json:data});
  });
  await page.goto(BASE+"/marketing/?step=pr&editor=legacy");
  const markdown=sample.replace("outputs: both","outputs: "+output);
  if(width===390){
   await page.getByText("Markdown本文を貼り付ける",{exact:true}).click();await page.getByLabel("Markdown本文",{exact:true}).fill(markdown);
   await page.getByRole("button",{name:"貼り付けた原稿を読み込む"}).click();
  }else await page.locator(".mpr-import input[type=file]").setInputFiles({name:"原稿.markdown",mimeType:"text/markdown",buffer:Buffer.from(markdown)});
  await page.getByRole("button",{name:"選択した項目を入力欄に反映する"}).click();
  assert.equal(await page.getByLabel("作成するもの",{exact:true}).inputValue(),output);assert.equal(saves,0);
  if(output!=="press"){
   await page.getByRole("button",{name:"LPを確認",exact:true}).click();
   await page.frameLocator('iframe[title="LP下書きプレビュー"]').getByRole("heading",{level:1}).waitFor();
   assert.equal(saves,0);
  }
  const create=page.getByRole("button",{name:"選択した下書きを作成・保存"});await create.click();
  if(output==="press"){
   await page.getByText("PR下書きを保存しました。",{exact:true}).waitFor();assert.equal(lpAttempts,0);
  }else{
   if(width===390){await page.getByText(/^共通原稿は保存済みです。/).waitFor();await create.click();}
   await page.waitForURL("**/marketing/lp.html?**");await page.locator("#lp-title").waitFor();
   await page.waitForFunction(()=>document.getElementById("lp-slug")?.value==="ai-business-event-sample");
   assert.match(await page.locator("#lp-title").inputValue(),/AI活用体験会/);
   assert.ok(await page.locator("#lp-public-link").isHidden());assert.ok(await page.locator("#lp-publish").isDisabled());
   await page.getByRole("button",{name:"スマホ",exact:true}).click();
   assert.equal(await page.locator("#lp-mobile").getAttribute("aria-pressed"),"true");
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
   await page.goto(BASE+"/marketing/?step=lp");await page.getByRole("link",{name:"編集・確認"}).waitFor();
   assert.match(await page.locator("#lp-list-rows").innerText(),/AI活用体験会/);
  }
  assert.equal(saves,1);assert.equal(source.payload.production.outputs,output);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.deepEqual(errors,[]);await context.close();console.log(width+"px "+output+" passed");
 }
}finally{await browser.close();}

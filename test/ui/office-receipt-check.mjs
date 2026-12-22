import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { launch, BASE } from "../_browser.mjs";
import { accessOf } from "../../lib/gw.js";

const browser=await launch();
try {
  for(const width of [1366,390]){
    const page=await browser.newPage({viewport:{width,height:870}});
    const me={appRole:"staff",gw:{roles:["finance"],tenantId:"t",employee:{id:randomUUID(),status:"active"}},access:accessOf({roles:["finance"],apps:["office"]})};
    const errs=[],actions=[];
    page.setDefaultTimeout(6500);
    page.on("pageerror",e=>errs.push(e.message));
    page.on("dialog",d=>d.accept());
    await page.addInitScript(()=>localStorage.setItem("kp_session",JSON.stringify({access_token:"fixture",email:"finance@example.invalid"})));
    let data={month:"2027-01",version:"",rows:[]};
    await page.route("**/*",async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==new URL(BASE).origin)return route.abort();
      if(!url.pathname.startsWith("/api/"))return route.continue();
      if(url.pathname==="/api/me")return route.fulfill({json:me});
      if(url.pathname!=="/api/office/receipt-check")return route.fulfill({json:{}});
      const b=req.postDataJSON();
      actions.push(b.action);
      if(b.action==="start")data={...data,pending:true,version:randomUUID()};
      if(b.action==="next")data={...data,pending:false,version:randomUUID(),scannedAt:new Date().toISOString(),scannedBy:"経理",rows:[
        {id:"a",decision:"",label:"仕入先A",flags:["missing"],previous:"済み"},
        {id:"b",decision:"ok",label:"長い支払先名の表示を確認するテスト株式会社",flags:["received"],current:"済み"}]};
      if(b.action==="review")Object.assign(data.rows[0],{decision:b.decision,by:"経理",at:new Date().toISOString()});
      if(b.action==="close")Object.assign(data,{closedBy:"経理",closedAt:new Date().toISOString()});
      if(b.month==="2026-12")return route.fulfill({status:409,json:{hint:"最新の結果を表示してください。"}});
      return route.fulfill({json:data});
    });
    await page.goto(BASE+"/office/receipt-check.html?month=2027-01");
    await page.locator("#rc-run:enabled").waitFor();
    assert.deepEqual(actions,["read"]);
    await page.click("#rc-run");
    await page.locator("[data-filter=missing]").waitFor();
    assert.deepEqual(actions,["read","start","next"]);
    assert.equal(await page.locator("#rc-rows article").count(),2);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.click("[data-filter=missing]");
    assert.equal(await page.locator("#rc-rows article").count(),1);
    await page.selectOption("select[data-row=a]","waiting");
    await page.locator("select[data-row=a]:enabled").waitFor();
    assert(await page.isDisabled("#rc-close"));
    await page.selectOption("select[data-row=a]","ok");
    await page.click("#rc-close");
    await page.getByText(/確認完了　経理/).waitFor();
    assert(await page.isDisabled("select[data-row=a]"));
    await page.fill("#rc-month","2026-12");
    await page.locator("#rc-error").waitFor();
    assert(await page.isHidden("#rc-result"));
    assert(await page.isDisabled("#rc-close"));
    assert.deepEqual(errs,[]);
    await page.close();
  }
  console.log("PC・スマホの手動実行、絞り込み、確認完了、月切替を検証");
}finally{await browser.close()}

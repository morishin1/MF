import assert from "node:assert/strict";
import {launch,BASE} from "../_browser.mjs";
import {fields} from "../../js/marketing-acquisition-model.js";
const browser=await launch();
const empty=Object.fromEntries(Object.keys(fields).map(k=>[k,0]));
const today=new Date('2026-12-11T00:00:00Z');
const day=i=>new Date(+today-86400000*i).toISOString().slice(0,10);
const data={ready:true,updated:new Date().toISOString(),
  days:Array.from({length:84},(_,i)=>({...empty,day:day(84-i),e_ok:i===75?4:0,d_ok:i===83?1:0,s_ok:i===82?2:0})),
  stock:[8,1,0].map(i=>({day:day(i),measured:day(i)+"T23:59:03+09:00",e:40,d:25,s:i===8?20:22})),
  ranking:[{code:"7",site:"e",source:"x",campaign:"test",content:"post_01",article:"article",visits:10,conversions:1}],
  traffic:[{day:day(2),site:"e",visits:10,conversions:1,article_visits:4}]};
try{
  for(const width of [1280,390]){
    const ctx=await browser.newContext({viewport:{width,height:900}});
    await ctx.route("**/js/api-client.js*",r=>r.fulfill({contentType:"application/javascript",body:`
      window.acq=${JSON.stringify(data)};
      window.API={isLoggedIn:()=>true,api:async (path,opts={})=>{
        if(path==="/api/marketing/acquisition")return window.acq;
        return {items:[],sources:[],employees:[],videoSites:[],readsReady:true,openCount:0};
      }};
    `}));
    await ctx.route("**/js/marketing-layout.js*",r=>r.fulfill({contentType:"application/javascript",body:"window.MarketingLayout={init:async()=>{document.body.classList.add('marketing-app','of-app');return {};},esc:s=>String(s??''),fmt:s=>s||'',fmtDay:s=>s||'',pill:s=>String(s)};"}));
    await ctx.route(/^https:\/\//,r=>r.abort());
    const page=await ctx.newPage(),errors=[];page.on("pageerror",e=>errors.push(e.message));
    page.setDefaultTimeout(6000);
    await page.goto(BASE+"/marketing/?step=analytics");
    const panel=page.locator("#marketing-acquisition");
    await panel.locator("article").first().waitFor();
    assert.equal(await panel.locator("article").count(),3);
    assert.match(await panel.innerText(),/純増 \+2人/);
    assert.match(await panel.innerText(),/10.0%/);
    assert.equal(await panel.evaluate(n=>n.scrollWidth<=n.clientWidth+1),true);
    await panel.getByText("直近30日",{exact:true}).click();
    assert.match(await panel.innerText(),/新規 4人/);
    await panel.getByText("月初から",{exact:true}).click();
    assert.match(await panel.innerText(),/12\/01〜12\/10/);
    await panel.locator("summary").first().click();
    await panel.getByLabel("公開ページ").fill("https://mugendojo.jp/column/first");
    await panel.getByLabel("施策ID").fill("course");
    await panel.getByLabel("投稿ID").fill("test_01");
    await panel.getByText("URLを作成してコピー").click();
    assert.match(await panel.getByLabel("計測URL",{exact:true}).inputValue(),/utm_content=test_01/);
    await page.evaluate(()=>window.acq={ready:false});
    await panel.getByText("再読込").click();
    await panel.getByText(/初回集計後/).waitFor();
    assert.equal(await panel.locator("article").count(),0);
    assert.deepEqual(errors,[]);
    await ctx.close();
  }
}finally{await browser.close();}
console.log("Acquisition UI: desktop and mobile, periods, totals, unavailable state and links passed");

import assert from "node:assert/strict";
import { launch, BASE } from "../_browser.mjs";
import { accessOf } from "../../lib/gw.js";
const browser = await launch();
try {
  for (const width of [1280,390]) {
    const page = await browser.newPage({viewport:{width,height:850}});
    const errors = [];
    page.on("pageerror",e=>errors.push(e.message));
    const today="2026-11-30";
    const members = ["priority","priority","priority","verify",null,null].map((queue,i) => ({
      employee_id:"00000000-0000-4000-8000-"+String(i+1).padStart(12,"0"),
      display_name:"確認用社員"+(i+1),queue,bucket:queue==="priority"?"action":queue,context:"台帳を確認",
      next_action:queue?"更新書面を照合":null,follow_up_on:null,completed_at:null,revision:queue?1:0,today,
    }));
    let unavailable=false, readOnly=false;
    const me={appRole:"owner",gw:{roles:["owner"],tenantId:"t",employee:{id:"u",status:"active"}},access:accessOf({roles:["owner"]})};
    await page.addInitScript(()=>localStorage.setItem("kp_session",JSON.stringify({access_token:"fixture",email:"ui@example.invalid"})));
    await page.route("**/api/**",route=>{
      const url=new URL(route.request().url());
      const reply=(data,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(data)});
      if(url.pathname==="/api/me")return reply(me);
      if(url.pathname==="/api/office/contract-reviews"){
        if(unavailable)return reply({hint:"取得できません"},503);
        if(route.request().method()==="POST"){
          const data=route.request().postDataJSON(), m=members.find(x=>x.employee_id===data.employeeId);
          assert.equal(data.revision,m.revision);m.revision++;
          if(data.action==="complete"){m.completed_at=today;m.bucket="done";}
          else Object.assign(m,{queue:data.queue,next_action:data.nextAction,completed_at:null,bucket:data.queue==="priority"?"action":"verify"});
          return reply({revision:m.revision});
        }
        return reply(url.searchParams.has("summary")?{count:members.filter(m=>m.bucket==="action").length}:{members,readOnly});
      }
      return reply({});
    });
    await page.goto(BASE+"/office/");
    const alert=page.locator("#office-review-link");
    await alert.getByText("3人",{exact:true}).waitFor();
    await alert.click();await page.locator(".review-row").first().waitFor();
    assert.equal(await page.locator(".review-row").count(),3);
    assert.equal(await page.locator("#kp-office-nav .kp-otab.on").innerText(),"契約・書類");
    const filters=page.locator("#review-filters");
    await filters.getByRole("button",{name:/原本照合/}).click();
    assert.equal(await page.locator(".review-row").count(),1);
    await filters.getByRole("button",{name:/要対応/}).click();
    await page.locator(".review-row").first().click();
    assert.match(await page.locator("#review-evidence a").first().getAttribute("href"),/employeeId=00000000-/);
    page.once("dialog",d=>d.accept());
    await page.locator("#review-complete").click();
    await filters.getByRole("button",{name:/要対応2人/}).waitFor();
    await page.locator("#review-add").click();
    await page.locator("#review-person").selectOption(members[4].employee_id);
    await page.locator("#review-next").fill("開始日を確認");
    await page.locator("#review-save").click();
    await filters.getByRole("button",{name:/要対応3人/}).waitFor();
    assert.equal(await page.locator(".review-row").count(),3);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    unavailable=true;await page.reload();await page.getByRole("button",{name:"再読み込み"}).waitFor();
    assert.equal(await filters.getByRole("button").count(),0);
    unavailable=false;await page.getByRole("button",{name:"再読み込み"}).click();
    await page.locator(".review-row").first().waitFor();
    readOnly=true;await page.reload();await page.getByText("閲覧用プレビュー").waitFor();
    assert.equal(await page.locator("#review-add").isVisible(),false);
    await page.locator(".review-row").first().click();
    assert.equal(await page.locator("#review-next").isDisabled(),true);
    assert.equal(await page.locator("#review-save").isVisible(),false);
    await page.locator("#review-close").click();await filters.getByRole("button",{name:/締結状況/}).click();
    await page.locator("#signing-search").fill("確認用 社員6");
    assert.equal(await page.locator(".review-row").count(),1);await page.locator(".review-row").click();
    await page.getByRole("button",{name:"LegalSignで本人に渡す"}).waitFor();await page.locator("#signing-close").click();
    assert.equal(await page.locator("#review-complete").isVisible(),false);
    assert.deepEqual(errors,[]);
    await page.close();
  }
  console.log("Office contract review desktop/mobile: alert, tabs, details, add, complete, retry PASS");
} finally { await browser.close(); }

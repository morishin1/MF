import assert from "node:assert/strict";
import { launch, BASE } from "../_browser.mjs";
import { accessOf } from "../../lib/gw.js";

const browser=await launch(), employee="00000000-0000-4000-8000-000000000001",other="00000000-0000-4000-8000-000000000002";
try {
  for (const width of [1280,390]) {
    let signed=null,readOnly=false,posts=0;
    async function openPage(role,id) {
      const page=await browser.newPage({viewport:{width,height:850}});
      await page.addInitScript(()=>localStorage.setItem("kp_session",JSON.stringify({access_token:"fixture",email:"ui@example.invalid"})));
      const me={appRole:role,gw:{roles:role==="owner"?["owner"]:[],tenantId:"t",employee:{id,status:"active",display_name:"確認用社員"}},access:accessOf({roles:role==="owner"?["owner"]:[]})};
      await page.route("**/api/**",route=>{
        const req=route.request(),url=new URL(req.url());
        const reply=data=>route.fulfill({contentType:"application/json",body:JSON.stringify(data)});
        if(url.pathname==="/api/me")return reply(me);
        if(url.pathname==="/api/sign/contract-handoffs")return reply({readOnly,pending:id===employee && signed?.status==="sent"?[{id:signed.id,title:signed.title,dueOn:signed.dueOn,provider:"legalsign",url:readOnly?null:signed.url}]:[]});
        if(url.pathname==="/api/office/contract-reviews"){
          if(req.method()==="POST"){
            posts++;const b=req.postDataJSON();assert.equal(b.employeeId,employee);
            if(b.action==="share"){assert.ok(!signed);signed={id:b.requestId,title:b.title,dueOn:b.dueOn,url:b.url,status:"sent"};}
            else {assert.equal(b.action,"confirm");assert.equal(b.previousId,signed.id);assert.ok(b.evidence);signed.status="signed";}
            return reply({ok:true});
          }
          const members=[{employee_id:employee,display_name:"確認用社員",bucket:signed?.status==="signed"?"done":"action",queue:"priority",revision:1,today:"2026-11-30",next_action:"更新手続き",
            signing:signed?{status:signed.status,previousId:signed.id,title:signed.title,dueOn:signed.dueOn}:{status:"unverified",previousId:null}}];
          return reply({members,readOnly});
        }
        return reply({});
      });
      return page;
    }
    const office=await openPage("owner","office"),own=await openPage("member",employee),another=await openPage("member",other);
    await office.goto(BASE+"/office/contract-review-notes.html");
    await office.getByRole("button",{name:/確認用社員.*締結未確認/}).click();
    await office.getByRole("button",{name:"LegalSignで本人に渡す"}).click();
    await office.locator("#signing-document").fill("更新契約2026");
    await office.locator("#signing-url").fill("https://sign.example.test/recipient");
    await office.locator("#signing-date").fill("2026-12-01");
    await office.locator("#signing-check").check();
    await office.locator("#signing-example summary").click();
    await office.locator("#signing-example-card").getByText("更新契約2026").waitFor();
    office.once("dialog",d=>d.accept());await office.locator("#signing-submit").click();
    await office.getByText("本人のダッシュボードに署名依頼を掲載しました。").waitFor();
    await office.getByRole("button",{name:/確認用社員.*本人署名待ち/}).waitFor();
    await own.goto(BASE+"/home.html");
    await own.locator("#home-contract-handoffs").getByText("更新契約2026").waitFor();
    assert.equal(await own.getByRole("link",{name:"LegalSignで確認・署名"}).getAttribute("href"),"https://sign.example.test/recipient");
    assert.ok(await own.locator("#home-contract-handoffs").evaluate(e=>e.getBoundingClientRect().top<document.querySelector(".home-calendar-card").getBoundingClientRect().top));
    await another.goto(BASE+"/home.html");await another.getByRole("heading",{name:"ダッシュボード",exact:true}).waitFor();
    assert.equal(await another.locator("#home-contract-handoffs").isVisible(),false);
    await office.getByRole("button",{name:/確認用社員.*本人署名待ち/}).click();
    await office.getByRole("button",{name:"締結確認を記録",exact:true}).first().click();
    await office.locator("#signing-proof").fill("締結完了通知を確認");await office.locator("#signing-check").check();
    office.once("dialog",d=>d.accept());await office.locator("#signing-submit").click();
    await office.getByRole("button",{name:/確認用社員.*締結確認済み/}).waitFor();
    await own.reload();await own.getByRole("heading",{name:"ダッシュボード",exact:true}).waitFor();assert.equal(await own.locator("#home-contract-handoffs").isVisible(),false);
    readOnly=true;await office.reload();await office.getByRole("button",{name:/確認用社員.*締結確認済み/}).click();
    await office.getByRole("button",{name:"次の契約を本人に渡す"}).click();
    assert.ok(await office.locator("#signing-submit").isDisabled());assert.equal(posts,2);
    assert.ok(await office.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await Promise.all([office.close(),own.close(),another.close()]);
  }
  console.log("LegalSign: Office share → intended member dashboard → evidence confirmation, read-only preview, desktop and mobile PASS");
} finally {await browser.close();}

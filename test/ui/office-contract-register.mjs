import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { launch, BASE } from "../_browser.mjs";
import { accessOf } from "../../lib/gw.js";
import { weekBody } from "../fixtures/nippo-week.mjs";

const browser=await launch();
try {
  for(const width of [1280,390]){
    const page=await browser.newPage({viewport:{width,height:850}}), errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    const id=webcrypto.randomUUID(), emp=webcrypto.randomUUID(), ext=webcrypto.randomUUID(), file=webcrypto.randomUUID();
    const today="2026-11-30", people=[{id:emp,name:"契約確認用",email:"person@example.invalid",status:"active"}];
    const rows=[{id,party_id:emp,employee_id:emp,party_name:"契約確認用",category:"renewal",title:"更新契約書",due_on:"2026-11-29",
      period_from:"2026-06-01",period_to:"2026-11-30",renewal:"yes",reference:"X-1",note:"テスト",needs_signature:true,
      state:"checking",priority:true,revision:1,files:[],fileCount:0},
      {id:ext,party_id:ext,party_name:"外部契約先",category:"contractor",title:"委託契約",state:"new",renewal:"na",due_on:null,revision:1,files:[],fileCount:0,
        hr_applicant_id:ext,hr_agreed_at:"2026-11-29T15:10:00Z"}];
    const me={appRole:"owner",gw:{roles:["owner"],tenantId:"t",employee:{id:emp,status:"active"}},access:accessOf({roles:["owner"]})};
    const vendorOrigin="https://client.vwsbiz.com";
    const sourceId=webcrypto.randomUUID(), packetId=webcrypto.randomUUID();
    const officeLink=vendorOrigin+"/contracts/test-office", signLink=vendorOrigin+"/sign/test-recipient";
    await page.context().route(vendorOrigin+"/**",route=>route.fulfill({status:200,contentType:"text/html",body:"<title>LegalSign fixture</title>"}));
    await page.addInitScript(()=>localStorage.setItem("kp_session",JSON.stringify({access_token:"fixture",email:"person@example.invalid"})));
    let uploadReceived=false;
    await page.route("**/api/**",async route=>{
      const url=new URL(route.request().url());const reply=(data,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(data)});
      if(url.pathname==="/api/me")return reply(me);
      if(url.pathname==="/api/hr")return reply({tabs:[{key:"onboarding",label:"入社予定"},{key:"offboarding",label:"退社予定"}],onboarding:[],offboarding:[],people:[]});
      if(url.pathname==="/api/nippo/admin"){
        if(url.searchParams.get("view")==="week")return reply(weekBody(today));
        return reply({date:today,members:[],nippos:[],replies:[],notSubmitted:[],weekStart:today});
      }
      if(url.pathname==="/api/sign/contract-register"){
        if(url.searchParams.get("legal")==="sign")return reply({url:signLink});
        return reply({today,preview:true,rows:[rows[0]]});
      }
      if(url.pathname==="/api/office/contract-register"){
        if(url.searchParams.has("onboardingForm"))return route.fulfill({status:200,contentType:"application/pdf",body:"%PDF-1.7 blank form"});
        if(url.searchParams.has("summary"))return reply({overdue:1,today:0,open:2});
        if(url.searchParams.get("legal")==="office")return reply({url:officeLink});
        if(route.request().method()==="GET")return reply({today,rows,people,preview:true,canFiles:true});
        const b=route.request().postDataJSON();
        if(b.action==="batch"){
          assert.equal(b.confirmed,true);
          if(b.items.some(i=>rows.find(r=>r.id===i.id)?.revision!==i.revision))return reply({hint:"別の担当者が更新しました。選び直してください。"},409);
          for(const item of b.items){
            const target=rows.find(r=>r.id===item.id);
            if(b.operation==="edit")Object.assign(target,b.fields);
            else target.archived_at=b.operation==="archive"?today:null;
            target.revision++;
          }
          return reply({changed:b.items.length,selected:b.items.length});
        }
        const row=rows.find(r=>r.id===b.id);
        assert.equal(row.revision,b.revision);
        if(b.action==="save"){Object.assign(row,b);row.revision++;}
        if(b.action==="prepareFile")return reply({fileId:file,uploadUrl:BASE+"/register-test-upload"});
        if(b.action==="attach"){assert.ok(uploadReceived);row.files.push({id:b.fileId,name:b.filename,kind:b.kind});row.fileCount++;row.revision++;}
        if(b.action==="onboardingCheck"){row.onboardingChecks={...row.onboardingChecks,[b.key]:b.checked};row.revision++;}
        if(b.action==="reserve"){
          row.preparing=true;row.myPreparation=true;row.sent_file_id=file;row.revision++;
          if(b.contractFileId){assert.equal(b.contractFileId,sourceId);row.sent_file_id=packetId;
            row.files.push({id:packetId,kind:"document",name:"労働契約書と誓約書.pdf",onboardingPacket:true});row.fileCount++;}
        }
        if(b.action==="sent"){row.preparing=false;row.state="sent";row.revision++;}
        if(b.action==="state"){row.state=b.state;row.revision++;}
        if(b.action==="archive" || b.action==="restore"){row.archived_at=b.action==="archive"?today:null;row.hasSigningLink=false;row.revision++;}
        if(b.action==="legalLink"){
          if(b.kind==="office")row.hasOfficeLink=!!b.url;
          else {assert.equal(b.confirmRecipient,true);row.hasSigningLink=!!b.url;}
          row.revision++;
        }
        return reply({id:row.id});
      }
      return reply({});
    });
    await page.route("**/register-test-upload",route=>{assert.equal(route.request().method(),"PUT");uploadReceived=true;return route.fulfill({status:200,body:"{}"});});
    await page.goto(BASE+"/office/");
    await page.locator("#office-review-link").getByText(/期限超過 1人/).waitFor();
    await page.locator("#office-review-link").click();await page.locator("#cr-result").getByText("1人・1件").waitFor();
    assert.equal(await page.locator("#cr-portal").getAttribute("href"),vendorOrigin+"/login");
    await page.locator("[data-view=all]").click();assert.equal(await page.locator("#cr-body tr").count(),2);
    const all=page.getByRole("checkbox",{name:"表示中の契約をすべて選択"}), first=page.getByRole("checkbox",{name:"契約確認用「更新契約書」を選択"});
    await first.check();assert.ok(await all.evaluate(e=>e.indeterminate));assert.equal(await page.locator("#cr-dialog").isVisible(),false);
    await all.check();await page.locator("#cr-picked").getByText("2件選択中").waitFor();
    await page.locator("[data-view=hr]").click();await page.locator("#cr-picked").getByText("1件選択中").waitFor();
    assert.equal(await page.locator("#cr-body tr").count(),1);await page.getByText("HR同意 2026/11/30",{exact:true}).waitFor();
    await page.locator("#cr-edit-picked").click();await page.locator("#cr-bulk-renew").selectOption("no");
    await page.locator("#cr-bulk-due-mode").selectOption("set");await page.locator("#cr-bulk-date").fill("2026-12-08");
    await page.locator("#cr-bulk-apply").click();await page.locator("#cr-feedback").getByText(/1件を更新しました/).waitFor();
    assert.deepEqual(rows.map(r=>[r.renewal,r.due_on]),[["yes","2026-11-29"],["no","2026-12-08"]]);
    await page.getByRole("button",{name:"外部契約先",exact:true}).click();
    assert.equal(await page.locator("#cr-origin a").getAttribute("href"),"/hr/applicants.html?workspace=office&id="+ext);await page.locator("#cr-close").click();
    await page.locator("[data-view=all]").click();await all.check();await page.locator("#cr-edit-picked").click();
    assert.ok(await page.locator("#cr-bulk-apply").isDisabled());await page.locator("#cr-bulk-state").selectOption("sent");
    assert.ok(await page.locator("#cr-bulk-apply").isDisabled());await page.locator("#cr-bulk-sent-check").check();
    assert.ok(await page.locator("#cr-bulk-apply").isEnabled());await page.locator("#cr-bulk-cancel").click();
    await page.locator("#cr-edit-picked").click();await page.locator("#cr-bulk-renew").selectOption("unknown");
    rows[0].revision++;await page.locator("#cr-bulk-apply").click();await page.locator("#cr-feedback").getByText(/選び直してください/).waitFor();
    assert.deepEqual(rows.map(r=>r.renewal),["yes","no"]);assert.equal(await first.isChecked(),false);await page.locator("#cr-clear-picked").click();
    await all.check();await page.locator("#cr-edit-picked").click();await page.locator("#cr-bulk-renew").selectOption("unknown");
    await page.locator("#cr-bulk-apply").click();await page.locator("#cr-feedback").getByText(/2件を更新しました/).waitFor();
    assert.deepEqual(rows.map(r=>r.renewal),["unknown","unknown"]);
    await all.check();await page.locator("#cr-archive-picked").click();await page.locator("#cr-bulk-apply").click();
    await page.locator("#cr-result").getByText("0人・0件").waitFor();assert.ok(await all.isDisabled());
    await page.locator("[data-view=archived]").click();await all.check();await page.locator("#cr-archive-picked").click();
    await page.locator("#cr-bulk-apply").click();await page.locator("#cr-result").getByText("0人・0件").waitFor();await page.locator("[data-view=all]").click();
    await all.check();await page.locator("#cr-search").fill("該当なし");assert.ok(await all.isDisabled());
    await page.locator("#cr-search").fill("");assert.equal(await all.isChecked(),false);assert.equal(await page.locator("#cr-bulk-tools").isVisible(),false);
    const otherState=page.getByLabel("外部契約先 のステータス");
    await otherState.selectOption("checking");await page.getByText("外部契約先 の状況を「確認中」に変更しました。").waitFor();
    assert.equal(await otherState.inputValue(),"checking");
    await page.getByRole("button",{name:"外部契約先 を一覧から削除"}).click();
    await page.locator("#cr-quick-cancel").click();assert.ok(!rows[1].archived_at);
    await page.getByRole("button",{name:"外部契約先 を一覧から削除"}).click();await page.locator("#cr-quick-ok").click();
    await page.locator("#cr-result").getByText("1人・1件").waitFor();
    assert.equal(await page.locator("[data-view=archived] strong").innerText(),"1人");
    await page.locator("[data-view=archived]").click();
    await page.getByRole("button",{name:"外部契約先 を一覧に戻す"}).click();await page.locator("#cr-quick-ok").click();
    await page.getByText("外部契約先 の行を一覧に戻しました。").waitFor();await page.locator("[data-view=all]").click();
    assert.equal(await otherState.inputValue(),"checking");
    await page.locator("#cr-search").fill("契約 確認用");assert.equal(await page.locator("#cr-body tr").count(),1);
    assert.equal(await page.locator("#cr-body td").nth(8).innerText(),"2026/10/31");
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.getByRole("button",{name:"PDFを登録",exact:true}).click();
    await page.locator("#cr-audience").getByText(/契約確認用/).waitFor();
    const chooserPromise=page.waitForEvent("filechooser");await page.getByRole("button",{name:"PDFをアップロード"}).click();
    const chooser=await chooserPromise;await chooser.setFiles({name:"試験書類.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.7 fixture")});
    await page.locator("#cr-confirm-yes").click();await page.locator("#cr-files").getByRole("button",{name:"試験書類.pdf"}).waitFor();
    await page.getByRole("button",{name:"署名依頼を準備"}).click();await page.getByRole("button",{name:"送付用PDFを保存"}).waitFor();
    await page.getByRole("button",{name:"送付済みを試す"}).click();await page.locator("#cr-confirm-yes").click();
    await page.locator("#cr-sign-work").getByText(/送付済みです/).waitFor();
    await page.locator("#cr-legal-links summary").click();
    const managerField=page.locator(".cr-link-edit").filter({hasText:"担当者用の書類URL"});
    await managerField.locator("input").fill(officeLink);await managerField.getByRole("button",{name:"URLを保存"}).click();
    await managerField.getByText(/登録済み/).waitFor();
    const signerField=page.locator(".cr-link-edit").filter({hasText:"本人専用の署名URL"});
    await signerField.locator("input").fill(signLink);await signerField.getByRole("button",{name:"URLを保存"}).click();
    await page.locator("#cr-confirm-yes").click();await signerField.getByText(/登録済み/).waitFor();await page.locator("#cr-close").click();
    await page.locator("[data-view=sent]").click();assert.equal(await page.locator("#cr-body tr").count(),1);
    let newTab=page.waitForEvent("popup");await page.getByRole("button",{name:"LegalSignの書類",exact:true}).click();
    let destination=await newTab;await destination.waitForURL(officeLink);await destination.close();
    await page.goto(BASE+"/contracts.html");await page.locator("#cr-member-contracts").getByRole("button",{name:/試験書類/}).waitFor();
    newTab=page.waitForEvent("popup");await page.getByRole("button",{name:"LegalSignで署名する",exact:true}).click();
    destination=await newTab;await destination.waitForURL(signLink);await destination.close();
    assert.equal(await page.locator("#cr-member-contracts").getByText(/外部契約先/).count(),0);
    Object.assign(rows[1],{category:"onboarding",state:"checking",needs_signature:true,
      recipient_email:"new-hire@example.invalid",fileCount:1,files:[{id:sourceId,kind:"document",name:"確定した労働契約書.pdf"}]});
    await page.goto(BASE+"/admin-nippo.html");
    const entry=page.getByRole("region",{name:"入退社チェックリスト"});
    const docsMenu=page.locator('#kp-office-nav a[data-cat="office-docs"]');
    await docsMenu.waitFor();assert.equal(await docsMenu.textContent(),"契約・書類");assert.equal(await entry.count(),0);
    await docsMenu.click();await page.waitForURL(BASE+"/office/contract-reviews.html");
    await entry.getByRole("link",{name:"退社チェックリスト"}).click();
    await page.locator("#hr-tabs .on").getByText(/退社予定/).waitFor();
    await page.getByRole("button",{name:"入退社を登録する"}).click();assert.equal(await page.locator("#n-kind").inputValue(),"offboarding");
    await page.goto(BASE+"/admin-nippo.html");
    await docsMenu.waitFor();
    await page.goto(BASE+"/admin-nippo.html#join-leave-checklist");
    await page.waitForURL(BASE+"/office/contract-reviews.html#join-leave-checklist");
    await entry.getByRole("link",{name:"入社チェックリスト"}).click();
    await page.getByRole("heading",{name:"入社手続きチェックリスト"}).waitFor();
    assert.equal(await page.locator("#sheet .kp-subnav:visible").count(),0);
    await page.getByRole("link",{name:/契約・書類に戻る/}).click();await entry.waitFor();
    await page.getByRole("link",{name:"内定者の書類",exact:true}).click();
    await page.waitForURL(BASE+"/office/hiring-documents.html");
    assert.equal(await entry.getByRole("link",{name:"退社チェックリスト"}).getAttribute("href"),"/admin-hr.html?tab=offboarding#hr-list-card");
    await entry.getByRole("link",{name:"入社チェックリスト"}).click();
    await page.getByRole("heading",{name:"入社手続きチェックリスト"}).waitFor();
    await page.goto(BASE+"/office/contract-reviews.html?view=onboarding");
    await page.locator("[data-view=onboarding][aria-pressed=true]").waitFor();
    assert.equal(await page.locator("#cr-body tr").count(),1);
    await page.goto(BASE+"/office/contract-reviews.html?view=onboarding&employeeId="+emp+"&applicantId="+ext);
    await page.locator("#cr-title").getByText("外部契約先").waitFor();
    const panel=page.locator("#cr-onboarding");
    const saving=page.waitForEvent("download");await panel.getByRole("button",{name:"身元保証書をダウンロード"}).click();
    assert.equal((await saving).suggestedFilename(),"身元保証書.pdf");
    for(const name of ["オリエンテーションで社内ルールと設備を説明した","3点を説明し、記入を依頼した","身元保証書 回収済み","マイナンバー提供確認同意書 回収済み","給与振込口座情報登録用紙 回収済み"]){
      const checkbox=panel.getByRole("checkbox",{name,exact:true});
      await checkbox.click();await page.waitForFunction(()=>document.querySelector("#cr-dialog").getAttribute("aria-busy")!=="true");
      assert.ok(await checkbox.isChecked());
    }
    assert.match(await page.locator("#cr-onboarding-summary").innerText(),/2\/4/);
    await panel.getByRole("button",{name:"契約書と誓約書の送付用PDFを準備"}).click();
    await page.locator("#cr-confirm-yes").click();await page.locator("#cr-sign-work").getByRole("button",{name:"送付用PDFを保存"}).waitFor();
    assert.match(await page.locator("#cr-sign-work").innerText(),/労働契約書と誓約書.pdf/);
    assert.equal(rows[1].state,"checking");assert.equal(await page.locator("#cr-sign-work a").getAttribute("href"),vendorOrigin+"/login");
    assert.deepEqual(errors,[]);await page.close();
  }
  console.log("Contract register desktop/mobile: inline status, deletion/cancel/restore, file delivery, real navigation to mocked Office and recipient URLs PASS");
}finally{await browser.close();}

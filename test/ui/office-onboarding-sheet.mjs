import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {accessOf} from "../../lib/gw.js";
import {launch,BASE} from "../_browser.mjs";
import {shotPath} from "../_shot.mjs";

const browser = await launch();
try {
  for (const width of [1280,390]) {
    const page = await browser.newPage({viewport:{width,height:1000},acceptDownloads:true});
    const errors = [], actions = [];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("dialog",d=>d.accept());
    const a=randomUUID(), b=randomUUID(), p=randomUUID(), emp=randomUUID(), applicant=randomUUID(), uploadedId=randomUUID(), packetId=randomUUID();
    const record = (id,name) => ({id,party_name:name,category:"onboarding",state:"checking",needs_signature:false,title:"入社書類",revision:1,files:[],onboardingChecks:{}});
    const rows=[{...record(a,"入社テスト甲"),hr_applicant_id:applicant},record(b,"入社テスト乙")];
    const hr={id:p,name:"入社テスト丙",employeeId:emp,targetOn:"2026-12-05",employmentType:"正社員"};
    const me={appRole:"owner",gw:{roles:["owner"],tenantId:"test",employee:{id:emp,status:"active"}},access:accessOf({roles:["owner"]})};
    const keys=["nda","privacy","orientation","requested","guarantor","number","bank","contractConfirmed","intakeConfirmed","laborConfirmed","preparationConfirmed"];
    const openGroups=()=>page.locator("details.sheet-task").evaluateAll(ds=>ds.forEach(d=>d.open=true));
    let uploaded=false, allowFiles=true, allowRoster=true;
    const visibility=[{subject_kind:"case",subject_id:a,mode:"included",reason:"",revision:1},{subject_kind:"case",subject_id:b,mode:"included",reason:"",revision:1},{subject_kind:"procedure",subject_id:p,mode:"included",reason:"",revision:1}];
    await page.addInitScript(()=>localStorage.setItem("kp_session",JSON.stringify({access_token:"test",email:"office@example.invalid"})));
    await page.context().route("https://client.vwsbiz.com/**",r=>r.fulfill({contentType:"text/html",body:"<title>署名管理のテスト</title>"}));
    await page.route("**/sheet-test-upload",r=>{uploaded=true;return r.fulfill({status:200,body:"{}"});});
    await page.route("**/api/**",async route=>{
      const u=new URL(route.request().url()), method=route.request().method();
      const json=(v,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(v)});
      if(u.pathname==="/api/me")return json(me);
      if(u.pathname==="/api/hr"){
        if(method==="GET")return allowRoster?json({onboarding:[hr]}):json({error:"mfa_required"},403);
        const q=route.request().postDataJSON();assert.equal(q.action,"startOnboardingSheet");assert.equal(q.id,p);
        rows.push({...record(p,hr.name),employee_id:emp});return json({id:p,created:true});
      }
      if(u.pathname!=="/api/office/contract-register")return json({});
      if(u.searchParams.has("onboardingForm"))return route.fulfill({contentType:"application/pdf",body:"%PDF-1.7 blank sample"});
      if(method==="GET")return json({rows,people:[],canFiles:allowFiles,visibilityReady:true,rosterMeta:{visibility,byApplicant:{},byEmployee:{},byProcedure:{}}});
      const q=route.request().postDataJSON();
      if(q.action==="onboardingVisibility"){const old=visibility.find(x=>x.subject_kind===q.subjectKind&&x.subject_id===q.subjectId);assert.equal(q.revision,old?.revision||0);const value={subject_kind:q.subjectKind,subject_id:q.subjectId,mode:q.mode,reason:q.reason,revision:q.revision+1};if(old)Object.assign(old,value);else visibility.push(value);return json({revision:value.revision});}
      const row=rows.find(r=>r.id===q.id);
      assert.ok(row);if(q.revision!==row.revision)return json({hint:"別の担当者が更新しました。"},409);
      actions.push(q.action);
      if(q.action==="onboardingSheet")Object.assign(row.onboardingChecks,q.fields);
      if(q.action==="prepareFile")return json({fileId:uploadedId,uploadUrl:BASE+"/sheet-test-upload"});
      if(q.action==="attach"){assert.ok(uploaded);assert.equal(q.fileId,uploadedId);row.files.push({id:uploadedId,name:q.filename,kind:"document"});}
      if(q.action==="reserve"){assert.equal(q.contractFileId,uploadedId);assert.equal(q.confirmOnboardingSignature,true);assert.equal(q.recipient_email,"new-hire@example.invalid");
        Object.assign(row,{myPreparation:true,preparing:true,sent_file_id:packetId,recipient_email:q.recipient_email,needs_signature:true});
        row.files.push({id:packetId,name:"契約書・誓約書.pdf",kind:"document",onboardingPacket:true});}
      if(q.action==="sent"){assert.equal(q.confirmed,true);Object.assign(row,{myPreparation:false,preparing:false,state:"sent"});}
      row.revision++;return json({id:row.id});
    });
    await page.goto(BASE+"/office/onboarding-checklist.html");
    const person=page.getByLabel("入社者",{exact:true}),progress=page.locator("#progress");
    await person.locator("option").filter({hasText:"入社テスト丙"}).waitFor({state:"attached"});
    assert.equal(await page.locator(".sheet-task").count(),4);assert.equal(await page.locator("[data-pdf]").count(),5);
    assert.ok(await page.locator("[data-field=privacy]").isDisabled());
    assert.equal(await page.locator("#kpi-all").innerText(),"3");assert.equal(actions.length,0);
    await page.getByRole("button",{name:"入社テスト乙 削除",exact:true}).click();
    await page.locator("#visibility-reason").selectOption("辞退");await page.locator("#visibility-confirm").click();
    await page.waitForFunction(()=>document.getElementById("kpi-all").textContent==="2");
    await page.locator("[data-filter=excluded]").click();await page.getByRole("button",{name:"入社テスト乙 復元",exact:true}).click();
    await page.locator("#visibility-confirm").click();await page.waitForFunction(()=>document.getElementById("review-count").textContent==="1");
    await page.locator("[data-filter=review]").click();await page.getByRole("button",{name:"入社テスト乙 入社予定に追加",exact:true}).click();await page.locator("#visibility-confirm").click();
    await page.waitForFunction(()=>document.getElementById("kpi-all").textContent==="3");
    assert.equal(rows.length,2);
    await page.locator("[data-filter=current]").click();
    await person.selectOption(a);
    assert.equal(await page.locator("details.sheet-task[open]").count(),0);await openGroups();
    await page.getByLabel("入社日",{exact:true}).fill("2026-12-04");await page.getByLabel("Office担当").fill("担当テスト");
    for(const key of keys)await page.locator('[data-field="'+key+'"]').check();
    assert.equal(await progress.innerText(),"完了 4 / 4");assert.ok(await page.locator("#collected").isChecked());
    await page.getByRole("button",{name:"チェック状況を保存"}).click();
    await page.locator("#save-status").getByText(/保存しました/).waitFor();assert.equal(rows[0].onboardingChecks.staff,"担当テスト");assert.equal(rows[0].onboardingChecks.startDate,"2026-12-04");
    await page.reload();await progress.getByText("完了 4 / 4").waitFor();assert.equal(await person.inputValue(),a);
    await person.selectOption(b);assert.equal(await progress.innerText(),"完了 0 / 4");assert.equal(await page.locator("#staff").inputValue(),"");
    await openGroups();await page.locator("[data-field=privacy]").check();await person.selectOption(a);await progress.getByText("完了 4 / 4").waitFor();
    assert.equal(rows[1].onboardingChecks.privacy,true);assert.equal(rows.length,2);
    await openGroups();
    for(const [key,name] of Object.entries({nda:"入社時秘密保持誓約書",privacy:"個人情報取扱い同意書（社員用）",guarantor:"身元保証書",number:"マイナンバー提供確認同意書",bank:"給与振込口座情報登録用紙"})){
      const downloaded=page.waitForEvent("download");await page.locator('[data-pdf="'+key+'"]').click();assert.equal((await downloaded).suggestedFilename(),name+".pdf");
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    await page.screenshot({path:shotPath("onboarding-sheet-"+width+".png"),fullPage:true});
    await page.locator('[data-group="contract"]').evaluate(d=>d.open=true);await page.locator("#packet summary").click();await page.locator("#contract").setInputFiles({name:"本人用契約書.pdf",mimeType:"application/pdf",buffer:Buffer.from("%PDF-1.7 example")});
    await page.getByLabel("署名依頼の宛先").fill("new-hire@example.invalid");await page.getByRole("button",{name:"送付用PDFを準備",exact:true}).click();
    await page.getByRole("button",{name:"送付用PDFをダウンロード"}).waitFor();assert.deepEqual(actions.slice(-3),["prepareFile","attach","reserve"]);assert.equal(rows[0].state,"checking");
    const popupPromise=page.waitForEvent("popup");await page.getByRole("link",{name:/リーガルサインを開く/}).click();
    const popup=await popupPromise;await popup.waitForURL("https://client.vwsbiz.com/login");await popup.close();
    await page.getByRole("button",{name:"送付済みを記録"}).click();await page.locator("#packet-info").getByText(/送付済み/).waitFor();
    await person.selectOption(p);await openGroups();assert.equal(await page.locator("#startDate").inputValue(),hr.targetOn);assert.equal(rows.length,2);
    await page.locator("[data-field=orientation]").check();await page.getByRole("button",{name:"チェック状況を保存"}).click();
    await page.locator("#save-status").getByText(/保存しました/).waitFor();assert.equal(rows[2].onboardingChecks.orientation,true);
    rows[2].revision++;await openGroups();await page.locator("[data-field=privacy]").check();await page.getByRole("button",{name:"チェック状況を保存"}).click();
    await page.locator("#sheet-notice").getByText(/別の担当者/).waitFor();assert.ok(!rows[2].onboardingChecks.privacy);
    await page.locator("#retry").click();await person.waitFor();await page.waitForFunction(()=>!document.getElementById("person").disabled);
    assert.equal(await page.locator("[data-field=privacy]").isChecked(),false);
    allowFiles=false;allowRoster=false;
    await page.goto(BASE+"/office/onboarding-checklist.html?applicantId="+applicant);
    await progress.getByText("完了 4 / 4").waitFor();assert.equal(await person.inputValue(),a);await page.locator('[data-group="contract"]').evaluate(d=>d.open=true);await page.locator("#packet summary").click();
    assert.ok(await page.locator("#packet-editor").isHidden());await page.locator("#packet-info").getByText(/閲覧権限/).waitFor();
    assert.deepEqual(errors,[]);await page.close();
  }
  console.log("Single-page onboarding: desktop and mobile, identity, save/reload/conflict, five downloads, gated PDF preparation and LegalSign handoff PASS");
}finally{await browser.close();}

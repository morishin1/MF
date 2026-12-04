// Operate both real pages with isolated records. All API traffic is intercepted.
import assert from "node:assert/strict";
import {launch,BASE} from "../_browser.mjs";
const browser=await launch();
try{
  for(const path of ["calendar.html","home.html"]){
    const page=await browser.newPage({viewport:{width:path==="home.html"?390:1366,height:860}});
    const errors=[], mutations=[];
    page.on("pageerror",e=>errors.push(e.message));
    const me=crypto.randomUUID(),a=crypto.randomUUID(),b=crypto.randomUUID();
    const people=[{id:a,display_name:"担当者A"},{id:b,display_name:"担当者B"}];
    const records=[
      [me,"自分の返信",true],[me,"自分の確認",true],
      [a,"見積を作成",true],[a,"共有資料を確認",true],[b,"受付状況を確認",false],
    ].map(([owner,title,canEdit])=>({id:crypto.randomUUID(),title,canEdit,assignee_id:owner,status:"todo",priority:"normal",updated_at:new Date(1).toISOString(),
      assignee:people.find(p=>p.id===owner)||{id:me,display_name:"本人"}}));
    let revision=1,failOnce=true;
    await page.addInitScript(()=>localStorage.setItem("kp_session",JSON.stringify({access_token:"fixture",email:"review@example.test"})));
    await page.route("**/api/**",route=>{
      const req=route.request(),url=new URL(req.url()),method=req.method(),q=url.searchParams;
      const reply=(body,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(body)});
      if(url.pathname==="/api/me")return reply({appRole:"member",shows:{},gw:{employee:{id:me,display_name:"本人",status:"active"},tenantId:"t",roles:[]}});
      if(url.pathname==="/api/tasks/handoffs"){
        const rows={people,owned:records.filter(t=>t.assignee_id===me&&t.status!=="done"),requests:[]};
        return reply({rows:rows[q.get("view")],more:false});
      }
      if(url.pathname==="/api/tasks"){
        if(method==="GET"&&q.get("scope")==="members")return reply({tasks:records.filter(t=>t.assignee_id!==me && t.status!=="done" && (!q.get("assigneeId")||t.assignee_id===q.get("assigneeId"))),more:false});
        if(method==="GET")return reply({tasks:records.filter(t=>t.assignee_id===me),requested:[],extras:{}});
        const body=method==="DELETE"?Object.fromEntries(q):req.postDataJSON();
        const t=records.find(t=>t.id===body.id);
        mutations.push({method,id:t?.id});
        assert.ok(t?.canEdit);
        assert.equal(body.expectedUpdatedAt,t.updated_at);
        if(method==="DELETE"){
          if(t.title==="共有資料を確認" && failOnce){failOnce=false;return reply({error:"task_changed",hint:"一覧を再確認してください。"},409);}
          records.splice(records.indexOf(t),1);return reply({ok:true});
        }
        assert.equal(body.action,"editFromList");
        Object.assign(t,{title:body.title??t.title,due_on:body.dueOn??t.due_on,status:body.status??t.status,updated_at:new Date(++revision).toISOString()});
        return reply({task:t});
      }
      if(url.pathname.startsWith("/api/schedule"))return reply({events:[],people:[],plannedTasks:[],external:{events:[]}});
      return reply({});
    });
    await page.goto(BASE+"/"+path);
    await page.locator(path==="home.html"?"#advanced-tasks > summary":"#calendar-advanced > summary").click();
    const root=page.locator(path==="home.html"?"#home-task-details":"#calendar-tasks");
    const dlg=root.locator(".task-list-editor"),bar=root.locator(".task-list-tools");
    const open=async title=>{
      const name=root.getByRole("button",{name:title,exact:true});
      await name.hover();await name.focus();await name.press("Enter");
      await dlg.waitFor({state:"visible"});
    };
    await open("自分の返信");
    await dlg.getByLabel("タスク名").fill("自分の返信案");await dlg.getByText("保存",{exact:true}).click();
    await root.getByRole("button",{name:"自分の返信案",exact:true}).waitFor();
    await root.getByRole("button",{name:"メンバーのタスク"}).click();
    const filter=root.getByLabel("担当者",{exact:true}),members=root.locator("[data-member-tasks]");
    await members.getByText("受付状況を確認").waitFor();
    await filter.selectOption(b);
    await members.getByText("見積を作成").waitFor({state:"detached"});
    assert.equal(await members.getByRole("checkbox").count(),0);
    await filter.selectOption(a);
    await open("見積を作成");
    await dlg.getByLabel("タスク名").fill("見積を送付");
    await dlg.getByLabel("期限").fill("2026-12-18");await dlg.getByText("保存",{exact:true}).click();
    await members.getByText("期限 2026-12-18",{exact:false}).waitFor();
    const checks=members.getByRole("checkbox");await checks.nth(0).check();await checks.nth(1).check();
    assert.equal(mutations.length,2);
    assert.equal(await dlg.isVisible(),false);
    await bar.getByRole("combobox").selectOption("doing");
    await bar.getByText("まとめて更新").click();await root.getByText("2件を更新しました。",{exact:true}).waitFor();
    assert.equal(records.filter(t=>t.status==="doing").length,2);
    await checks.nth(0).check();await filter.selectOption(b);await members.getByText("受付状況を確認").waitFor();
    assert.equal(await bar.isVisible(),false);
    await filter.selectOption(a);await checks.nth(0).check();await checks.nth(1).check();
    page.once("dialog",d=>d.dismiss());await bar.getByText("まとめて削除").click();
    assert.equal(mutations.length,4);
    page.once("dialog",d=>{assert.match(d.message(),/2件/);return d.accept();});await bar.getByText("まとめて削除").click();
    await root.getByText(/1件を削除しました。失敗 1件/).waitFor();
    assert.equal(await checks.count(),1);
    assert.ok(await checks.first().isChecked());
    page.once("dialog",d=>d.accept());await bar.getByText("まとめて削除").click();
    await members.getByText("閲覧できる未完了タスクはありません。").waitFor();
    assert.equal(records.filter(t=>t.assignee_id!==me).length,1);
    await root.getByRole("button",{name:"自分のタスク"}).click();
    const own=root.locator("[data-own-tasks]");
    const mine=own.getByRole("checkbox",{name:/自分の返信案|自分の確認/});
    await mine.nth(0).check();await mine.nth(1).check();
    page.once("dialog",d=>d.accept());await root.getByRole("button",{name:"まとめて削除",exact:true}).click();
    await mine.first().waitFor({state:"detached"});
    assert.equal(records.length,1);
    assert.deepEqual(errors,[]);
    await page.close();console.log("PASS "+path+" member selection, row editor, multi-update, delete cancellation, partial failure, own bulk deletion");
  }
}finally{await browser.close();}

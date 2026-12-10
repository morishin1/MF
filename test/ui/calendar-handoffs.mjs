// Exercise the real calendar UI with isolated synthetic data. Never send a request to an external host.
import assert from "node:assert/strict";
import { launch, BASE, jstToday } from "../_browser.mjs";
const browser=await launch();
try {
  const page=await browser.newPage({viewport:{width:1440,height:1500},timezoneId:"Asia/Tokyo"});
  const errors=[],writes=[];
  page.on("pageerror",e=>errors.push(e.message));
  const today=jstToday(), id=crypto.randomUUID(), me=crypto.randomUUID(), peer=crypto.randomUUID();
  let seq=1,requests=[];
  const task={id,title:"図面を確認",category:"work",priority:"high",due_on:"2099-04-10",assignee_id:me,status:"todo",
    planned_starts_at:null,planned_ends_at:null,box_duration:5400000,box_visibility:"busy",updated_at:new Date(seq).toISOString()};
  const event={id:crypto.randomUUID(),title:"本人の予定",category:"work",employee_id:me,source:"self",visibility:"shared",work_status:"todo",
    starts_at:today+"T09:00:00+09:00",ends_at:today+"T09:30:00+09:00",updated_at:new Date(500).toISOString()};
  const eventWrites=[];
  let memberReads=0;
  const quickTasks=new Map(), additions=[];
  let loseResponse=true;
  const roster=[{id:peer,display_name:"検証用の同僚",department:"開発"}];
  await page.addInitScript(()=>{localStorage.setItem("kp_session",JSON.stringify({access_token:"fixture",email:"fixture@example.test"}));});
  await page.route("**/api/**",async route=>{
    const req=route.request(),url=new URL(req.url()),path=url.pathname,method=req.method();
    const reply=(obj,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(obj)});
    if(path==="/api/me")return reply({appRole:"member",shows:{},gw:{employee:{id:me,display_name:"本人",status:"active"},roles:[],tenantId:"tenant"}});
    if(path==="/api/tasks/handoffs"){
      if(method==="GET")return reply({rows:({owned:[task,...quickTasks.values()].filter(row=>row.status!=="done"),people:roster,requests})[url.searchParams.get("view")],more:false});
      const b=req.postDataJSON();writes.push(b);
      requests=[{id:b.id,task_id:id,title:task.title,kind:"handoff",sender_id:me,recipient_id:peer,state:"pending",revision:1,note:b.note}];
      return reply({id:b.id});
    }
    if(path==="/api/schedule"&&method==="PATCH"){
      const b=req.postDataJSON();eventWrites.push(b);assert.equal(b.expectedUpdatedAt,event.updated_at);
      if(b.startsAt.includes("T13:00"))return reply({error:"event_changed",hint:"別の編集があります。"},409);
      Object.assign(event,{starts_at:b.startsAt,ends_at:b.endsAt,updated_at:new Date(500+eventWrites.length).toISOString()});
      return reply({event});
    }
    if(path==="/api/schedule")return reply({events:[event],plannedTasks:task.planned_starts_at?[task]:[],plannedTasksState:"available",external:{events:[]}});
    if(path==="/api/tasks"&&url.searchParams.get("scope")==="members"){
      memberReads++;
      const next=Number(url.searchParams.get("offset"));
      if(memberReads===1)return reply({error:"unavailable"},503);
      return reply({tasks:[{id:"peer-"+next,title:next?"提案書の確認":"契約書の確認",status:"doing",assignee:{id:peer,display_name:"検証用の同僚"}}],more:next===0});
    }
    if(path==="/api/tasks"&&method==="POST"){
      const b=req.postDataJSON();
      additions.push(b);
      assert.equal(b.action,"addToList");
      if(!quickTasks.has(b.id))quickTasks.set(b.id,{id:b.id,title:b.title,status:"todo",box_duration:b.estimateMinutes?b.estimateMinutes*60000:null,updated_at:new Date(++seq).toISOString()});
      if(loseResponse){loseResponse=false;return route.abort();}
      return reply({task:quickTasks.get(b.id)});
    }
    if(path==="/api/tasks"&&method==="PATCH"&&req.postDataJSON().action==="editFromList"){
      const b=req.postDataJSON(),quick=quickTasks.get(b.id);
      assert.equal(b.expectedUpdatedAt,quick.updated_at);
      quick.status=b.status;
      quick.result=b.result;
      return reply({task:quick});
    }
    if(path==="/api/tasks"&&method==="PATCH"){
      const b=req.postDataJSON();writes.push(b);
      assert.equal(b.expectedUpdatedAt,task.updated_at);task.updated_at=new Date(++seq).toISOString();
      Object.assign(task,{planned_starts_at:b.calendarPlan?.startsAt||null,planned_ends_at:b.calendarPlan?.endsAt||null,calendar_visibility:b.calendarPlan?.visibility||null});
      return reply({task});
    }
    if(path==="/api/tasks")return reply({tasks:[]});
    return reply({});
  });
  await page.goto(BASE+"/calendar.html?date="+today);
  const openTools=async()=>{await page.locator("#calendar-advanced > summary").click();await page.locator("#calendar-formal > summary").click();};
  await openTools();
  const box=page.locator('[data-box-task="'+id+'"]');
  await box.waitFor();assert.match(await box.textContent(),/図面を確認/);
  const calendar=await page.locator("#cal-grid").boundingBox(),tasks=await page.locator("#calendar-tasks").boundingBox();
  assert.ok(tasks.y>=calendar.y+calendar.height-1 && Math.abs(tasks.x-calendar.x)<45);
  assert.equal(memberReads,0);
  await page.getByRole("button",{name:"メンバーのタスク",exact:true}).click();
  await page.locator("#calendar-tasks").getByRole("button",{name:"再読み込み",exact:true}).click();
  const members=page.locator("[data-member-tasks]");
  await members.getByText("契約書の確認").waitFor();
  assert.equal(await box.isVisible(),false);
  assert.equal(await members.getByRole("checkbox").count(),0);
  await members.getByRole("button",{name:"続きを表示"}).click();
  await members.getByText("提案書の確認").waitFor();
  assert.equal(await members.getByRole("heading",{name:"検証用の同僚"}).count(),1);
  await page.getByRole("button",{name:"自分のタスク",exact:true}).click();
  assert.equal(await members.isVisible(),false);
  const slot=page.locator('[data-drop-day="'+today+'"][data-drop-hour="11"]');
  await box.dragTo(slot);
  await page.waitForFunction(()=>document.querySelector("#handoff-status").textContent.includes("日時を保存"));
  assert.equal(Date.parse(task.planned_ends_at)-Date.parse(task.planned_starts_at),5400000);
  assert.equal(task.calendar_visibility,"busy");
  assert.match(await page.locator("#scheduled-task-rows").textContent(),/図面を確認/);
  await page.getByRole("button",{name:"元に戻す"}).click();await box.waitFor();
  assert.equal(task.planned_starts_at,null);
  await page.locator("#work-people summary").click();
  const member=page.locator('[data-person="'+peer+'"]');
  await box.dragTo(member);await page.locator("#assign-dialog[open]").waitFor();
  assert.equal(await page.locator("#assign-person").inputValue(),peer);
  assert.equal(await page.locator("#assign-unscheduled").isChecked(),true);
  await page.locator("#assign-note").fill("確認をお願いします");await page.locator("#assign-consent").check();
  await page.locator("#assign-submit").click();
  await page.getByText("回答待ち",{exact:false}).first().waitFor();assert.equal(task.assignee_id,me);
  assert.equal(writes.at(-1).task,id);assert.equal(writes.at(-1).action,"request");
  await page.reload();await openTools();await box.waitFor();assert.equal(await box.count(),1);
  const card=page.locator('.cal-grid-event[data-cal-event-id="'+event.id+'"]');
  const time=h=>page.locator('[data-drop-day="'+today+'"][data-drop-hour="'+h+'"]');
  await card.dragTo(time(15));await page.waitForFunction(()=>document.querySelector("#handoff-status").textContent.includes("日時を保存"));
  assert.equal(Date.parse(event.ends_at)-Date.parse(event.starts_at),1800000);
  assert.equal(eventWrites[0].id,event.id);
  await card.dragTo(time(13));await page.waitForFunction(()=>document.querySelector("#handoff-status").textContent.includes("別の編集"));
  assert.equal(event.starts_at,today+"T15:00:00+09:00");
  await page.setViewportSize({width:390,height:844});
  await box.getByRole("button",{name:"日時を設定"}).focus();await page.keyboard.press("Enter");
  await page.locator("#assign-dialog[open]").waitFor();
  await page.keyboard.press("Escape");
  const title=page.locator("#quick-task-title"), add=page.locator("#quick-task-add");
  const estimate=page.getByRole("combobox",{name:"所要時間の目安"});
  await title.fill("メールに返信");await title.press("Enter");
  await page.waitForFunction(()=>document.querySelector("#quick-task-status").textContent.length>0);
  assert.equal(await title.inputValue(),"メールに返信");
  await add.click();
  const plain=page.getByRole("checkbox",{name:"メールに返信を選択",exact:true});
  await plain.waitFor();
  assert.equal(additions[0].id,additions[1].id);
  assert.equal(await plain.count(),1);
  assert.deepEqual(Object.keys(additions[0]).sort(),["action","id","title"]);
  await title.fill("見積書を確認");await estimate.selectOption("10");await add.click();
  const ten=page.locator("[data-box-task]").filter({hasText:"見積書を確認"});
  await ten.waitFor();
  assert.match(await ten.textContent(),/目安 10分/);
  assert.equal(await estimate.inputValue(),"");
  await page.reload();await openTools();await ten.waitFor();await ten.getByRole("button",{name:"日時を設定"}).click();
  const start=await page.locator("#assign-start").inputValue(),end=await page.locator("#assign-end").inputValue();
  assert.equal(Date.parse(end)-Date.parse(start),600000);await page.keyboard.press("Escape");
  await plain.focus();await page.keyboard.press("Space");
  const bar=page.locator(".task-list-tools");
  await bar.getByRole("combobox").selectOption("done");
  assert.equal(quickTasks.get(additions[0].id).status,"todo");
  await bar.getByRole("button",{name:"まとめて更新"}).click();await plain.waitFor({state:"detached"});
  assert.equal(await page.locator("#box-count").textContent(),"対応するタスク 2件");
  const delegated=quickTasks.get(additions.at(-1).id);
  delegated.requestedByOther=true;await page.reload();await openTools();await ten.waitFor();
  await ten.getByRole("checkbox").check();
  await bar.getByRole("combobox").selectOption("done");
  page.once("dialog",d=>d.dismiss());await bar.getByText("まとめて更新").click();
  assert.equal(delegated.status,"todo");
  page.once("dialog",d=>d.accept("内容を確認しました"));await bar.getByText("まとめて更新").click();
  await ten.waitFor({state:"detached"});assert.equal(delegated.result,"内容を確認しました");
  await page.reload();await openTools();await box.waitFor();
  assert.equal(await page.locator("#box-count").textContent(),"対応するタスク 1件");
  await page.locator("#cal-new").click();
  await page.getByRole("button",{name:"時間なしタスク",exact:true}).click();
  assert.equal(await page.locator("#f-start").isVisible(),false);
  await page.locator("#f-title").fill("郵便を確認");
  await page.locator("#cal-save").click();
  await page.getByRole("checkbox",{name:"郵便を確認を選択"}).waitFor();
  const fields=additions.at(-1);
  assert.equal(fields.title,"郵便を確認");assert.equal(fields.action,"addToList");
  assert.equal(fields.calendarPlan,undefined);assert.equal(fields.estimateMinutes,undefined);assert.equal(fields.dueOn,null);
  assert.equal(writes.length,3);assert.deepEqual(errors,[]);
  console.log("PASS calendar moves and handoffs, mobile time-free task entry, retry, optional 10-minute estimate, plan and completion");
} finally {await browser.close();}

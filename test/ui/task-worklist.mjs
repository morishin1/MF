import assert from "node:assert/strict";
import { launch, BASE } from "../_browser.mjs";
import { workFixture } from "../fixtures/task-worklist-db.mjs";
import { workSession } from "../fixtures/worklist-session.mjs";
import { workInput } from "../../api/tasks/worklist.js";

const db=await workFixture(),fixture=await workSession(db),[self,other]=fixture.people,browser=await launch();
const errors=[], attempts=[]; let desk;
async function open(person,path,width){
  const page=await browser.newPage({viewport:{width,height:1020},timezoneId:"Asia/Tokyo"});
  page.setDefaultTimeout(7000);
  page.on("pageerror",e=>errors.push(e.message));
  await page.addInitScript(()=>localStorage.setItem("kp_session",JSON.stringify({access_token:"fixture",email:"review@example.test"})));
  await page.route("**/api/**",async route=>{
    const req=route.request(),url=new URL(req.url()),q=url.searchParams;
    const send=(data,status=200)=>route.fulfill({status,contentType:"application/json",body:JSON.stringify(data)});
    if(url.pathname==="/api/me")return send({userId:person.user,appRole:"member",gw:{available:true,tenantId:fixture.tenant,employee:person,roles:[]}});
    if(url.pathname==="/api/tasks/worklist"){
      if(req.method()==="GET")return send(q.get("view")==="sync"?{state:{},available:false,readonly:false}:await fixture.list(person,q.get("done")==="1"));
      const body=req.postDataJSON(),data=workInput(body);
      attempts.push(body.action);assert.ok(data);
      try{return send(await fixture.write(person,body,data));}catch(e){attempts.push(e.message);return send({error:e.message,hint:e.message},409);}
    }
    if(url.pathname==="/api/tasks/handoffs")return send({rows:q.get("view")==="people"?fixture.people.filter(p=>p!==person):[],more:false});
    if(url.pathname==="/api/tasks")return send({tasks:[],extras:{},requested:[],more:false});
    if(url.pathname.startsWith("/api/schedule"))return send({events:[],people:fixture.people,plannedTasks:[],external:{events:[]}});
    if(url.pathname==="/api/mfa")return send({verified:true,factors:[]});
    return send({});
  });
  await page.goto(BASE+path);const root=page.locator(".wt-desk:visible").first();
  await root.locator('[data-total]').getByText(/未完了/).waitFor();
  return {page,root};
}
try{
  const {page,root}=await open(self,"/index.html",1366);
  desk=root;assert.match(page.url(),/home.html/);
  const row=(r,t)=>r.locator("li[data-id]").filter({has:r.page().getByRole("button",{name:t,exact:true})});
  const add=async(t)=>{await root.locator("[name=title]").fill(t);await root.locator("[name=title]").press("Enter");await row(root,t).waitFor();};
  await add("湯前町返信");const first=row(root,"湯前町返信");
  await first.locator(".wt-title").click();await root.locator("[data-title]").fill("湯前町へ返信");await root.locator("[data-title]").press("Enter");
  await row(root,"湯前町へ返信").locator("[data-owner]").selectOption(other.id);
  await row(root,"湯前町へ返信").waitFor({state:"detached"});
  await root.locator('[data-tab="all"]').click();await row(root,"湯前町へ返信").waitFor();
  assert.equal((await fixture.query("select count(*)::int as n from gw_notifications where employee_id=$1",[other.id]))[0].n,1);
  const {root:member}=await open(other,"/home.html",390);
  const assigned=row(member,"湯前町へ返信");await assigned.waitFor();
  assert.ok(await member.evaluate(el=>el.scrollWidth<=el.clientWidth+2));
  await assigned.locator('[data-act="more"]').click();await assigned.locator("summary").click();
  await assigned.locator("[data-start]").fill("2099-06-08T09:00");await assigned.locator("[data-end]").fill("2099-06-08T09:10");
  await assigned.locator('[data-act="plan"]').click();await assigned.locator('[data-act="schedule"]').waitFor();
  await root.locator('[data-tab="mine"]').click();await add("採用面談の日程調整");await add("契約書類の確認");
  await row(root,"契約書類の確認").locator("[data-pick]").check();await row(root,"採用面談の日程調整").locator("[data-pick]").check();
  await root.locator("[data-bulk-done]").click();await row(root,"契約書類の確認").waitFor({state:"detached"});
  await root.locator('[data-tab="done"]').click();await row(root,"契約書類の確認").waitFor();
  assert.equal((await fixture.query("select jsonb_array_length(work_items) as n from tc_nippo where user_id=$1",[self.user]))[0].n,2);
  await row(root,"契約書類の確認").locator("[data-pick]").check();await row(root,"採用面談の日程調整").locator("[data-pick]").check();
  await root.locator("[data-bulk-remove]").click();await row(root,"契約書類の確認").waitFor({state:"detached"});
  await root.locator("[data-undo]").click();await row(root,"採用面談の日程調整").waitFor();
  const {root:calendar,page:cp}=await open(self,"/calendar.html?scope=mine&view=week",1440);
  await calendar.locator("[name=title]").fill("短い作業");await calendar.locator("[data-add] button").click();
  const added=row(calendar,"短い作業");await added.waitFor();
  const cell=cp.locator('[data-drop-day][data-drop-hour="9"]').first(),grip=added.locator("[data-grip]");
  await cell.waitFor();await grip.scrollIntoViewIfNeeded();
  await cp.evaluate(()=>window.scrollTo(0,0));
  const box=await grip.boundingBox(),slot=await cell.boundingBox();
  await cp.mouse.move(box.x+box.width/2,box.y+box.height/2);await cp.mouse.down();
  await cp.mouse.move(slot.x+slot.width/2,slot.y+slot.height/2,{steps:20});await cp.mouse.up();
  await added.locator('[data-act="schedule"]').waitFor();
  const [scheduled]=await fixture.query("select extract(epoch from planned_ends_at-planned_starts_at)::integer as seconds from gw_tasks where title='短い作業'");
  assert.equal(scheduled.seconds,600);
  assert.deepEqual(errors,[]);
  console.log("Login, inline edit/assign, mobile scheduling, bulk completion/delete/undo, daily report and desktop calendar drag passed.");
}catch(e){console.error("Operations",attempts,"Status",await desk?.locator("[data-feedback]").innerText());throw e;}finally{await browser.close();await db.close();}

// Exercise the real login and dashboard with two isolated employee sessions.
import assert from "node:assert/strict";
import { BASE, jstToday, launch } from "../_browser.mjs";

const browser = await launch();
const people = ["依頼者", "受け手"].map(display_name => ({ id:crypto.randomUUID(), display_name, department:"開発" }));
const [sender, recipient] = people;
const today = jstToday(), tomorrow = jstToday(1);
const task = (title, extra = {}) => ({
  id:crypto.randomUUID(), assignee_id:sender.id, title, status:"todo", category:"work", priority:"normal",
  canEdit:true, due_on:today, updated_at:new Date().toISOString(), ...extra,
});
const original = task("見積書を確認", { due_on:jstToday(-1) });
const legacy = task("受諾前の依頼", { needsAccept:true, listOnly:true });
const pending = task("すでに依頼したタスク");
const privateTask = task("個人用のタスク", { category:"private" });
const active = task("時間枠の途中", {
  planned_starts_at:new Date(Date.now()-3600000).toISOString(), planned_ends_at:new Date(Date.now()+3600000).toISOString(),
});
const tasks = [original, legacy, pending, privateTask, active];
const handoffs = [{ id:crypto.randomUUID(), task_id:pending.id, title:pending.title, state:"pending",
  sender_id:sender.id, recipient_id:recipient.id, revision:1, kind:"handoff" }];
const writes = [], errors = [];
let failPeople = false;

async function openSession(person, width) {
  const context = await browser.newContext({ viewport:{width,height:900}, timezoneId:"Asia/Tokyo" });
  const page = await context.newPage();
  page.setDefaultTimeout(8000);
  page.on("pageerror", err => errors.push(err.message));
  await page.addInitScript(() => localStorage.setItem("kp_session", JSON.stringify({access_token:"fixture",email:"staff@example.test"})));
  await page.route("**/api/**", async route => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname;
    const send = (data, status=200) => route.fulfill({status, contentType:"application/json", body:JSON.stringify(data)});
    if(path==="/api/me") return send({userId:person.id,email:"staff@example.test",appRole:"member",gw:{available:true,employee:{...person,status:"active"},roles:[],tenantId:"fixture"}});
    if(path==="/api/mfa") return send({verified:true,factors:[]});
    if(path==="/api/tasks/handoffs" && req.method()==="GET") {
      const view=url.searchParams.get("view");
      if(view==="people" && failPeople) return send({error:"unavailable"},503);
      return send({rows: view==="people" ? people.filter(p=>p.id!==person.id) : view==="owned" ? tasks.filter(t=>t.assignee_id===person.id)
        : handoffs.filter(r=>!url.searchParams.has("open")||["pending","countered"].includes(r.state)),more:false});
    }
    if(path==="/api/tasks/handoffs" && req.method()==="POST") {
      const b=req.postDataJSON();
      writes.push({...b,actor:person.id});
      if(b.action==="request"){
        let source=tasks.find(t=>t.id===b.task);
        if(!source){source=task(b.title,{due_on:b.due||null});tasks.push(source);}
        handoffs.push({id:b.id,task_id:source.id,title:source.title,kind:"handoff",state:"pending",revision:1,
          sender_id:person.id,recipient_id:b.recipient,starts_at:b.startsAt,ends_at:b.endsAt});
      } else {
        const r=handoffs.find(r=>r.id===b.id);
        if(r.revision!==b.revision)return send({error:"conflict"},409);
        r.revision++;
        if(b.action==="accept"){
          r.state="accepted";
          Object.assign(tasks.find(t=>t.id===r.task_id),{assignee_id:r.recipient_id,planned_starts_at:r.starts_at,planned_ends_at:r.ends_at});
        } else if(b.action==="counter") Object.assign(r,{state:"countered",starts_at:b.startsAt,ends_at:b.endsAt});
        else r.state=b.action==="decline"?"declined":"cancelled";
      }
      return send({id:b.id});
    }
    if(path==="/api/schedule")return send({events:[],plannedTasks:[],external:{events:[]}});
    if(path==="/api/tasks")return send({tasks:tasks.filter(t=>t.assignee_id===person.id)});
    return send({});
  });
  await page.goto(BASE+"/index.html");
  await page.waitForURL("**/home.html");
  await page.getByRole("heading",{name:"ダッシュボード",exact:true}).waitFor();
  await page.locator("#formal-overview > summary").click();
  return page;
}

try {
  const from=await openSession(sender,1440);
  await from.locator("#dash-work").getByText(original.title).waitFor();
  assert.equal(await from.locator("#home-calendar-frame").count(),0);
  assert.match(await from.locator("#dash-work").innerText(),/期限超過/);
  assert.equal(await from.locator("#dash-work").getByText(legacy.title).count(),0);
  await from.locator('#dash-inbox a[href$="'+legacy.id+'"]').waitFor();
  await from.locator("#dash-assign").click();
  const choices=await from.locator("#assign-source option").allTextContents();
  assert.deepEqual(choices,["新規タスク",original.title]);
  await from.locator("#assign-dialog").getByRole("button",{name:"閉じる"}).click();

  await from.locator('#dash-work [data-work-id="'+original.id+'"]').click();
  assert.equal(await from.locator("#assign-source").inputValue(),original.id);
  assert.equal(await from.locator("#assign-unscheduled").isChecked(),true);
  await from.locator("#assign-person").selectOption(recipient.id);
  await from.locator("#assign-consent").check();
  await from.locator("#assign-submit").click();
  await from.locator("#assign-dialog").waitFor({state:"hidden"});
  assert.equal(writes[0].expected,original.updated_at);
  assert.equal(writes[0].startsAt,undefined);
  assert.equal(original.assignee_id,sender.id);
  await from.locator("#dash-sent summary").click();
  await from.locator("#dash-sent-rows").getByText(original.title).waitFor();

  const to=await openSession(recipient,390);
  const incoming=title=>to.locator("#dash-inbox .work-row").filter({hasText:title});
  await incoming(original.title).getByRole("button",{name:"タスクリストで受け入れる"}).click();
  await to.locator("#dash-work").getByText(original.title).waitFor();
  assert.equal(original.assignee_id,recipient.id);
  assert.equal(await to.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);

  await from.locator("#dash-assign").click();
  await from.locator("#assign-title").fill("新しい振り分け");
  await from.locator("#assign-person").selectOption(recipient.id);
  await from.locator("#assign-consent").check();
  await from.locator("#assign-unscheduled").uncheck();
  await from.locator("#assign-start").fill(tomorrow+"T11:00");
  await from.locator("#assign-end").fill(tomorrow+"T11:10");
  await from.locator("#assign-submit").click();
  await from.locator("#assign-dialog").waitFor({state:"hidden"});
  assert.equal(writes.at(-1).startsAt,tomorrow+"T11:00:00+09:00");
  await to.reload();await to.locator("#formal-overview > summary").click();
  await incoming("新しい振り分け").getByText("日時を提案").click();
  await to.locator("#assign-start").fill(tomorrow+"T13:00");
  await to.locator("#assign-end").fill(tomorrow+"T13:10");
  await to.locator("#assign-submit").click();
  await to.locator("#assign-dialog").waitFor({state:"hidden"});
  await from.reload();await from.locator("#formal-overview > summary").click();
  await from.locator("#dash-inbox .work-row").filter({hasText:"新しい振り分け"}).getByText("提案を受け入れる").click();
  await from.locator("#handoff-status").getByText("受け渡しが確定しました。").waitFor();
  assert.equal(tasks.at(-1).assignee_id,recipient.id);
  assert.equal(tasks.at(-1).planned_starts_at,tomorrow+"T13:00:00+09:00");

  await incoming(pending.title).getByRole("button",{name:"辞退"}).click();
  await to.locator("#assign-submit").click();
  await to.locator("#assign-dialog").waitFor({state:"hidden"});
  assert.equal(pending.assignee_id,sender.id);

  failPeople=true;
  await from.reload();await from.locator("#formal-overview > summary").click();
  await from.locator("#dash-loading-error").waitFor();
  assert.equal(await from.locator("#dash-assign").isDisabled(),true);
  failPeople=false;
  await from.locator("#dash-retry").click();
  await from.locator("#dash-loading-error").waitFor({state:"hidden"});
  await from.locator("#home-week-calendar summary").click();
  await from.locator("#home-calendar-frame").waitFor();
  assert.deepEqual(errors,[]);
  console.log("PASS member login, dashboard priority, eligible tasks, assignment, mobile acceptance, ten-minute proposal, decline, retry and lazy team calendar");
} finally {
  await browser.close();
}

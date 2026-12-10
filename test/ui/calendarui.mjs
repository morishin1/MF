// 月／週／日・自分／全員をカレンダー上で切り替えるブラウザ回帰テスト。
import { launch, BASE } from "../_browser.mjs";

const br = await launch();
const page = await br.newPage({viewport:{width:1380,height:940},timezoneId:"Asia/Tokyo"});
const bad=[];const assert=(ok,name)=>{if(!ok)bad.push(name);console.log((ok?"ok ":"NG ")+name)};
const today = new Date(Date.now()+9*3600000).toISOString().slice(0,10);
const start = new Date(today+"T09:00:00+09:00").toISOString();
const end = new Date(today+"T10:00:00+09:00").toISOString();
const own=[{id:"a",updated_at:start,title:"営業アタック",location:"社内",category:"work",all_day:false,source:"self",visibility:"shared",
  starts_at:start,ends_at:end,employee_id:"emp1"}];
const team=[{id:"b",title:"会社MTG",location:"本社",category:"meeting",allDay:false,visibility:"shared",
  startsAt:start,endsAt:end,employeeId:"emp2",employeeName:"他メンバー"}];
const operations=[];const errors=[];const planned=[];
page.on("pageerror",e=>{errors.push(String(e));console.log("Browser error:",String(e));});
page.on("dialog",d=>d.accept());
await page.addInitScript(()=>{
  localStorage.setItem("kp_session",JSON.stringify({access_token:"x",email:"a@b.c"}));
  localStorage.setItem("kp_layout",JSON.stringify({appRole:"member",name:"社員",shows:{},stage:null}));
});
await page.route("**/api/**",route=>{
  const req=route.request(),url=new URL(req.url()),method=req.method();
  const send=obj=>route.fulfill({status:200,contentType:"application/json",body:JSON.stringify(obj)});
  if(url.pathname==="/api/me")return send({email:"a@b.c",appRole:"member",isAdmin:false,shows:{},
    gw:{tenantId:"tenant1",roles:[],stage:null,employee:{id:"emp1",display_name:"社員",status:"active"}}});
  if(url.pathname==="/api/schedule"){
    if(method==="GET")return send({events:own.slice(),quantityAvailable:true,plannedTasks:planned,plannedTasksState:"available",tasks:[],bookings:[],external:{events:[]},googleLink:{}});
    const data=JSON.parse(req.postData()||"{}");operations.push({method,data});
    if(method==="POST"&&data.action==="batch_create"){
      const saved=data.events.map((e,i)=>({id:"batch-"+operations.length+"-"+i,title:e.title,location:e.location,
        category:e.category,all_day:false,source:"self",visibility:e.visibility,employee_id:"emp1",
        starts_at:new Date(e.startsAt).toISOString(),ends_at:new Date(e.endsAt).toISOString()}));
      own.push(...saved);
      return send({ok:true,count:saved.length,events:saved});
    }
    if(method==="POST"){
      const event={id:"c",title:data.title,location:data.location,category:data.category,all_day:false,source:"self",
        starts_at:new Date(data.startsAt).toISOString(),ends_at:new Date(data.endsAt).toISOString(),
        visibility:data.visibility,employee_id:"emp1"};
      own.push(event);return send({event});
    }
    if(method==="PATCH"){const o=own.find(o=>o.id===data.id);if(o){o.title=data.title??o.title;o.starts_at=new Date(data.startsAt).toISOString();o.ends_at=new Date(data.endsAt).toISOString()}return send({event:o});}
    if(method==="DELETE"){own.splice(own.findIndex(o=>o.id===url.searchParams.get("id")),1);return send({ok:true});}
  }
  if(url.pathname==="/api/tasks"){
    if(method==="GET")return send({tasks:[]});
    const data=JSON.parse(req.postData()||"{}");
    operations.push({method,data,table:"tasks"});
    if(method==="POST"){
      planned.push({id:"task1",assignee_id:"emp1",byMe:true,title:data.title,category:data.category,status:"todo",
        due_on:data.dueOn,planned_starts_at:data.calendarPlan.startsAt,planned_ends_at:data.calendarPlan.endsAt,
        calendar_visibility:data.calendarPlan.visibility,updated_at:"2026-12-01T00:00:00Z"});
      return send({task:planned[0]});
    }
    planned[0].status=data.status||planned[0].status;
    return send({task:planned[0]});
  }
  if(url.pathname==="/api/schedule/team")return send({events:team.slice(),people:[{id:"emp1",name:"自分"},{id:"emp2",name:"他メンバー"}]});
  if(url.pathname==="/api/schedule/review")return send({ai:true,verdict:"good",summary:"時間配分は妥当です",details:"予定の重複がなく、休憩の余地があります。",priorityAdvice:"先に営業アタックを行います。",metrics:{totalMinutes:180,overlaps:0},suggestions:["営業アタックを優先"]});
  if(url.pathname==="/api/notifications")return send({notifications:[],unread:0});
  return send({});
});
await page.goto(BASE+"/calendar.html");
await page.waitForTimeout(900);
assert(await page.locator("#view-week").evaluate(x=>x.classList.contains("on")),"PCの初期表示は週");
const grid=page.locator("#cal-grid");
assert(await grid.locator("[data-drop-hour]").count()===168,"週の全7日を0時から24時まで表示");
assert(await grid.locator('[data-drop-hour="23"]').count()===7,"23時台を選択可能");
const moodStates=await page.evaluate(()=>{
  const today=todayKey();
  const sample={source:"task",due:today,endsAt:today+"T12:00:00+09:00"};
  const result=[-2,-1,0,1,2].map(days=>{
    const due=new Date(Date.parse(today)+days*86400000).toISOString().slice(0,10);
    const mark=document.createElement("div");
    mark.innerHTML=taskMood({...sample,due});
    return mark.firstElementChild.title;
  });
  return [...result,taskMood({...sample,done:true}),taskMood({...sample,due:null})];
});
assert(moodStates.join("|")==="期限2日以上遅れ|期限1日遅れ|オンスケ|1日余裕|2日以上余裕||","期限の余裕を5段階表示し、完了・期限なしは非表示");
const eventCard=grid.locator('[data-cal-event-id="a"]');
async function resizeEvent(edge,minutes){
  const handle=eventCard.locator('[data-edge="'+edge+'"]');
  await handle.waitFor({timeout:5000});
  const box=await handle.boundingBox();
  const height=await grid.locator(".cal-time-col").first().evaluate(e=>e.clientHeight);
  const x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);
  await page.mouse.down();
  await page.mouse.move(x,y+height*minutes/1440,{steps:6});
  assert(await page.locator(".cal-range-preview").isVisible(),"時刻のプレビュー");
  await page.mouse.up();
  await page.waitForTimeout(450);
}
await resizeEvent("end",30);
assert(Date.parse(own[0].ends_at)===Date.parse(end)+1800000,"下端から終了時刻を30分延長");
await resizeEvent("start",-30);
assert(Date.parse(own[0].starts_at)===Date.parse(start)-1800000,"上端から開始時刻を30分前倒し");
assert(operations.length===2 && operations.every(op=>op.data.moveOnly && op.data.expectedUpdatedAt===start),"保存は日時のみ、版を確認");
own[0].starts_at=start;own[0].ends_at=end;operations.length=0;
await page.reload();
await eventCard.waitFor();
await page.locator("#view-month").click();
assert(await page.locator("#scope-mine").evaluate(x=>x.classList.contains("on")),"初期状態は自分");
assert(await page.locator("#view-month").evaluate(x=>x.classList.contains("on")),"月へ切り替えられる");
assert(await page.locator(".cal-date").count()>=28,"1か月分のカレンダーが並ぶ");
assert(await page.locator(".oc-grid").count()===1,"Officeと同じ月間グリッド");
const gridMetrics=await page.locator(".oc-grid").evaluate(n=>{
  const style=getComputedStyle(n);
  const cells=[...n.querySelectorAll(".oc-dow")].map(x=>x.getBoundingClientRect());
  return {display:style.display,columns:style.gridTemplateColumns.split(" ").filter(Boolean).length,
    firstRow:cells.map(x=>Math.round(x.top)), widths:cells.map(x=>Math.round(x.width))};
});
assert(gridMetrics.display==="grid"&&gridMetrics.columns===7,"月間カレンダーが実際に7列表示（CSSとレイアウト）");
assert(new Set(gridMetrics.firstRow).size===1,"曜日ヘッダーが同じ横列に並ぶ");
assert(gridMetrics.widths.every(n=>n>=35),"7列の表示幅が正常");
assert(await page.locator(".oc-dow").count()===7,"Officeと同じ月曜始まり");
assert((await page.locator(".oc-dow").first().innerText())==="月","週の始まりは月曜");
assert(await page.locator(".oc-strip").count()===1,"Officeと同じスマホ日付ストリップ");
assert((await page.locator("#cal-list-heading").innerText()).includes("自分の予定一覧"),"自分の月間予定一覧を表示");
const layoutMetrics=await page.locator(".cal-wrap").evaluate(n=>{
 const r=n.getBoundingClientRect();
 const side=document.querySelector(".kp-sidebar")?.getBoundingClientRect();
 return {left:r.left,right:r.right,sideRight:side?.right||0,viewport:innerWidth};
});
assert(layoutMetrics.left>=layoutMetrics.sideRight-1,"本文がサイドメニューに重ならない");
assert(layoutMetrics.right<=layoutMetrics.viewport+1,"本文が画面幅からはみ出さない");
const iconMetrics=await page.locator(".kp-sidebar .material-symbols-outlined").first().evaluate(n=>{
 const s=getComputedStyle(n);
 return {family:s.fontFamily,width:n.getBoundingClientRect().width};
});
assert(iconMetrics.family.includes("Material Symbols")&&iconMetrics.width<=35,"アイコン表示を共通メニューでも有効化");
assert(!(await page.locator("#cal-list-section").evaluate(n=>n.open)),"長い予定一覧は初期状態で折りたたむ");
await page.locator("#cal-list-section > summary").click();
assert((await page.locator("#cal-list").innerText()).includes("営業アタック"),"展開すると自分の予定が一覧に出る");
await page.locator("#cal-list-section > summary").click();
await page.locator('.oc-grid .cal-date[data-date="'+today+'"] .cal-num').click();
assert(await page.locator(".cal-drawer").isVisible(),"日付を押すとまず予定一覧が開く");
assert((await page.locator(".cal-drawer").innerText()).includes("営業アタック"),"選んだ日の登録済み予定を確認できる");
assert((await page.locator("#cal-detail-heading").innerText()).includes("1件"),"その日の予定件数を表示");
assert(await page.locator("#cal-batch-panel").isHidden(),"日付を押しただけでは追加フォームを開かない");
assert(await page.locator(".cal-drawer").getByRole("button",{name:"＋ この日に予定を登録"}).isVisible(),"一覧から予定を追加できる");
await page.locator(".cal-drawer").getByRole("button",{name:"＋ この日に予定を登録"}).click();
assert(await page.locator("#cal-edit").isVisible(),"一覧から追加フォームが開く");
assert(await page.locator("#f-date").inputValue()===today,"選択日が入力される");
await page.keyboard.press("Escape");
const blank=page.locator('.oc-grid .cal-date:not(:has(.cal-event))').first();
const blankDay=await blank.getAttribute("data-date");
await blank.locator(".cal-month-slot").click();
assert(await page.locator("#cal-edit").isVisible(),"空白を1クリックで登録できる");
assert(await page.locator("#f-date").inputValue()===blankDay,"空白のクリック日が入力される");
await page.keyboard.press("Escape");
await page.locator('.oc-grid .cal-event[data-cal-event-id="a"]').click();
assert(await page.locator("#cal-edit").isVisible(),"予定を1クリックで編集");
assert(await page.locator("#f-title").inputValue()==="営業アタック","既存予定を入力済み");
await page.locator("#cal-edit").getByRole("button",{name:"＋ タスク",exact:true}).click();
assert(await page.locator("#f-title").inputValue()==="" && await page.locator("#f-due-wrap").isVisible(),"同日・同時刻に別のタスクを作成");
assert(await page.locator("#f-date").inputValue()===today && await page.locator("#f-start").inputValue()==="09:00","元の時間帯を引き継ぐ");
assert(await page.locator("#cal-overlap").isVisible(),"時間が重なる場合は警告");
await page.locator("#f-title").fill("同時刻のタスク");
await page.locator("#cal-save").click();
await page.locator('.oc-grid [data-cal-event-id="task1"]').waitFor();
assert(await page.locator('.oc-grid [data-cal-event-id="a"]').isVisible(),"元の予定は残る");
const createdTask=operations.find(x=>x.table==="tasks"&&x.method==="POST");
assert(createdTask?.data.calendarPlan.startsAt===today+"T09:00:00+09:00","タスクの実施日時で保存");
assert((await page.locator("#cal-work-today").innerText()).includes("同時刻のタスク"),"今日の業務にも新しいタスクが出る");
await page.locator('#cal-work-today [data-complete="task1"]').check();
await page.waitForFunction(()=>document.querySelector("#cal-work-today").textContent.includes("1 / 2 件完了"));
assert(operations.some(x=>x.table==="tasks"&&x.method==="PATCH"&&x.data.id==="task1"&&x.data.status==="done"),"完了は元のタスクに保存する");
await page.locator("#cal-batch-open").click();
assert(await page.locator("#cal-batch-rows .cal-batch-row").count()===1,"追加画面は最初1件だけ表示");
await page.locator(".cal-batch-row .cal-batch-title input").first().fill("午前の面談");
await page.locator(".cal-batch-row .cal-batch-start input").first().fill("11:00");
await page.locator(".cal-batch-row .cal-batch-end input").first().fill("12:00");
await page.locator("#cal-batch-add").click();
assert(await page.locator("#cal-batch-rows .cal-batch-row").count()===2,"追加すると下に新しい予定が増える");
await page.locator(".cal-batch-row .cal-batch-title input").nth(1).fill("午後の企画");
await page.locator(".cal-batch-row .cal-batch-start input").nth(1).fill("13:00");
await page.locator(".cal-batch-row .cal-batch-end input").nth(1).fill("14:00");
const quantity=page.locator(".cal-batch-row .cal-batch-quantity input").nth(1);
assert((await quantity.locator("..").innerText()).includes("件数・数量（任意）"),"数量欄の用途が明確");
await quantity.fill("本社");
const beforeInvalid=operations.length;
await page.locator("#cal-batch-save").click();
assert(operations.length===beforeInvalid,"数字欄に場所を入れた場合は保存しない");
assert((await page.locator("#cal-batch-msg").innerText()).includes("2行目：件数・数量"),"エラーが行番号と対象欄を示す");
assert(await quantity.getAttribute("aria-invalid")==="true","該当欄を赤いエラー表示にする");
assert(await quantity.evaluate(el=>el===document.activeElement),"該当欄へフォーカスする");
assert(await quantity.inputValue()==="本社","誤入力も勝手に変更しない");
assert(await page.locator(".cal-batch-error").nth(1).isVisible(),"入力行にエラーを表示する");
await page.locator("#cal-batch-save").click();
assert(operations.length===beforeInvalid,"エラー中の連打でも保存しない");
assert(await page.locator(".cal-batch-title input").nth(1).inputValue()==="午後の企画","他の入力内容を保持する");
await page.evaluate(()=>history.pushState(null,"","#calendar-validation-test"));
await page.goBack();
assert(await quantity.inputValue()==="本社","戻る操作でも誤入力を保持する");
assert(operations.length===beforeInvalid,"戻る操作では保存しない");
await quantity.fill("");
assert(await quantity.getAttribute("aria-invalid")===null,"修正でエラー強調を解除する");
await page.locator(".cal-batch-row details summary").nth(1).click();
await page.locator(".cal-batch-row .cal-batch-location input").nth(1).fill("本社");
await page.locator(".cal-batch-row .cal-batch-quantity input").first().fill("0");
await page.locator("#cal-batch-save").click();
await page.waitForTimeout(400);
const batch=operations.filter(x=>x.method==="POST"&&x.data.action==="batch_create");
assert(batch.length===1,"最後に1回だけまとめて登録");
assert(batch[0]?.data.events.length===2,"登録内容2件を一括送信");
assert(batch[0]?.data.events[0].plannedQuantity===0,"数量0を登録できる");
assert(batch[0]?.data.events[1].plannedQuantity===null,"数量空欄を登録できる");
assert(batch[0]?.data.events[1].location==="本社","場所は場所欄からだけ保存する");
assert(batch[0]?.data.events.every(e=>e.startsAt.slice(0,10)===today),"選択した日だけに予定を登録");
assert((await page.locator("#cal-grid").innerText()).includes("午前の面談"),"保存した予定がカレンダーに反映");
assert((await page.locator("#cal-batch-result").innerText()).includes("AIアドバイス"),"登録後にAIがアドバイスを表示");
assert(await page.locator("#cal-batch-save").isHidden(),"登録済みの保存ボタンは消える");
assert(await page.locator("#cal-batch-again").isVisible(),"さらに予定を登録できる");
await page.locator("#cal-batch-again").click();
assert(await page.locator("#cal-batch-rows .cal-batch-row").count()===1,"追加登録は入力欄をリセットする");
await page.locator('#cal-batch-panel button[aria-label="閉じる"]').click();
assert(await page.locator("#cal-batch-panel").isHidden(),"登録後も閉じられる");
const afterClose=operations.length;
await page.locator("#cal-batch-open").click();
assert(await page.locator(".cal-batch-error:visible").count()===0,"開き直しても古いエラーが残らない");
await page.keyboard.press("Escape");
assert(await page.locator("#cal-batch-panel").isHidden(),"Escapeで閉じられる");
assert(operations.length===afterClose,"閉じる・開き直しでは保存しない");
await page.locator("#scope-team").click();
await page.waitForTimeout(350);
assert(await page.locator(".ct-week").count()===1,"全員表示はメンバー別の週間カレンダーに切り替わる");
assert((await page.locator("#cal-grid").innerText()).includes("他メンバー"),"全員表示で担当者が出る");
assert((await page.locator("#cal-grid").innerText()).includes("会社MTG"),"全員の業務予定がカレンダー上で見える");
assert(await page.locator(".ct-person-name").count()===2,"予定なしの社員も行として表示");
assert(!(await page.locator("#cal-list-section").evaluate(n=>n.open)),"全員の縦長予定一覧は初期状態で閉じる");
await page.locator("#ct-search").fill("他メンバー");
assert(await page.locator(".ct-person-name").count()===1,"名前検索でメンバーの行が絞られる");
await page.locator("#ct-search").fill("");
await page.locator(".ct-members summary").click();
await page.locator('[data-member-id="emp2"]').uncheck();
assert(await page.locator(".ct-person-name").count()===1 && !await page.locator(".ct-event").count(),"チェックを外すと本人の行と予定が隠れる");
await page.locator("#ct-hide").click();
assert(await page.locator(".ct-person-name").count()===0,"全員を非表示にできる");
await page.reload();
await page.locator("#scope-team").click();
await page.getByText("「表示メンバーを選択」で表示したい人にチェックを入れてください。").waitFor();
await page.locator(".ct-members summary").click();
await page.locator('[data-member-id="emp2"]').check();
assert(await page.locator(".ct-person-name").count()===1 && await page.locator(".ct-event").count()>0,"選んだ人だけを再表示できる");
await page.locator("#ct-show").click();
await page.locator(".ct-members summary").click();
await page.locator(".ct-event").first().click();
assert((await page.locator(".cal-drawer").innerText()).includes("会社MTG"),"予定を押すとその人の詳細が開く");
assert((await page.locator(".cal-drawer").innerText()).includes("予定の詳細"),"イベントを押すと日一覧ではなく予定1件の詳細");
const desktopModal=await page.locator(".cal-drawer").evaluate(el=>{
 const r=el.getBoundingClientRect();
 return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,center:r.left+r.width/2,vw:innerWidth,vh:innerHeight,pos:getComputedStyle(el).position};
});
assert(desktopModal.pos==="fixed"&&desktopModal.top>=0&&desktopModal.bottom<=desktopModal.vh&&desktopModal.left>=0&&desktopModal.right<=desktopModal.vw,"PCモーダルが画面内に収まる");
assert(Math.abs(desktopModal.center-desktopModal.vw/2)<3,"PCモーダルが画面中央に出る");
await page.locator(".cal-drawer .oc-dr").evaluate(el=>el.insertAdjacentHTML("beforeend","<p>長文の詳細</p>".repeat(85)));
const tallModal=await page.locator(".cal-drawer").evaluate(el=>{
 const r=el.getBoundingClientRect();
 return {height:r.height,viewport:innerHeight,scroll:el.scrollHeight,client:el.clientHeight,bottom:r.bottom,top:r.top};
});
assert(tallModal.top>=0&&tallModal.bottom<=tallModal.viewport&&tallModal.scroll>tallModal.client,"長い予定詳細はモーダル内でスクロールし画面から切れない");
assert(!(await page.locator(".cal-drawer").innerText()).includes("編集する"),"全員の詳細は閲覧だけ");
await page.locator(".cal-drawer-close").first().click();
await page.locator("#view-month").click();
await page.locator('.oc-grid .cal-date[data-date="'+today+'"] .cal-num').click();
assert(!(await page.locator(".cal-drawer").innerText()).includes("編集する"),"月の日付から開いても閲覧専用");
await page.locator(".cal-drawer-close").first().click();
assert((await page.locator("#cal-list-heading").innerText()).includes("全員"),"一覧も全員モードに切り替わる");
assert(await page.locator("#cal-new").isHidden(),"全員表示では他人の予定を編集させない");
assert(await page.locator("#cal-new").isHidden(),"全員表示では追加モーダルも使えない");
await page.locator("#view-week").click();
await page.locator(".ct-week").waitFor();
assert(await page.locator(".ct-week").count()===1,"全員×週は社員別カレンダー");
await page.locator("#view-day").click();
await page.locator(".ct-day").waitFor();
assert(await page.locator(".ct-day").count()===1,"全員×日はメンバー別・時間帯別の予定");
await page.locator("#scope-mine").click();
assert(await page.locator("#cal-new").isVisible(),"自分へ戻ると新規登録可能");
await page.locator("#cal-ai-btn").click();
await page.waitForTimeout(300);
assert(await page.locator("#cal-ai-result details.cal-ai-detail").count()===1,"AIの詳細を折りたたみで確認可能");
await page.locator("#cal-ai-result details.cal-ai-detail summary").click();
assert((await page.locator("#cal-ai-result").innerText()).includes("判断理由"),"AI判定の根拠を表示");
await page.setViewportSize({width:390,height:760});
await page.locator("#scope-team").click();
await page.locator(".ct-event").first().click();
const mobileModal=await page.locator(".cal-drawer").evaluate(el=>{
 const r=el.getBoundingClientRect();
 return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,vw:innerWidth,vh:innerHeight};
});
assert(mobileModal.left>=0&&mobileModal.right<=mobileModal.vw+1&&mobileModal.top>=0&&mobileModal.bottom<=mobileModal.vh+1,"スマホの予定詳細は画面内に全画面表示");
await page.keyboard.press("Escape");
assert(await page.locator(".cal-drawer").count()===0,"Escで予定モーダルを閉じられる");
assert(await page.evaluate(()=>document.body.style.overflow!=="hidden"),"予定モーダルを閉じると本文スクロールが戻る");
assert(errors.length===0,"画面JavaScriptエラーなし: "+errors.join(" / "));
await br.close();
console.log(bad.length?bad.length+" NG":"月週日・自分全員・予定登録 すべて通過");
process.exit(bad.length?1:0);

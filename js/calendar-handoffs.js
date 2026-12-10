/* Shared calendar and Task BOX. Only a confirmed server write changes the rendered owner. */
window.CalendarHandoffs = { mount({el,esc,api,taskScopes,at,jstDay,hm,pad,mine,day,ownEvents,closeEdit,reload,embed,onDashboard,reviewTaskLink}) {
  document.body.insertAdjacentHTML("beforeend",
`<dialog id="assign-dialog" class="cal-form" aria-labelledby="assign-heading">
  <form id="assign-form" class="cal-form-fields">
    <h2 id="assign-heading">仕事の受け渡し</h2>
    <label id="assign-source-label">振り分けるタスク<select id="assign-source"></select></label>
    <label id="assign-title-label">件名<input id="assign-title" required maxlength="200"></label>
    <label id="assign-person-label">担当者<select id="assign-person"></select></label>
    <label id="assign-due-label">業務の期限<input id="assign-due" type="date"></label>
    <label id="assign-unscheduled-label"><input id="assign-unscheduled" type="checkbox"> 日時未定で依頼する</label>
    <div id="assign-times"><label>開始（日本時間）<input id="assign-start" type="datetime-local"></label>
    <label>終了（日本時間）<input id="assign-end" type="datetime-local"></label></div>
    <label id="assign-note-label">引き継ぎメモ（任意）<input id="assign-note" maxlength="1000"></label>
    <label id="assign-consent-label"><input id="assign-consent" type="checkbox"> 件名・本文・リンクを選んだ相手に共有できることを確認しました</label>
    <p id="assign-msg" role="status"></p>
    <div><button type="button" onclick="this.closest('dialog').close()">閉じる</button> <button id="assign-submit" type="submit" class="btn btn-primary">依頼を送る</button></div>
  </form>
</dialog>`);
  const endpoint="/api/tasks/handoffs", dialog=el("assign-dialog"), form=el("assign-form");
  const button=(label,action,id)=>'<button type="button" data-work-action="'+action+'" data-work-id="'+esc(id)+'">'+esc(label)+'</button>';
  const states={pending:"回答待ち",countered:"日時の変更提案",accepted:"受入済み",declined:"辞退",cancelled:"取消済み"};
  const local=value=>jstDay(value)+"T"+hm(value);
  const quickForm=el("quick-task-form"), quickTitle=el("quick-task-title"), quickMinutes=el("quick-task-minutes");
  const listStatus=msg=>{el("quick-task-status").textContent=msg;};
  let draft=null;
  let owned=[], otherMine=[], people=[], requests=[], generation=0, ready=false, drag=null, over=null, editor=null, saving=false, undo=null;
  const name=id=>people.find(p=>p.id===id)?.display_name||(id===mine()?"自分":"社員");
  const boxTask=id=>owned.find(t=>t.id===id);
  const raw=id=>ownEvents().find(t=>t.id===id);
  const entry=id=>raw(id)||boxTask(id);
  const isTask=t=>t?.source==="task"||Boolean(t&&!t.source);
  const bounds=t=>({start:t?.starts_at||t?.planned_starts_at,end:t?.ends_at||t?.planned_ends_at});
  const duration=t=>{const {start,end}=bounds(t);return Date.parse(end)-Date.parse(start)||Number(t?.box_duration)||3600000;};
  const previous=id=>requests.find(r=>r.state==="accepted"&&r.task_id===id&&r.recipient_id===mine());
  const movable=t=>Boolean(t?.updated_at && (isTask(t)?boxTask(t.id):t.source==="self")
    && !["done","cancelled"].includes(t.work_status||t.status));
  const status=(msg,withUndo=false)=>{el("handoff-status").replaceChildren(document.createTextNode(msg+" "));
    if(withUndo){const b=document.createElement("button");b.type="button";b.textContent="元に戻す";b.onclick=restore;el("handoff-status").append(b);}};
  async function all(view){
    const rows=[];
    for(let offset=0;;offset+=100){
      const data=await api.api(endpoint+"?view="+view+"&offset="+offset+(view==="owned"?"&list=1":view==="requests"&&onDashboard?"&open=1":""));
      rows.push(...data.rows);
      if(!data.more)return rows;
    }
  }
  function transferable(t){
    if(!t||t.listOnly||t.category==="private")return false;
    if(Date.parse(t.planned_starts_at)<Date.now() && Date.parse(t.planned_ends_at)>Date.now())return false;
    return !requests.some(r=>r.task_id===t.id && ["pending","countered"].includes(r.state));
  }
  function actions(t){
    const buttons=[];
    buttons.push(button(bounds(t).start?"日時を変更":"日時を設定","plan",t.id));
    if(bounds(t).start)buttons.push(button("日時を外す","box",t.id));
    if(transferable(t)){
      buttons.push(button("正式な引継ぎ","request",t.id));
      if(previous(t.id))buttons.push(button("前の依頼者へ返却","return",t.id));
    }
    return '<span class="work-actions">'+buttons.join("")+'</span>';
  }
  function editActions(t){el("work-edit-actions").innerHTML=movable(t)?(isTask(t)?actions(t):button("日時を変更","plan",t.id)):"";}
  function renderPeople(){
    const q=el("person-query").value.trim().toLowerCase();
    el("person-rows").innerHTML=people.filter(p=>[p.display_name,p.department].join(" ").toLowerCase().includes(q))
      .map(p=>'<button type="button" data-person="'+esc(p.id)+'">'+esc(p.display_name)+(p.department?' · '+esc(p.department):'')+'</button>').join("")||"該当する社員はいません。";
  }
  function taskTitle(t){
    if(t.needsAccept)return '<strong>'+esc(t.title)+'</strong>';
    return '<span class="quick-task-title"><input type="checkbox" data-task-pick value="'+esc(t.id)+'" aria-label="'+esc(t.title+"を選択")+'">'+
      '<button type="button" data-edit-task>'+esc(t.title)+'</button></span>';
  }
  function requestRow(r){
    const incoming=r.recipient_id===mine();
    const opts=[];
    if(r.state==="pending"&&incoming)opts.push(button(r.starts_at?"この日時で受け入れる":"タスクリストで受け入れる","accept",r.id),button("日時を提案","counter",r.id));
    if(r.state==="countered"&&!incoming)opts.push(button("提案を受け入れる","accept",r.id));
    if(["pending","countered"].includes(r.state))opts.push(button(incoming?"辞退":"取り消す",incoming?"decline":"cancel",r.id));
    const period=r.starts_at?local(r.starts_at).replace("T"," ")+" ～ "+local(r.ends_at).replace("T"," "):"日時未定";
    return '<div class="work-row"><b>'+esc(r.title)+'</b><small>'+esc([r.kind==="return"?"返却依頼":"受け渡し",name(incoming?r.sender_id:r.recipient_id),states[r.state],period,r.due_on&&"期限 "+r.due_on].filter(Boolean).join(" ／ "))+'</small>'+
      [r.purpose&&"目的 "+r.purpose,r.done_condition&&"完了条件 "+r.done_condition,r.estimated_ms&&"想定 "+Math.round(r.estimated_ms/60000)+"分",r.note,r.reply].filter(Boolean).map(s=>'<span>'+esc(s)+'</span>').join("")+'<span class="work-actions">'+opts.join("")+'</span></div>';
  }
  function render(){
    const box=owned.filter(t=>!t.planned_starts_at);
    const awaiting=otherMine.filter(t=>t.needsAccept);
    const total=owned.length+otherMine.length-awaiting.length;
    el("box-count").textContent="対応するタスク "+total+"件";
    el("box-rows").innerHTML=box.map(t=>{
      const details=[t.status==="doing"?"対応中":"未着手","予定未定",t.box_duration>0&&"目安 "+Math.ceil(t.box_duration/60000)+"分",t.due_on&&CalendarTaskScopes.dueLabel(t.due_on),t.priority==="high"&&"優先度 高"].filter(Boolean);
      return '<div class="work-row" draggable="true" data-manage-task="'+esc(t.id)+'" data-box-task="'+esc(t.id)+'">'+taskTitle(t)+
        (details.length?'<small>'+esc(details.join(" ／ "))+'</small>':"")+actions(t)+'</div>';
    }).join("")||(total?"":"自分の未完了タスクはありません。");
    const info=t=>[t.needsAccept?"受諾待ち":t.status==="doing"?"対応中":"未着手",
      t.planned_starts_at?local(t.planned_starts_at).replace("T"," "):"予定未定",t.due_on&&CalendarTaskScopes.dueLabel(t.due_on)].filter(Boolean).join(" ／ ");
    const row=(t,controls)=>'<div class="work-row" data-manage-task="'+esc(t.id)+'">'+taskTitle(t)+'<small>'+esc(info(t))+'</small>'+controls+'</div>';
    el("scheduled-task-rows").innerHTML=owned.filter(t=>t.planned_starts_at).map(t=>row(t,actions(t))).join("");
    el("other-own-task-rows").innerHTML=otherMine.filter(t=>!t.needsAccept).map(t=>row(t,"")).join("");
    el("calendar-awaiting").hidden=!awaiting.length;
    el("awaiting-count").textContent=awaiting.length+"件";
    el("awaiting-task-rows").innerHTML=awaiting.map(t=>row(t,reviewTaskLink(t.id))).join("");
    el("handoff-rows").innerHTML=[["受信",true],["送信",false]].map(([label,incoming])=>{
      const rows=requests.filter(r=>(r.recipient_id===mine())===incoming);
      return '<details '+(rows.some(r=>["pending","countered"].includes(r.state))?"open":"")+'><summary>'+label+' '+rows.length+'件</summary>'+rows.map(requestRow).join("")+'</details>';
    }).join("");
    taskScopes?.setOwn([...owned,...otherMine]);
    renderPeople();mark();
  }
  async function refresh(explicit=false){
    if(embed&&!explicit)return;
    const seq=++generation;
    const results=await Promise.allSettled(["owned","people","requests"].map(all));
    if(seq!==generation)return;
    [owned,people,requests]=results.map(result=>result.value||[]);
    otherMine=owned.filter(t=>t.listOnly);
    owned=owned.filter(t=>!t.listOnly);
    ready=results.every(result=>result.status==="fulfilled");
    if(onDashboard){
      onDashboard({owned,otherMine,requests,requestRow,transferable,
        ownedReady:results[0].status==="fulfilled",requestsReady:results[2].status==="fulfilled",ready});
      return;
    }
    render();
    const listAvailable=results[0].status==="fulfilled";
    el("quick-task-add").disabled=!listAvailable;
    if(!listAvailable)el("box-count").textContent="";
    ["box-rows","person-rows","handoff-rows"].forEach((id,index)=>{
      if(results[index].status==="rejected")el(id).textContent=results[index].reason?.hint||"取得できませんでした。再読み込みしてください。";
    });
  }
  function mark(){
    if(embed)return;
    for(const b of document.querySelectorAll("[data-cal-event-id],[data-ct-event]")){
      b.draggable=b.dataset.ctEvent?movable(boxTask(b.dataset.ctEvent)):movable(raw(b.dataset.calEventId));
      if(!b.matches(".cal-grid-event"))continue;
      const t=raw(b.dataset.calEventId);
      b.querySelectorAll(".cal-edge").forEach(edge=>edge.remove());
      if(!b.draggable || t.all_day)continue;
      const date=b.parentElement.querySelector("[data-drop-day]").dataset.dropDay;
      const period=bounds(t);
      for(const edge of ["start","end"]){
        const instant=Date.parse(period[edge])-(edge==="end"?1:0);
        if(jstDay(instant)!==date)continue;
        const handle=document.createElement("span");
        handle.className="cal-edge";
        handle.dataset.edge=edge;
        handle.title=edge==="start"?"開始時刻を変更":"終了時刻を変更";
        handle.onpointerdown=e=>resize(e,b,t,edge,date);
        b.append(handle);
      }
    }
  }

  function resize(event,card,t,edge,date){
    if(saving || event.button!==0 || !event.isPrimary)return;
    event.preventDefault();
    event.stopPropagation();
    const handle=event.currentTarget;
    const column=card.parentElement;
    const initial=bounds(t);
    const start=Date.parse(initial.start),end=Date.parse(initial.end);
    const midnight=Date.parse(date+"T00:00:00+09:00");
    const grid=el("cal-grid");
    const firstY=event.clientY+grid.scrollTop;
    const tip=document.createElement("output");
    tip.className="cal-range-preview";
    document.body.append(tip);
    card.draggable=false;
    handle.setPointerCapture(event.pointerId);
    let from=start,to=end;
    function preview(e){
      const delta=Math.round((e.clientY+grid.scrollTop-firstY)*144/column.clientHeight)*600000;
      if(edge==="start")from=Math.max(midnight,Math.min(end-60000,start+delta));
      else to=Math.min(midnight+86400000,Math.max(start+60000,end+delta));
      tip.textContent=hm(new Date(from))+" – "+(to===midnight+86400000?"24:00":hm(new Date(to)));
      tip.style.left=Math.max(4,Math.min(innerWidth-140,e.clientX+12))+"px";
      tip.style.top=Math.max(4,Math.min(innerHeight-36,e.clientY-38))+"px";
    }
    function finish(e){
      handle.onpointerup=handle.onpointercancel=handle.onpointermove=handle.onlostpointercapture=null;
      document.removeEventListener("keydown",cancel);
      card.draggable=true;
      tip.remove();
      if(e.type!=="pointerup"||!card.isConnected||(from===start&&to===end)||from>=to)return;
      const clash=ownEvents().some(other=>other.id!==t.id&&!other.all_day&&Date.parse(other.starts_at)<to&&Date.parse(other.ends_at)>from);
      if(clash&&!window.confirm("他の予定と重なります。この時間で保存しますか？"))return;
      run(()=>move(t,{startsAt:new Date(from).toISOString(),endsAt:new Date(to).toISOString()}));
    }
    function cancel(e){if(e.key==="Escape")finish(e);}
    document.addEventListener("keydown",cancel);
    handle.onpointermove=preview;
    handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=finish;
    preview(event);
  }
  function times(){
    const active=editor?.mode==="plan"||!el("assign-unscheduled").checked;
    el("assign-times").hidden=!active;
    for(const id of ["assign-start","assign-end"]){el(id).disabled=!active;el(id).required=active;}
  }
  function pick(){
    const task=editor?.sources?.get(el("assign-source").value)||boxTask(el("assign-source").value);
    el("assign-title").value=task?.title||"";el("assign-title").readOnly=!!task;
    el("assign-due").value=task?.due_on||"";el("assign-due").readOnly=!!task;
    if(el("assign-start").value)el("assign-end").value=local(new Date(Date.parse(el("assign-start").value+":00+09:00")+duration(task)));
  }
  async function open({mode,id,person,day:date,hour}){
    const ownEvent=mode==="plan"&&raw(id)?.source==="self";
    if(!ownEvent&&!ready&&!saving)await refresh(true);
    if((!ready&&!ownEvent)||saving){const msg="依頼の一覧を取得できません。再読み込みして確認してください。";status(msg);if(embed)el("cal-message").textContent=msg;return;}
    const asking=["request","return"].includes(mode),t=mode==="plan"?entry(id):boxTask(id),r=requests.find(x=>x.id===id);
    if(asking&&id&&!transferable(t)){status("このタスクは現在振り分けできません。一覧を確認してください。");return;}
    if(mode==="return")person=previous(id)?.sender_id;
    if(asking&&person&&!people.some(p=>p.id===person)){status("この相手は現在選択できません。");return;}
    if(!asking&&mode!=="plan"&&!r)return;
    closeEdit();form.reset();editor={mode,id,op:crypto.randomUUID(),request:asking?crypto.randomUUID():id};
    editor.sources=new Map(owned.map(task=>[task.id,task]));
    editor.terms=r;
    const select=el("assign-source");select.replaceChildren(new Option("新規タスク",""));
    for(const task of owned.filter(task=>!asking||transferable(task)))select.add(new Option(task.title,task.id));
    select.value=t?.id||"";select.disabled=Boolean(t);
    const members=el("assign-person");members.replaceChildren(new Option("選択してください",""));
    for(const p of people)members.add(new Option(p.display_name+(p.department?"（"+p.department+"）":""),p.id));
    members.value=person||"";members.disabled=mode==="return";members.required=asking;
    el("assign-heading").textContent=({request:"正式な引継ぎを依頼",return:"前の依頼者に返却を依頼",plan:"自分の予定に入れる",counter:"希望日時を提案",decline:"今回は辞退する",cancel:"依頼を取り消す"})[mode];
    el("assign-submit").textContent=({plan:"予定を保存",counter:"変更を提案",decline:"辞退する",cancel:"取り消す"})[mode]||"依頼を送る";
    for(const [field,shown] of Object.entries({source:asking,title:asking,person:asking,due:asking,unscheduled:asking||mode==="counter",note:mode!=="plan",consent:asking}))
      el("assign-"+field+"-label").hidden=!shown;
    el("assign-title").required=asking;el("assign-consent").required=asking;
    el("assign-unscheduled").checked=asking?hour==null:mode==="counter"?!r.starts_at:mode!=="plan";
    const start=mode==="counter"&&r.starts_at?r.starts_at:mode==="plan"&&bounds(t).start?bounds(t).start:at(date||day(),pad(hour??9)+":00");
    el("assign-start").value=local(start);pick();
    if(mode==="plan")el("assign-end").value=local(new Date(Date.parse(start)+duration(t)));
    if(mode==="counter"&&r.ends_at)el("assign-end").value=local(r.ends_at);
    times();el("assign-msg").textContent=asking?"相手が受け入れるまで、現在の担当と予定を保持します。":r?.title||t?.title||"";
    dialog.showModal();
  }
  async function decision(action,r,op,note="",period={}){
    return api.api(endpoint,{method:"POST",body:{action,id:r.id,op,revision:r.revision,note,...period}});
  }
  async function move(t,period,remember=true){
    if(!movable(t))throw Error("この仕事は移動できません。再読み込みしてください。");
    const old=bounds(t), visibility=t.visibility||t.calendar_visibility||t.box_visibility||"shared";
    if(t.all_day && period){
      const newStart=at(jstDay(period.startsAt),hm(old.start));
      period={startsAt:newStart,endsAt:new Date(Date.parse(newStart)+duration(t)).toISOString()};
    }
    if((!period&&!old.start)||(period&&Date.parse(old.start)===Date.parse(period.startsAt)&&Date.parse(old.end)===Date.parse(period.endsAt)))return;
    const base={id:t.id,expectedUpdatedAt:t.updated_at,moveOnly:true};
    const result=isTask(t)?await api.updateTask({...base,calendarPlan:period?{...period,visibility}:null}):await api.updateEvent({...base,...period});
    const version=(isTask(t)?result:result.event)?.updated_at;
    undo=remember&&version?{t:{...t,updated_at:version,starts_at:period?.startsAt||null,ends_at:period?.endsAt||null,planned_starts_at:period?.startsAt||null,planned_ends_at:period?.endsAt||null,visibility},period:old.start?{startsAt:old.start,endsAt:old.end}:null}:null;
    await reload();status(remember?(period?"日時を保存しました。":"タスクリストへ戻しました。"):"元に戻しました。",Boolean(undo));
  }
  async function run(fn,onError){
    if(saving)return;
    saving=true;form.inert=true;if(quickForm)quickForm.inert=true;
    try{await fn();}catch(e){const msg=e.hint||e.message||"保存できませんでした。";if(onError)await onError(msg,e);else if(dialog.open)el("assign-msg").textContent=msg;else status(msg);}
    finally{saving=false;form.inert=false;if(quickForm)quickForm.inert=false;}
  }
  if(quickForm)quickForm.onsubmit=async event=>{
    event.preventDefault();
    if(saving||el("quick-task-add").disabled)return;
    const title=quickTitle.value.trim(),minutes=quickMinutes.value;
    if(!title){listStatus("タスク名を入力してください。");quickTitle.focus();return;}
    if(!draft||draft.title!==title||draft.minutes!==minutes)draft={id:crypto.randomUUID(),title,minutes};
    await run(async()=>{
      await api.createTask({action:"addToList",id:draft.id,title,...(minutes&&{estimateMinutes:Number(minutes)})});
      quickForm.reset();draft=null;
      await refresh();listStatus("タスクを追加しました。");
    },listStatus);
    quickTitle.focus();
  };
  function restore(){if(undo){const last=undo;run(()=>move(last.t,last.period,false));}}
  form.onsubmit=e=>{e.preventDefault();run(async()=>{
    const {mode,id,op,request}=editor,t=editor.sources.get(el("assign-source").value),r=editor.terms;
    if((mode==="request"||mode==="return") && el("assign-source").value && !t)throw Error("タスクが変更されました。一覧から選び直してください。");
    const subject=el("assign-note").value;
    const period=el("assign-start").disabled?null:{startsAt:el("assign-start").value+":00+09:00",endsAt:el("assign-end").value+":00+09:00"};
    if(period&&!(Date.parse(period.startsAt)<Date.parse(period.endsAt)))throw Error("終了を開始より後にしてください。");
    if(mode==="plan")await move(entry(id),period);
    else {
      if(mode==="request"||mode==="return")await api.api(endpoint,{method:"POST",body:{action:"request",id:request,op,kind:mode==="return"?"return":"handoff",task:t?.id,expected:t?.updated_at,title:el("assign-title").value.trim(),due:el("assign-due").value,recipient:el("assign-person").value,shareConfirmed:el("assign-consent").checked,note:subject,...period}});
      else await decision(mode,r,op,subject,period||{});
      await reload();status(mode==="request"||mode==="return"?"依頼を送りました。相手が受け入れると担当が切り替わります。":"依頼の状態を更新しました。");
    }
    dialog.close();
  });};
  dialog.oncancel=e=>{if(saving)e.preventDefault();};
  el("assign-start").onchange=()=>{
    const start=Date.parse(el("assign-start").value+":00+09:00");
    const t=entry(editor?.id)||boxTask(el("assign-source").value);
    if(Number.isFinite(start)&&t)el("assign-end").value=local(new Date(start+duration(t)));
  };
  el("assign-source").onchange=pick;el("assign-unscheduled").onchange=times;
  document.addEventListener("click",e=>{
    const b=e.target.closest("[data-work-action],[data-person]");if(!b||saving)return;
    if(b.dataset.person){open({mode:"request",person:b.dataset.person});return;}
    const {workAction:action,workId:id}=b.dataset;
    if(action==="box"){const t=entry(id);closeEdit();run(()=>move(t,null));}
    else if(action==="accept"){const r=requests.find(x=>x.id===id);run(async()=>{await decision(action,r,crypto.randomUUID());await reload();status("受け渡しが確定しました。");});}
    else open({mode:action,id});
  });
  if(onDashboard)return {open,refresh};
  el("person-query").oninput=renderPeople;
  function clear(){drag=null;over?.classList.remove("work-over");over=null;document.body.classList.remove("work-dragging");}
  function target(e){
    if(!drag||saving)return null;
    const node=e.target.closest("[data-person],[data-ct-slot],#work-box,[data-drop-day],.cal-month-slot,.cal-date[data-date]");
    if(!node)return null;
    if(node.matches("[data-person],[data-ct-slot],#work-box")&&(!isTask(drag)||!ready))return null;
    if(node.dataset.ctPerson&&node.dataset.ctPerson!==mine()&&!people.some(p=>p.id===node.dataset.ctPerson))return null;
    return node;
  }
  document.addEventListener("dragstart",e=>{
    const node=e.target.closest('[draggable="true"]');
    if(!node||embed||saving||e.target.closest("a,input,[data-work-action]"))return;
    const t=entry(node.dataset.boxTask||node.dataset.calEventId||node.dataset.ctEvent);
    if(!movable(t))return;
    drag=t;e.dataTransfer.effectAllowed="move";e.dataTransfer.setData("text/plain",t.id);document.body.classList.add("work-dragging");
  });
  document.addEventListener("dragover",e=>{const node=target(e);if(over!==node){over?.classList.remove("work-over");over=node;node?.classList.add("work-over");}if(node)e.preventDefault();});
  document.addEventListener("dragend",clear);
  document.addEventListener("drop",e=>{
    const node=target(e),t=drag;clear();if(!node)return;e.preventDefault();
    const person=node.dataset.person||node.dataset.ctPerson;
    const date=node.dataset.ctDate||node.dataset.dropDay||node.dataset.date;
    const hour=node.dataset.ctSlot?({am:9,pm:13,evening:18})[node.dataset.ctSlot]:node.dataset.dropHour;
    if(person&&person!==mine())open({mode:"request",id:t.id,person,day:date,hour});
    else if(node.id==="work-box")run(()=>move(t,null));
    else if(date){const clock=hour!=null?pad(hour)+":00":bounds(t).start?hm(bounds(t).start):"09:00",start=at(date,clock);
      run(()=>move(t,{startsAt:start,endsAt:new Date(Date.parse(start)+duration(t)).toISOString()}));}
  });
  return {open,mark,refresh,editActions};
}};

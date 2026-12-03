// Calendar and home use the same editor and member list.
window.CalendarTaskScopes = {
  dueLabel(due,today=new Date(Date.now()+9*3600000).toISOString().slice(0,10)){
    if(due<today)return "期限超過 "+due;
    if(due===today)return "今日期限";
    return "期限 "+due;
  },
  mount(root, api, {onChange = async () => {}} = {}) {
  const mine = root.querySelector("[data-own-tasks]");
  const members = root.querySelector("[data-member-tasks]");
  const rows = members.querySelector("[data-member-rows]");
  const status = members.querySelector("[data-member-status]");
  const more = members.querySelector("[data-member-more]");
  const filter = members.querySelector("[data-member-filter]");
  const scopeButtons = root.querySelectorAll("[data-task-scope]");
  const states = {todo:"未着手",doing:"対応中",done:"完了"};
  const options = Object.entries(states).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join("");
  const time = new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
  const tasks = new Map(), ownTasks = new Map(), people = new Map();
  const selected = new Set();
  let generation=0, offset=0, rosterReady=false, rosterRequest, busy=false;
  const own = () => members.hidden;
  const source = () => own() ? ownTasks : tasks;
  const editable = (t, isMine=own()) => t && !t.needsAccept && (isMine || t.canEdit);

  const toolbar = document.createElement("div"), message = document.createElement("p");
  toolbar.className="task-list-tools";
  toolbar.hidden=true;
  toolbar.innerHTML='<b data-count></b><label>状態 <select aria-label="変更先の状態">'+options+'</select></label>'+
    '<button type="button" data-apply>まとめて更新</button><button type="button" data-remove>まとめて削除</button>'+
    '<button type="button" data-clear>選択解除</button>';
  toolbar.querySelector("select").value="doing";
  message.className="task-list-feedback";message.setAttribute("role","status");
  root.querySelector(".task-scope-bar").after(toolbar,message);

  const dialog = document.createElement("dialog");
  dialog.className="task-list-editor";
  dialog.setAttribute("aria-label","タスクを編集");
  dialog.innerHTML='<form><h3>タスクを編集</h3><label>タスク名<input name="title" required maxlength="200"></label>'+
    '<label>期限<input type="date" name="due"></label><label>状態<select name="status">'+options+'</select></label>'+
    '<label hidden>完了した内容<input name="result" maxlength="1000"></label><p role="status"></p>'+
    '<div><button type="button" data-close>キャンセル</button><button type="submit">保存</button></div></form>';
  root.append(dialog);
  const form=dialog.querySelector("form"), fields=form.elements;
  let editing=null, editingMine=false, editorReload;
  function resultField() {
    const required=editing?.requestedByOther && editing.status!=="done" && fields.status.value==="done";
    fields.result.required=!!required;fields.result.parentElement.hidden=!required;
  }
  fields.status.onchange=resultField;
  function edit(task,isMine=own(),after=onChange) {
    if(busy || !editable(task,isMine))return;
    editing=task;editingMine=isMine;editorReload=after;
    fields.title.value=task.title;fields.due.value=task.due_on || "";
    fields.status.value=task.status;fields.result.value="";
    // For an accepted assignment, its recipient reports progress and completion.
    fields.title.readOnly=fields.due.disabled=!task.canEdit || !!task.requestedByOther;
    form.querySelector("p").textContent="";resultField();dialog.showModal();
    (fields.title.readOnly ? fields.status : fields.title).focus();
  }
  dialog.querySelector("[data-close]").onclick=()=>dialog.close();
  dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
  form.onsubmit=async e=>{
    e.preventDefault();if(busy || !editing)return;
    const change={};
    if(!fields.title.readOnly && fields.title.value.trim()!==editing.title)change.title=fields.title.value.trim();
    if(!fields.due.disabled && fields.due.value!==(editing.due_on||""))change.dueOn=fields.due.value||null;
    if(fields.status.value!==editing.status)change.status=fields.status.value;
    if(fields.result.required)change.result=fields.result.value.trim();
    if(change.title==="" || (fields.result.required && !change.result)){
      form.querySelector("p").textContent=change.title===""?"タスク名を入力してください。":"完了した内容を入力してください。";return;
    }
    if(!Object.keys(change).length){dialog.close();return;}
    setBusy(true);form.inert=true;
    try {
      await update(editing,change);
      dialog.close();
      if(!editingMine)await reloadMembers();
      await editorReload();
      message.textContent="タスクを更新しました。";
    } catch(error) {
      form.querySelector("p").textContent=error.hint||error.message;
      if(error.status===409){
        if(!editingMine)await reloadMembers();
        await editorReload();
      }
    }
    finally {form.inert=false;setBusy(false);}
  };
  function update(t,changes) {
    return api.updateTask({id:t.id,action:"editFromList",expectedUpdatedAt:t.updated_at,...changes});
  }
  function remove(t) {
    return api.api("/api/tasks?"+new URLSearchParams({id:t.id,action:"deleteFromList",expectedUpdatedAt:t.updated_at}),{method:"DELETE"});
  }
  function setBusy(value) {
    busy=value;filter.disabled=value;more.disabled=value;
    for(const button of scopeButtons)button.disabled=value;
    sync();
  }
  function sync() {
    const list=source();
    for(const id of selected)if(!editable(list.get(id)))selected.delete(id);
    const active=[...selected].map(id=>list.get(id));
    toolbar.hidden=!active.length;
    toolbar.querySelector("[data-count]").textContent=active.length+"件選択中";
    for(const control of toolbar.querySelectorAll("select,button"))control.disabled=busy;
    const del=toolbar.querySelector("[data-remove]");
    del.disabled=busy||active.some(t=>!t.canEdit);
    del.title=del.disabled?"削除できるタスクだけを選択してください":"";
    for(const box of root.querySelectorAll("[data-task-pick]")){
      const current=box.closest("[data-member-tasks]") ? tasks : ownTasks;
      box.checked=current===list&&selected.has(box.value);
      box.disabled=busy||!editable(current.get(box.value),current===ownTasks);
      box.closest("[data-manage-task]")?.classList.toggle("task-picked",box.checked);
    }
  }
  toolbar.querySelector("[data-clear]").onclick=()=>{selected.clear();sync();};
  async function bulk(deleting) {
    if(busy||!selected.size)return;
    const chosen=[...selected].map(id=>source().get(id)).filter(t=>editable(t));
    if(!chosen.length){sync();return;}
    if(deleting && (chosen.some(t=>!t.canEdit)||!confirm(chosen.length+"件のタスクを削除します。よろしいですか？")))return;
    const next=toolbar.querySelector("select").value;
    let result;
    if(!deleting && next==="done" && chosen.some(t=>t.requestedByOther && t.status!=="done")){
      result=prompt("選択した依頼タスクの依頼者に共有する完了内容を入力してください。")?.trim();
      if(!result)return;
    }
    setBusy(true);message.textContent="処理中…";
    const failures=[];let count=0,unchanged=0;
    try {
      for(const t of chosen) {
        try {
          if(deleting){await remove(t);count++;}
          else if(t.status!==next){await update(t,{status:next,...(result&&t.requestedByOther&&{result})});count++;}
          else unchanged++;
          selected.delete(t.id);
        } catch(error){failures.push(t.title+"（"+(error.hint||error.message)+"）");}
      }
      if(!own())await reloadMembers();
      await onChange();
      message.textContent=count+"件を"+(deleting?"削除":"更新")+"しました。"+
        (unchanged?"変更不要 "+unchanged+"件。":"")+(failures.length?"失敗 "+failures.length+"件："+failures.join("、"):"");
    } finally {setBusy(false);}
  }
  toolbar.querySelector("[data-apply]").onclick=()=>bulk(false);
  toolbar.querySelector("[data-remove]").onclick=()=>bulk(true);
  root.addEventListener("change",e=>{
    if(!e.target.matches("[data-task-pick]")||busy)return;
    if(e.target.checked)selected.add(e.target.value);else selected.delete(e.target.value);
    message.textContent="";sync();
  });
  root.addEventListener("click",e=>{
    const row=e.target.closest("[data-manage-task]");
    if(!row || (e.target.closest("input,button,label,a")&&!e.target.closest("[data-edit-task]")))return;
    edit(source().get(row.dataset.manageTask));
  });

  function render() {
    const groups=new Map();
    for(const t of tasks.values()){
      const person=t.assignee;
      people.set(person.id,person.display_name||"担当者");
      if(!groups.has(person.id))groups.set(person.id,[]);
      groups.get(person.id).push(t);
    }
    rows.replaceChildren();
    for(const [id,items] of [...groups].sort(([a],[b])=>people.get(a).localeCompare(people.get(b),"ja"))){
      const heading=document.createElement("h3"),list=document.createElement("ul");
      heading.textContent=people.get(id);
      for(const task of items) {
        const item=document.createElement("li"),title=document.createElement(task.canEdit?"button":"strong"),detail=document.createElement("small");
        item.dataset.manageTask=task.id;
        if(task.canEdit){
          const check=document.createElement("input");
          check.type="checkbox";check.dataset.taskPick="";check.value=task.id;
          check.setAttribute("aria-label",task.title+"を選択");item.append(check);
          title.type="button";title.dataset.editTask="";
        }
        title.textContent=task.title;
        detail.textContent=[states[task.status],task.planned_starts_at?time.format(new Date(task.planned_starts_at)):"予定未定",
          task.due_on&&CalendarTaskScopes.dueLabel(task.due_on),!task.canEdit&&"閲覧のみ"].filter(Boolean).join(" ／ ");
        item.append(title,detail);list.append(item);
      }
      rows.append(heading,list);
    }
    renderOptions();sync();
  }
  function renderOptions(){
    const value=filter.value;
    filter.replaceChildren(new Option("全メンバー",""));
    for(const [id,name] of [...people].sort((a,b)=>a[1].localeCompare(b[1],"ja")))filter.add(new Option(name,id));
    filter.value=value;
  }
  async function loadPeople(){
    if(rosterReady || rosterRequest)return;
    rosterRequest=(async()=>{
      for(let start=0;;start+=100){
        const data=await api.api("/api/tasks/handoffs?view=people&offset="+start);
        for(const p of data.rows)people.set(p.id,p.display_name||"担当者");
        if(!data.more)break;
      }
      rosterReady=true;
    })();
    try{await rosterRequest;}catch{/* Task rows also supply their visible assignees. */}
    finally{rosterRequest=null;renderOptions();}
  }
  async function load(reset,pages=1) {
    const seq=++generation,person=filter.value;
    if(reset){offset=0;tasks.clear();rows.replaceChildren();}
    more.hidden=true;status.textContent="メンバーのタスクを読み込み中…";
    try {
      let data;
      do {
        const params=new URLSearchParams({scope:"members",offset});
        if(person)params.set("assigneeId",person);
        data=await api.api("/api/tasks?"+params);
        if(seq!==generation)return;
        for(const t of data.tasks)tasks.set(t.id,t);
        offset+=data.tasks.length;
      }while(data.more && --pages>0);
      render();status.textContent=tasks.size?"":"閲覧できる未完了タスクはありません。";
      more.textContent="続きを表示";more.hidden=!data.more;
    }catch{
      if(seq!==generation)return;
      status.textContent="メンバーのタスクを取得できませんでした。";more.textContent="再読み込み";more.hidden=false;
    }
  }
  function reloadMembers(){return load(true,Math.max(1,Math.ceil(offset/100)));}
  for(const button of scopeButtons)button.onclick=()=>{
    const showMembers=button.dataset.taskScope==="members";
    if(busy||mine.hidden===showMembers)return;
    for(const b of scopeButtons)b.setAttribute("aria-pressed",String(b===button));
    selected.clear();message.textContent="";
    mine.hidden=showMembers;members.hidden=!showMembers;sync();
    if(showMembers){loadPeople();load(true);}else ++generation;
  };
  filter.onchange=()=>{selected.clear();message.textContent="";sync();load(true);};
  more.onclick=()=>{loadPeople();load(false);};
  return {edit,remove,setOwn(items){ownTasks.clear();for(const t of items)ownTasks.set(t.id,t);sync();},
    refresh(){if(!members.hidden&&!busy)return reloadMembers();}};
}};

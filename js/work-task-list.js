/* Shared by the authenticated home and calendar. Row versions are opaque PostgreSQL timestamps. */
window.GWWorkTasks = (() => {
  const path="/api/tasks/worklist";
  const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
  const today=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo"}).format(new Date());
  const time=v=>new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(v));
  const local=v=>v?new Date(Date.parse(v)+9*3600000).toISOString().slice(0,16):"";
  const dueLabel=t=>t.due?(t.due<today()&&t.status!=="done"?"期限超過 ":"期限 ")+t.due.slice(5).replace("-","/"):"期限なし";
  function mount(root,{api,me,myName="自分",onChange,formal,openWeek,gridFrame,overview}){
    if(!root||!me)return null;
    root.innerHTML=`<div class="wt-heading"><h2>タスク一覧</h2><span data-total></span></div>
      <form data-add><label>タスク名<input name="title" maxlength="200" placeholder="やることを入力" required></label><label>担当者<select name="owner"></select></label><label>期限（任意）<input name="due" type="date"></label><button class="primary">追加</button></form>
      <p data-preset hidden><span></span> <button type="button" data-clear-preset>予定枠を外す</button></p>
      <div class="wt-tools"><div data-tabs role="group" aria-label="タスクの絞り込み"></div><label>担当者 <select data-filter aria-label="担当者で絞り込み"></select></label></div>
      <div data-bulk hidden><b data-chosen></b><select data-assign aria-label="選択したタスクの担当者"></select><button data-bulk-done>まとめて完了</button><button data-bulk-remove>削除</button><button data-clear>選択解除</button></div>
      <p data-feedback role="status"></p><button type="button" data-undo hidden>削除を元に戻す</button><ul data-rows></ul>
      <div class="wt-sync"><strong>Slack同期</strong><span data-sync-state></span><button data-sync>今すぐ同期</button></div>`;
    const q=s=>root.querySelector(s),form=q("[data-add]"),f=form.elements,rows=q("[data-rows]");
    const selected=new Set(),people=new Map([[me,myName]]),lists={open:[],done:[]};
    let tab="mine",person="",metric="",expanded="",editing="",readonly=false,busy=false,loaded=false,generation=0,undo=[],todayPlans=null,createKey=null,preset=null;
    const group=()=>tab==="done"?"done":"open";
    const get=id=>[...lists.open,...lists.done].find(t=>t.id===id);
    const say=msg=>{q("[data-feedback]").textContent=msg||"";};
    const controls=(v,empty="")=>(empty?'<option value="">'+esc(empty)+'</option>':"")+[...people].map(([id,name])=>
      '<option value="'+esc(id)+'"'+(id===v?' selected':'')+'>'+esc(id===me?"自分":name)+'</option>').join("");
    const persist=(t,action,data={})=>api.api(path,{method:"POST",body:{action,id:t.id,version:t.version,...data},invalidates:["home:","tasks:","schedule:","nippo:"]});
    const terms={mine:"自分",all:"すべて",slack:"Slack",done:"完了"};
    const matches=(t,key)=>key==="due"?t.due===today():key==="late"?t.due&&t.due<today():key==="doing"?t.status==="doing":true;
    const visible=()=>lists[group()].filter(t=>(tab!=="mine"||t.owner===me)&&(tab!=="slack"||t.slack)&&(!person||t.owner===person)&&matches(t,metric));
    const extra=t=>{
      const date=t.start?local(t.start):today()+"T09:00";
      const end=t.end?local(t.end):today()+"T09:10";
      return `<div class="wt-extra"><label>期限<input type="date" data-due value="${esc(t.due)}"></label><label>メモ（任意）<textarea maxlength="2000" data-note>${esc(t.note)}</textarea></label>
       <button type="button" data-act="save">期限・メモを保存</button>
       ${t.status!=="done"?`<details data-plan-form><summary>日程を設定</summary><label>開始（日本時間）<input type="datetime-local" data-start value="${esc(date)}"></label>
       <label>終了（日本時間）<input type="datetime-local" data-end value="${esc(end)}"></label><button data-act="plan">予定に登録</button>
       ${t.start?'<button data-act="unplan">予定を外す</button>':''}</details>
       <button data-act="doing">${t.status==="doing"?"未着手に戻す":"対応中にする"}</button>`:""}
       ${t.canHandoff?'<button type="button" data-act="formal">正式な引継ぎ</button>':""}<button data-act="remove">削除</button></div>`;
    };
    function metrics(){
      if(!overview)return;
      const own=lists.open.filter(t=>t.owner===me);
      overview.innerHTML=[["week","自分の今日の予定",todayPlans],["due","今日期限",loaded?own.filter(t=>matches(t,"due")).length:null],
        ["late","期限超過",loaded?own.filter(t=>matches(t,"late")).length:null],["doing","対応中",loaded?own.filter(t=>matches(t,"doing")).length:null]]
        .map(([k,title,n])=>'<button type="button" data-key="'+k+'" aria-pressed="'+(metric===k)+'">'+title+' <b>'+(n==null?"—":n+"件")+'</b></button>').join("");
    }
    function bulk(){
      q("[data-bulk]").hidden=!selected.size;q("[data-chosen]").textContent=selected.size+"件選択";
      q("[data-assign]").innerHTML=controls("","担当者を変更");q("[data-assign]").disabled=tab==="done"||[...selected].some(id=>!get(id)?.canAssign);
      q("[data-bulk-done]").textContent=tab==="done"?"未完了に戻す":"まとめて完了";q("[data-undo]").hidden=!undo.length;
    }
    function render(){
      metrics();const items=visible(),ids=new Set(items.map(t=>t.id));
      for(const id of selected)if(!ids.has(id))selected.delete(id);
      q("[data-total]").textContent=loaded?(tab==="done"?"完了 ":"未完了 ")+items.length+"件":"";
      q("[data-tabs]").innerHTML=["all","mine","slack","done"].map(k=>'<button type="button" data-tab="'+k+'" aria-pressed="'+(tab===k)+'">'+terms[k]+'</button>').join("");
      q("[data-filter]").innerHTML=controls(tab==="mine"?me:person,"全メンバー");q("[data-filter]").disabled=tab==="mine";
      const owner=f.owner.value||me;f.owner.innerHTML=controls(owner);f.title.disabled=f.owner.disabled=f.due.disabled=form.querySelector("button").disabled=readonly;
      bulk();rows.innerHTML=items.map(t=>{
        const lock=t.locked||(!t.canEdit?"閲覧のみ":""),can=t.canEdit&&!readonly;
        return `<li data-id="${esc(t.id)}"><input type="checkbox" data-pick aria-label="${esc(t.title)}を選択" ${can?"":"disabled"} ${selected.has(t.id)?"checked":""}>
        <div class="wt-body">${editing===t.id?`<input data-title aria-label="タスク名を編集" maxlength="200" value="${esc(t.title)}">`:`<button class="wt-title" data-act="edit" ${can?'':'disabled'}>${esc(t.title)}</button>`}
        <div class="wt-meta">${t.link?`<a href="${esc(t.link)}" target="_blank" rel="noopener noreferrer">Slack 原文</a>`:t.slack?"Slack":"手入力"}
        <button data-act="due" ${can?"":"disabled"} class="${t.due&&t.due<today()&&t.status!=="done"?"wt-late":""}">${esc(dueLabel(t))}</button>
        ${t.status==="doing"?"対応中":""} ${t.created&&local(t.created).slice(0,10)<today()&&t.status!=="done"?"前日から継続":""}
        ${t.start?`<button data-act="schedule" ${can?"":"disabled"}>${esc(time(t.start))}–${esc(local(t.end).slice(-5))}</button>`:""}
        ${esc(lock)}${t.locked==='従来の依頼の受諾待ち'?' <a href="/tasks.html#task-'+esc(t.id)+'">依頼を確認</a>':''}</div></div>
        <select data-owner aria-label="${esc(t.title)}の担当者" ${can&&t.canAssign?"":"disabled"}>${t.owner?controls(t.owner):controls("","未割り当て")}</select>
        <button data-act="finish" ${can?"":"disabled"}>${t.status==="done"?"未完了に戻す":"完了"}</button><button data-act="more" ${can?"":"disabled"} aria-expanded="${expanded===t.id}">その他</button>
        ${can&&t.status!=="done"?'<span data-grip title="時間枠にドラッグ" aria-hidden="true">⠿</span>':""}
        ${expanded===t.id&&can?extra(t):""}</li>`;
      }).join("")||'<li class="wt-empty">'+(loaded?"該当するタスクはありません。":"読み込み中…")+'</li>';
    }
    async function load(){
      const seq=++generation,key=group(),all=[];let offset=0;
      try{
        for(;;){
          const p=await api.api(path+"?done="+(key==="done"?1:0)+"&offset="+offset);
          if(seq!==generation)return;
          all.push(...p.tasks);readonly=!!p.readonly;
          if(!p.more)break;
          if(p.next<=offset)throw Error("続きのタスクを取得できませんでした。");
          offset=p.next;
        }
        for(const t of all)if(t.owner&&!people.has(t.owner))people.set(t.owner,t.name);
        lists[key]=all;loaded=true;render();
        if(readonly&&!q("[data-feedback]").textContent)say("このプレビューは本番データの閲覧専用です。");
      }catch(e){if(seq===generation){say(e.hint||"タスクを取得できませんでした。");q("[data-total]").innerHTML='<button type="button" data-reload>再読み込み</button>';}}
    }
    async function roster(){
      try{for(let start=0;;start+=100){const p=await api.api("/api/tasks/handoffs?view=people&offset="+start);
        for(const e of p.rows)people.set(e.id,e.display_name);if(!p.more)break;}if(!busy&&!editing)render();}
      catch{say("社員名簿を取得できませんでした。");}
    }
    async function syncState(){try{const r=await api.api(path+"?view=sync"),s=r.state;
      q("[data-sync-state]").textContent=(s.last_success?"最終成功 "+time(s.last_success):"最終成功の記録なし")+
        (s.last_error?" ／ "+s.last_error:!r.available?" ／ 初期設定待ち":"");
      q("[data-sync]").disabled=r.readonly||!r.available;
    }catch{q("[data-sync-state]").textContent="同期状況を取得できませんでした。";}}
    async function run(fn){
      if(busy)return;busy=true;root.inert=true;
      try{await fn();}catch(e){await load();say(e.hint||e.message||"変更を保存できませんでした。");}
      finally{busy=false;root.inert=false;}
    }
    const updated=async()=>{await load();await onChange?.();};
    async function batch(ids,action,data={}){
      const failed=[],removed=[];let count=0;
      for(const id of ids){
        const t=get(id);if(!t)continue;
        try{const r=await persist(t,action,data);selected.delete(id);count++;if(action==="remove")removed.push({id,version:r.version});}
        catch(e){failed.push(t.title+"（"+(e.hint||"更新失敗")+"）");}
      }
      if(removed.length)undo=removed;expanded="";await updated();
      say(count+"件を"+({assign:"振り分けました。",status:"更新しました。",remove:"削除しました。",edit:"保存しました。",plan:"日程変更しました。"}[action]||"更新しました。")+(failed.length?" 未更新 "+failed.join("、"):""));
    }
    form.onsubmit=e=>{e.preventDefault();if(readonly||busy||!f.title.value.trim())return;
      const args={title:f.title.value.trim(),owner:f.owner.value||me,due:f.due.value||null};
      if(preset){args.start=preset.start+":00+09:00";args.end=preset.end+":00+09:00";}
      const key=JSON.stringify(args);if(createKey?.key!==key)createKey={key,id:crypto.randomUUID()};
      run(async()=>{await persist({id:createKey.id},"create",args);createKey=null;preset=null;q("[data-preset]").hidden=true;form.reset();f.owner.value=me;tab=args.owner===me?"mine":"all";person=metric="";
        await updated();say("「"+args.title+"」を追加しました。");requestAnimationFrame(()=>f.title.focus());});};
    function filter(k){tab=k;person=metric=expanded=editing="";selected.clear();render();load();}
    q("[data-filter]").onchange=e=>{person=e.target.value;expanded=editing="";selected.clear();render();};
    q("[data-assign]").onchange=e=>{const to=e.target.value;if(to)run(()=>batch([...selected],"assign",{owner:to}));};
    function titleSave(input,cancel=false){
      if(!editing||!input)return;const id=editing,t=get(id);editing="";const title=input.value.trim();
      if(cancel||!title||!t||title===t.title){render();return;}
      run(()=>batch([id],"edit",{title}));
    }
    rows.onkeydown=e=>{if(e.target.matches("[data-title]")&&!e.isComposing&&(e.key==="Enter"||e.key==="Escape")){e.preventDefault();titleSave(e.target,e.key==="Escape");}};
    rows.onfocusout=e=>{if(e.target.matches("[data-title]")&&!busy)titleSave(e.target);};
    rows.onchange=e=>{const t=get(e.target.closest("[data-id]")?.dataset.id);if(!t)return;
      if(e.target.matches("[data-due]")){const li=e.target.closest("[data-id]"),due=e.target.value||null;return run(()=>batch([t.id],"edit",{due,note:li.querySelector("[data-note]").value}));}
      if(e.target.matches("[data-pick]")){if(e.target.checked)selected.add(t.id);else selected.delete(t.id);bulk();}
      if(e.target.matches("[data-owner]")){const to=e.target.value;run(()=>batch([t.id],"assign",{owner:to}));}};
    root.onclick=e=>{
      const b=e.target.closest("button");if(!b||busy)return;
      if(b.hasAttribute("data-reload")){say("");return load();}
      if(b.dataset.tab)return filter(b.dataset.tab);
      if(b.hasAttribute("data-clear-preset")){preset=null;q("[data-preset]").hidden=true;return;}
      if(b.hasAttribute("data-clear")){selected.clear();return render();}
      if(b.hasAttribute("data-bulk-done"))return run(()=>batch([...selected],"status",{status:tab==="done"?"todo":"done"}));
      if(b.hasAttribute("data-bulk-remove"))return run(()=>batch([...selected],"remove"));
      if(b.hasAttribute("data-undo"))return run(async()=>{const failed=[];for(const t of undo)try{await persist(t,"restore");}catch{failed.push(t);}
        const n=undo.length-failed.length;undo=failed;await updated();say(n+"件を戻しました。"+(failed.length?" 元に戻せなかったタスクがあります。":""));});
      if(b.hasAttribute("data-sync"))return run(async()=>{try{const r=await api.api(path,{method:"POST",body:{action:"sync"}});await load();
        say(r.busy?"同期中です。":r.added+"件を追加しました。"+(r.more?"残りの依頼は次の同期で処理します。":""));}finally{await syncState();}});
      const li=b.closest("[data-id]"),t=get(li?.dataset.id);if(!t||!b.dataset.act)return;
      switch(b.dataset.act){
        case "edit":editing=t.id;render();q("[data-title]").focus();q("[data-title]").select();break;
        case "more":expanded=expanded===t.id?"":t.id;render();break;
        case "due":expanded=t.id;render();q("[data-due]").focus();break;
        case "schedule":expanded=t.id;render();q("[data-plan-form]").open=true;q("[data-start]").focus();break;
        case "formal":formal?.(t.id);break;
        case "save":run(()=>batch([t.id],"edit",{due:li.querySelector("[data-due]").value||null,note:li.querySelector("[data-note]").value}));break;
        case "unplan":run(()=>batch([t.id],"plan",{start:null,end:null}));break;
        case "plan":{const a=li.querySelector("[data-start]").value,z=li.querySelector("[data-end]").value;
          if(!a||!z||z<=a){say("終了は開始より後の時刻を入力してください。");return;}
          run(()=>batch([t.id],"plan",{start:a+":00+09:00",end:z+":00+09:00"}));break;}
        case "finish":run(()=>batch([t.id],"status",{status:t.status==="done"?"todo":"done"}));break;
        case "doing":run(()=>batch([t.id],"status",{status:t.status==="doing"?"todo":"doing"}));break;
        case "remove":run(()=>batch([t.id],"remove"));break;
      }
    };
    if(overview)overview.onclick=e=>{const key=e.target.closest("[data-key]")?.dataset.key;if(!key)return;
      if(key==="week"){openWeek?.(true);return;}tab="mine";person="";metric=metric===key?"":key;selected.clear();render();load();root.scrollIntoView({block:"nearest"});};
    function destination(x,y){
      let el=document.elementFromPoint(x,y);
      if(el&&el===gridFrame?.()){const r=el.getBoundingClientRect();el=el.contentDocument?.elementFromPoint(x-r.left,y-r.top);}
      let cell=el?.closest("[data-drop-day],[data-ct-slot]");
      if(!cell&&el?.closest("td"))cell=el.closest("td").querySelector("[data-ct-slot]");
      return cell;
    }
    let drag=null;
    rows.onpointerdown=e=>{if(e.button!==0||!e.isPrimary||busy||readonly||!e.target.closest("[data-grip],.wt-title")||
        (e.pointerType==="touch"&&!e.target.closest("[data-grip]")))return;
      const t=get(e.target.closest("[data-id]")?.dataset.id);if(!t?.canEdit||t.status==="done")return;
      drag={x:e.clientX,y:e.clientY,id:e.pointerId,t,source:e.target,active:false,cell:null};};
    function moving(e){
      if(!drag||drag.id!==e.pointerId)return;
      if(!drag.active){if(Math.hypot(drag.x-e.clientX,drag.y-e.clientY)<6)return;
        drag.active=true;drag.source.setPointerCapture(e.pointerId);openWeek?.(false);}
      e.preventDefault();const cell=destination(e.clientX,e.clientY);
      if(cell!==drag.cell){drag.cell?.classList.remove("wt-drop");cell?.classList.add("wt-drop");drag.cell=cell;}
      if(e.clientY<40)window.scrollBy(0,-24);else if(e.clientY>innerHeight-40)window.scrollBy(0,24);
    }
    document.addEventListener("pointermove",moving,{passive:false});
    function ended(e){
      if(!drag||drag.id!==e.pointerId)return;
      const g=drag;drag=null;g.cell?.classList.remove("wt-drop");if(!g.active||e.type==="pointercancel")return;
      const stopClick=event=>{event.preventDefault();event.stopImmediatePropagation();};document.addEventListener("click",stopClick,true);
      setTimeout(()=>document.removeEventListener("click",stopClick,true),0);
      const c=destination(e.clientX,e.clientY);if(!c)return;
      const date=c.dataset.dropDay||c.dataset.ctDate,owner=c.dataset.ctPerson||g.t.owner;
      if(owner!==g.t.owner&&!g.t.canAssign){say("このタスクの担当者は変更できません。");return;}
      const hour=Number(c.dataset.dropHour??({am:9,pm:13,evening:18}[c.dataset.ctSlot]||9));
      const start=date+"T"+String(hour).padStart(2,"0")+":00:00+09:00",end=new Date(Date.parse(start)+600000).toISOString();
      run(()=>batch([g.t.id],"plan",{start,end,owner}));
    }
    document.addEventListener("pointerup",ended);document.addEventListener("pointercancel",ended);
    render();load();roster();syncState();
    return {refresh:load,destroy(){
      generation++;document.removeEventListener("pointermove",moving);document.removeEventListener("pointerup",ended);document.removeEventListener("pointercancel",ended);
    },setTodayCount(n){todayPlans=n;metrics();},focus(owner,slot){
      preset=slot||null;q("[data-preset]").hidden=!preset;if(preset)q("[data-preset] span").textContent="登録する予定　"+preset.start.replace("T"," ")+"–"+preset.end.slice(-5)+"（日本時間）";
      if(owner&&!people.has(owner)){roster().then(()=>{if(people.has(owner))f.owner.value=owner;});}else if(owner)f.owner.value=owner;
      root.scrollIntoView({block:"center"});f.title.focus();
    }};
  }
  return {mount};
})();

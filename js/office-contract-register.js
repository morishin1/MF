(async function () {
  "use strict";
  const ctx=await KPLayout.init({active:"contract_reviews",access:"officeHr"});
  if(!ctx) return;
  document.getElementById("join-leave-checklist").hidden=false;
  const $=id=>document.getElementById("cr-"+id), endpoint="/api/office/contract-register";
  const categories={renewal:"雇用更新・条件変更",promotion:"正社員登用",original:"現契約の原本照合",onboarding:"入社",parttime:"アルバイト",return:"復職",corporation:"法人委託",contractor:"業務委託",ses:"自社雇用SES",offboarding:"退職手続き"};
  const renewals={unknown:"未定",yes:"更新あり",no:"更新なし",na:"対象外"};
  const states={new:"未着手",checking:"確認中",sent:"署名待ち",signed:"締結済み",done:"確認完了"};
  const views={all:"全員",action:"優先確認",overdue:"期限超過",today:"本日期日",sent:"署名待ち",missing:"期日未設定",hr:"HR同意済み",onboarding:"入社チェック",closed:"完了",archived:"削除済み"};
  const params=new URLSearchParams(location.search),initial=params.get("view");
  const employeeId=params.get("employeeId"),applicantId=params.get("applicantId");
  let scopedHire=initial==="onboarding" && Boolean(employeeId||applicantId), openHire=scopedHire;
  let view=Object.hasOwn(views,initial)?initial:"all", data, selected=null, busy=false, dirty=false, confirming=null, seq=0;
  const picked=new Map();
  let visibleRows=[], bulk=null;
  const agreementDate=new Intl.DateTimeFormat("ja-JP",{year:"numeric",month:"2-digit",day:"2-digit",timeZone:"Asia/Tokyo"});
  const option=(v,s)=>new Option(s,v);
  for(const [v,s] of Object.entries(categories)){ $("category").add(option(v,s)); $("kind").add(option(v,s)); }
  for(const [v,s] of Object.entries(renewals)) $("renew").add(option(v,s));
  for(const [v,s] of Object.entries(renewals)) $("bulk-renew").add(option(v,s));
  for(const [v,s] of Object.entries(states)) if(v!=="signed") $("bulk-state").add(option(v,s));
  const norm=s=>String(s||"").normalize("NFKC").replace(/\s/g,"").toLowerCase();
  const fmt=d=>d?d.replaceAll("-","/"):"—";
  const done=r=>["signed","done"].includes(r.state);
  const onboarding=r=>r && ["onboarding","parttime"].includes(r.category);
  const collected=c=>["requested","guarantor","number","bank"].every(key=>c[key]===true);
  function onboardingCount(r){
    const c=r.onboardingChecks||{};
    return [c.nda,c.privacy,c.orientation,collected(c)].filter(Boolean).length;
  }
  const overdue=r=>!done(r) && r.due_on && r.due_on<data.today;
  const dueToday=r=>!done(r) && r.due_on===data.today;
  function matches(r,v) {
    if(r.archived_at || v==="archived") return !!r.archived_at && v==="archived";
    if(v==="onboarding") return onboarding(r) && (!scopedHire || (r.employee_id ? r.employee_id===employeeId : !!applicantId && r.hr_applicant_id===applicantId));
    return v==="all" || (v==="action" && r.priority && !done(r)) || (v==="overdue" && overdue(r)) || (v==="today" && dueToday(r)) ||
      (v==="sent" && r.state==="sent") || (v==="missing" && !done(r) && !r.due_on) || (v==="hr" && !!r.hr_agreed_at) || (v==="closed" && done(r));
  }
  const personCount=rs=>new Set(rs.map(r=>r.person_key||r.employee_id||r.party_id)).size;
  const days=(a,b)=>Math.round((Date.parse(a)-Date.parse(b))/86400000);
  const notice=d=>d?new Date(Date.parse(d)-30*86400000).toISOString().slice(0,10):null;
  const rank=r=>overdue(r)?0:dueToday(r)?1:r.priority&&!done(r)?2:r.state==="sent"?3:done(r)?5:4;
  const byId=id=>data.rows.find(r=>r.id===id);
  const message=s=>{$("message").textContent=s||"";};
  function node(tag,txt,cls){const n=document.createElement(tag);if(txt!=null)n.textContent=txt;if(cls)n.className=cls;return n;}
  function btn(label,fn,cls){const n=node("button",label,cls);n.type="button";n.addEventListener("click",e=>{e.stopPropagation();fn();});return n;}
  function td(tr,value,cls){const el=node("td",null,cls);if(value instanceof Node)el.append(value);else el.textContent=value;tr.append(el);return el;}
  function portalLink(label) {
    const a=node("a",label,"cr-external");a.href=$("portal").href;a.target="_blank";a.rel="noopener noreferrer";a.addEventListener("click",e=>e.stopPropagation());return a;
  }
  function feedback(text){$("feedback").textContent=text;$("feedback").hidden=!text;}
  function notifyChange(){try{localStorage.setItem("gw_contract_register_updated",String(Date.now()));}catch{}}
  function renderPicked(){
    const all=$("pick-all"),n=picked.size;
    all.disabled=!visibleRows.length;all.checked=n>0 && n===visibleRows.length;all.indeterminate=n>0 && n<visibleRows.length;
    $("bulk-tools").hidden=!n;$("picked").textContent=n+"件選択中";
    $("edit-picked").hidden=view==="archived";$("archive-picked").textContent=view==="archived"?"一覧に戻す":"一覧から削除";
    for(const input of $("body").querySelectorAll("input[data-pick]")){
      input.checked=picked.has(input.dataset.pick);input.closest("tr").classList.toggle("cr-picked",input.checked);
    }
  }
  function rowCheckbox(r){
    const input=node("input");input.type="checkbox";input.dataset.pick=r.id;
    input.setAttribute("aria-label",r.party_name+"「"+r.title+"」を選択");
    input.addEventListener("click",e=>e.stopPropagation());
    input.addEventListener("change",()=>{if(input.checked)picked.set(r.id,r.revision);else picked.delete(r.id);renderPicked();});
    return input;
  }
  $("pick-all").onchange=()=>{
    picked.clear();if($("pick-all").checked)for(const r of visibleRows)picked.set(r.id,r.revision);
    renderPicked();
  };
  $("clear-picked").onclick=()=>{picked.clear();renderPicked();$("pick-all").focus();};
  function bulkFields(){
    const fields={};
    if($("bulk-renew").value)fields.renewal=$("bulk-renew").value;
    if($("bulk-state").value)fields.state=$("bulk-state").value;
    if($("bulk-due-mode").value==="clear")fields.due_on=null;
    if($("bulk-due-mode").value==="set")fields.due_on=$("bulk-date").value;
    return fields;
  }
  function updateBulkForm(){
    if(!bulk)return;
    const edit=bulk.operation==="edit", fields=bulkFields(),setDate=$("bulk-due-mode").value==="set";
    $("bulk-date-label").hidden=!setDate;$("bulk-date").required=edit&&setDate;
    const sent=edit && fields.state==="sent";
    $("bulk-sent-confirm").hidden=!sent;
    let hint="";
    if(!edit)hint=bulk.operation==="archive"?"選んだ行を台帳と期日の集計から外します。本人の署名リンクは解除され、署名済みの控えは残ります。LegalSignでの取り消しは別途行ってください。":
      "保存されている状況と対応期日で台帳に戻します。本人用の署名URLは必要に応じて再登録してください。";
    else if(fields.state==="done")hint="署名が不要で、確認したPDFが登録されている行を完了にできます。";
    else if(["new","checking"].includes(fields.state) && bulk.rows.some(r=>r.state!==fields.state&&(r.state==="sent"||r.preparing||done(r))))hint="状況を戻す行では、署名待ちと本人用の署名URLが解除されます。";
    $("bulk-hint").hidden=!hint;$("bulk-hint").textContent=hint;
    $("bulk-apply").disabled=busy || (edit && (!Object.keys(fields).length || (setDate&&!fields.due_on) || (sent&&!$("bulk-sent-check").checked)));
  }
  function openBulk(operation){
    if(busy||!picked.size)return;
    const rows=visibleRows.filter(r=>picked.has(r.id));
    bulk={operation,rows,items:rows.map(r=>({id:r.id,revision:picked.get(r.id)}))};
    $("bulk-form").reset();$("bulk-fields").hidden=operation!=="edit";
    for(const o of $("bulk-state").options)o.disabled=!data.canFiles&&["sent","done"].includes(o.value);
    $("bulk-title").textContent={edit:"契約を一括更新",archive:"選んだ行を一覧から削除",restore:"選んだ行を一覧に戻す"}[operation];
    $("bulk-apply").textContent=rows.length+"件を"+{edit:"更新する",archive:"削除する",restore:"一覧に戻す"}[operation];
    $("bulk-count").textContent="対象　"+personCount(rows)+"人・"+rows.length+"件";
    $("bulk-names").replaceChildren(...rows.map(r=>node("li",r.party_name+"　"+r.title)));
    $("bulk-count").parentElement.open=false;updateBulkForm();$("bulk").showModal();
    (operation==="edit"?$("bulk-renew"):$("bulk-cancel")).focus();
  }
  $("edit-picked").onclick=()=>openBulk("edit");
  $("archive-picked").onclick=()=>openBulk(view==="archived"?"restore":"archive");
  $("bulk-cancel").onclick=()=>{if(!busy)$("bulk").close();};
  $("bulk").addEventListener("close",()=>{bulk=null;});
  $("bulk").addEventListener("cancel",e=>{if(busy)e.preventDefault();});
  $("bulk-form").oninput=updateBulkForm;
  $("bulk-form").onsubmit=async e=>{
    e.preventDefault();if(!bulk||busy||$("bulk-apply").disabled)return;
    const {items,operation}=bulk,fields=operation==="edit"?bulkFields():{};
    busy=true;$("bulk-apply").disabled=true;$("bulk-cancel").disabled=true;
    let result, errorHint;
    try{
      result=await apiPost({action:"batch",operation,items,fields,confirmed:true});
      picked.clear();notifyChange();
    }catch(error){errorHint=error.hint||error.message||"保存結果を確認できませんでした。";}
    finally{busy=false;$("bulk-cancel").disabled=false;$("bulk").close();}
    await refresh();
    const verb={edit:"更新しました。",archive:"削除しました。「削除済み」から戻せます。",restore:"一覧に戻しました。"}[operation];
    feedback(errorHint||(result.changed?"選択した"+items.length+"件のうち"+result.changed+"件を"+verb:"選んだ契約はすべて指定した内容で登録されています。"));
  };
  let quickAction=null;
  function askRow(r,title,description,label,perform) {
    if(busy)return;
    $("quick-title").textContent=title;$("quick-info").textContent=r.party_name+"　"+r.title+"\n"+description;
    $("quick-ok").textContent=label;quickAction=perform;$("quick").showModal();$("quick-cancel").focus();
  }
  async function changeRow(r,body,success) {
    if(busy)return;busy=true;
    try{await apiPost({id:r.id,revision:r.revision,...body});notifyChange();await load();feedback(success);}
    catch(e){await refresh();feedback(e.hint||e.message||"更新できませんでした。");}
    finally{busy=false;}
  }
  function archiveRow(r) {
    const restore=!!r.archived_at;
    const details=restore?"台帳に戻し、保存済みのステータスと対応期日で集計します。"+(r.state==="sent"?" 本人用の署名URLは再登録できます。":""):
      "台帳と期日の集計から外します。本人の署名待ちは非表示になり、締結済み・確認完了の控えは本人に残ります。"+
      (r.state==="sent"?" LegalSignで送付済みの依頼を取り消す場合は、LegalSignでも操作してください。":"");
    askRow(r,restore?"一覧に戻す":"一覧から削除",details,restore?"一覧に戻す":"削除する",
      ()=>changeRow(r,{action:restore?"restore":"archive",confirmed:true},r.party_name+(restore?" の行を一覧に戻しました。":" の行を削除しました。「削除済み」から戻せます。")));
  }
  function selectState(r,next) {
    if(busy || (r.state===next&&!r.preparing))return;
    if(next==="signed"){openRow(r.id,"proof");message("締結済みPDFを選ぶと、この行を締結済みにできます。");return;}
    if(next==="done"&&!r.fileCount){openRow(r.id,"documents");message("確認したPDFを登録して「確認を完了」を押してください。");return;}
    const submit=()=>changeRow(r,{action:"state",state:next,confirmed:true},r.party_name+" の状況を「"+states[next]+"」に変更しました。");
    if(r.state==="sent" || done(r) || r.preparing || next==="sent" || next==="done"){
      const why=next==="sent"?"この契約相手にLegalSignの署名依頼を送付済みであることを確認してください。":next==="done"?"登録されたPDFの確認を完了します。":
        "台帳の状況を戻します。本人用の署名リンクは解除され、登録済みのPDFは保存されます。";
      askRow(r,"「"+states[next]+"」に変更",why,"変更する",submit);
    }else submit();
  }
  function stateCell(r) {
    if(r.archived_at)return node("span",states[r.state],"cr-state");
    const pick=node("select",null,"cr-inline-state");
    pick.setAttribute("aria-label",r.party_name+" のステータス");
    if(r.preparing){const pending=option("preparing","送付準備中");pending.disabled=true;pick.add(pending);}
    for(const [v,s] of Object.entries(states)){
      const o=option(v,s);
      o.disabled=(v==="done" && r.needs_signature) || (v==="sent" && done(r)) ||
        (!data.canFiles && (r.preparing || done(r) || r.state==="sent" || ["sent","signed","done"].includes(v)));
      pick.add(o);
    }
    const current=r.preparing?"preparing":r.state;
    pick.value=current;pick.disabled=r.preparing && !r.myPreparation;
    pick.addEventListener("click",e=>e.stopPropagation());pick.addEventListener("change",()=>{const next=pick.value;pick.value=current;selectState(r,next);});
    return pick;
  }
  function render(){
    $("filters").replaceChildren(...Object.entries(views).map(([v,label])=>{
      const b=btn(label,()=>{view=v;const u=new URL(location.href);u.searchParams.set("view",v);
        if(v!=="onboarding"){scopedHire=false;u.searchParams.delete("employeeId");u.searchParams.delete("applicantId");}
        history.replaceState(null,"",u);render();});
      b.dataset.view=v;b.setAttribute("aria-pressed",String(v===view));b.append(node("strong",personCount(data.rows.filter(r=>matches(r,v)))+"人"));return b;
    }));
    const q=norm($("search").value), cat=$("category").value;
    const rows=data.rows.filter(r=>matches(r,view) && (!cat||cat===r.category) &&
      (!q || norm(r.party_name+" "+r.title+" "+r.reference).includes(q)))
      .sort((a,b)=>rank(a)-rank(b) || (a.due_on||"9999").localeCompare(b.due_on||"9999") || a.party_name.localeCompare(b.party_name,"ja"));
    visibleRows=rows;const shown=new Map(rows.map(r=>[r.id,r.revision]));
    let changedSelection=false;
    for(const [id,revision] of picked){
      if(shown.get(id)!==revision){if(shown.has(id))changedSelection=true;picked.delete(id);}
    }
    if(changedSelection)feedback("別の担当者が更新した行の選択を解除しました。内容を確認して選び直してください。");
    $("result").textContent=(scopedHire?"選択した対象者　":"")+personCount(rows)+"人・"+rows.length+"件";$("all-hires").hidden=!scopedHire;
    $("body").replaceChildren(...rows.map(r=>{
      const tr=node("tr");tr.addEventListener("click",()=>openRow(r.id));
      const n=btn(r.party_name,()=>openRow(r.id),"cr-name");n.title=r.title;
      const names=node("div",null,"cr-name-actions");names.append(rowCheckbox(r),n);
      const drop=btn(r.archived_at?"復元":"削除",()=>archiveRow(r),"cr-row-control");
      drop.setAttribute("aria-label",r.party_name+(r.archived_at?" を一覧に戻す":" を一覧から削除"));
      drop.disabled=(!data.canFiles && (r.fileCount>0 || r.state==="sent" || r.preparing)) || (r.preparing && !r.myPreparation);names.append(drop);
      td(tr,names);const kind=td(tr,categories[r.category]);
      if(onboarding(r) && !r.archived_at){
        const sheet=node("a","入社チェック "+onboardingCount(r)+"/4","cr-docbtn");
        sheet.href="/office/onboarding-checklist.html?"+new URLSearchParams({case:r.id});
        sheet.addEventListener("click",e=>e.stopPropagation());
        kind.append(node("br"),sheet);
      }
      if(r.hr_agreed_at)kind.append(node("span","HR同意 "+agreementDate.format(new Date(r.hr_agreed_at)),"cr-hr-origin"));
      td(tr,stateCell(r));
      const date=td(tr,node("span",fmt(r.due_on),!r.archived_at&&overdue(r)?"cr-alert":!r.archived_at&&dueToday(r)?"cr-today":""),"cr-datecell");if(!r.due_on)date.textContent="未設定";
      const docs=td(tr,btn(r.fileCount?r.fileCount+"件のPDF":(data.canFiles&&!r.archived_at?"PDFを登録":"未登録"),()=>openRow(r.id,"documents"),"cr-docbtn"));
      if(data.canFiles && (r.hasOfficeLink || (r.needs_signature && !r.archived_at)))docs.append("　",r.hasOfficeLink?btn("LegalSignの書類",()=>openOfficeLink(r),"cr-docbtn"):portalLink("LegalSign"));
      td(tr,fmt(r.period_from),"cr-datecell");td(tr,fmt(r.period_to),"cr-datecell");
      td(tr,r.period_to?days(r.period_to,data.today)+"日":"—");td(tr,fmt(notice(r.period_to)),"cr-datecell");
      td(tr,renewals[r.renewal]);td(tr,r.reference||"—");td(tr,r.note||"—","cr-note-cell").title=r.note;
      return tr;
    }));
    if(!rows.length){
      const tr=node("tr"),emptyHr=view==="hr"&&!q&&!cat;
      td(tr,scopedHire && !q && !cat?"この対象者の入社書類は未登録です。「＋ 対象を追加」から登録できます。":emptyHr?"HRで本人の労働条件への同意が記録されると、ここに表示されます。":"該当する契約はありません。").colSpan=12;$("body").append(tr);
    }
    renderPicked();
    $("date").textContent=fmt(data.today)+" 時点"+(data.preview?"　プレビュー":"");
    $("add").disabled=false;
  }
  async function load(){
    const generation=++seq;
    const next=await API.api(endpoint);
    if(!Array.isArray(next.rows))throw Error("契約台帳を取得できません。");
    if(generation!==seq)return;
    data=next;render();$("retry").hidden=true;
    if(openHire){openHire=false;if(visibleRows.length===1)openRow(visibleRows[0].id,"onboarding");}
  }
  async function refresh(){try{await load();}catch(e){$("result").textContent=e.hint||e.message||"取得できません。";$("retry").hidden=false;}}
  const person=id=>data.people.find(p=>p.id===id);
  function fillPeople(select,manual=false){
    select.replaceChildren(option("",manual?"氏名・法人名で登録":"アカウントを選択"));
    if(manual){
      const seen=new Set();
      for(const r of data.rows.filter(r=>!r.archived_at&&!r.employee_id)){if(!seen.has(r.party_id)){select.add(option("case:"+r.id,r.party_name+"（台帳の対象者）"));seen.add(r.party_id);}}
    }
    for(const p of [...data.people].sort((a,b)=>a.name.localeCompare(b.name,"ja")))select.add(option(p.id,p.name+(p.email?"　"+p.email:"")));
  }
  function setForm(r){
    $("kind").value=r.category;$("due").value=r.due_on||"";$("doc-title").value=r.title;
    $("start").value=r.period_from||"";$("end").value=r.period_to||"";$("ref").value=r.reference||"";$("renew").value=r.renewal;
    $("note").value=r.note||"";$("needs").checked=r.needs_signature;$("priority").checked=r.priority;$("email").value=r.recipient_email||"";
    $("email").placeholder=person(r.employee_id)?.email||"本人・契約先のメールアドレス";const locked=r.preparing||r.state==="sent"||done(r);
    $("kind").disabled=!!(locked || (r.employee_id&&r.fileCount));$("doc-title").disabled=!!locked;$("needs").disabled=!!locked;$("email").disabled=!!locked||!data.canFiles;$("email-label").hidden=!r.needs_signature||!data.canFiles;
  }
  function showConfirm(text,label,fn){
    if(busy)return;
    $("confirm-text").textContent=text;$("confirm-yes").textContent=label;confirming=fn;$("confirm").hidden=false;$("confirm-yes").focus();
  }
  function clearConfirm(){confirming=null;$("confirm").hidden=true;}
  function guard(fn){if(dirty){message("変更した内容を先に保存してください。");$("save").focus();return;}fn();}
  const apiPost=body=>API.api(endpoint,{method:"POST",body});
  async function run(task,msg,section){
    if(busy)return;busy=true;message("処理中…");$("dialog").setAttribute("aria-busy","true");
    try{
      const id=await task();notifyChange();
      await load();openRow(id||selected?.id,section);message(msg);
    }catch(e){message(e.hint||e.message||"処理に失敗しました。");if(e.status===409){await refresh();if(selected && byId(selected.id)){openRow(selected.id);message(e.hint||"最新の状態を確認してください。");}}}
    finally{busy=false;$("dialog").removeAttribute("aria-busy");}
  }
  function action(command,extra,msg,section){
    const {id,revision}=selected;
    return run(async()=>{await apiPost({id,revision,action:command,...extra});return id;},msg,section);
  }
  function openResource(query){
    const w=window.open("about:blank","_blank");if(w)w.opener=null;
    API.api(endpoint+"?"+query)
      .then(x=>{if(w)w.location.replace(x.url);else location.assign(x.url);}).catch(e=>{w?.close();const hint=e.hint||"書類を開けません。";if($("dialog").open)message(hint);else feedback(hint);});
  }
  function openFile(r,f,download=false){
    openResource("case="+encodeURIComponent(r.id)+"&file="+encodeURIComponent(f.id)+(download?"&download=1":""));
  }
  const openOfficeLink=r=>openResource("case="+encodeURIComponent(r.id)+"&legal=office");
  function drawOnboarding(r,expanded) {
    const panel=$("onboarding"),work=$("onboarding-work");
    panel.hidden=!onboarding(r);panel.open=expanded && !panel.hidden;work.replaceChildren();
    if(panel.hidden)return;
    $("onboarding-summary").textContent="入社手続きチェックリスト　"+onboardingCount(r)+"/4";
    const checks=r.onboardingChecks||{};
    function check(key,title){
      const label=node("label",null,"cr-onboard-check"),input=node("input");input.type="checkbox";
      input.checked=checks[key]===true;input.disabled=!!r.archived_at;
      input.onchange=()=>{
        const checked=input.checked;input.checked=!checked;
        guard(()=>action("onboardingCheck",{key,checked},"チェック状況を保存しました。","onboarding"));
      };
      label.append(input,node("span",title));return label;
    }
    const form=(key,name)=>btn(name+"をダウンロード",async()=>{
      try {
        const { downloadOnboardingForm } = await import("/js/office-onboarding-download.js");
        await downloadOnboardingForm(key,name);
      } catch (error) { message(error.message); }
    },"cr-docbtn");
    function section(title){
      const item=node("div",null,"cr-onboard-item");item.append(title);work.append(item);return item;
    }
    const nda=section(check("nda","入社時秘密保持誓約書を説明し、締結を確認した"));
    nda.append(form("nda","入社時秘密保持誓約書"));
    nda.append(node("p","本人用の労働契約書と誓約書をリーガルサインで同時に締結します。"));
    if(data.canFiles && !r.archived_at){
      if(r.preparing && r.myPreparation){
        const f=r.files.find(f=>f.id===r.sent_file_id);
        if(f)nda.append(btn("送付用PDFをダウンロード",()=>openFile(r,f,true)));
      }else if(!done(r) && r.state!=="sent" && !r.preparing){
        const contracts=r.files.filter(f=>f.kind==="document" && !f.onboardingPacket);
        if(!contracts.length)nda.append(btn("労働契約書PDFを登録",()=>guard(()=>upload("document"))));
        else if(r.needs_signature){
          const select=node("select"),label=node("label","署名前の労働契約書");select.setAttribute("aria-label","誓約書と一緒に送る労働契約書");
          if(contracts.length>1)select.append(option("","労働契約書を選択"));
          for(const f of contracts)select.append(option(f.id,f.name));
          label.append(select);nda.append(label,btn("契約書と誓約書の送付用PDFを準備",()=>guard(()=>{
            if(!select.value){message("労働契約書を選んでください。");select.focus();return;}
            const source=select.value;
            showConfirm(r.party_name+" さんの「"+select.selectedOptions[0].textContent+"」に誓約書を追加して、送付する版を確定します。","送付用PDFを準備",()=>action("reserve",{contractFileId:source},"送付用PDFを準備しました。","sign"));
          })));
        }else nda.append(node("p","契約の「LegalSignで署名が必要」を選んで保存すると、送付用PDFを準備できます。"));
      }
      nda.append(r.hasOfficeLink?btn("LegalSignの書類を開く",()=>openOfficeLink(r)):portalLink("リーガルサインを開く"));
    }
    section(check("privacy","個人情報取扱い同意書の署名を確認した")).append(form("privacy","個人情報取扱い同意書_社員用"));
    section(check("orientation","オリエンテーションで社内ルールと設備を説明した"));
    const fourth=section(node("strong","提出書類3点の記入依頼・回収　"+(collected(checks)?"完了":"未完了")));
    fourth.append(node("p","keieiアカウントで本人専用のGoogleドライブフォルダを作り、共有を本人・社長・社労士に限定します。本人に記入後の3点を格納してもらいます。"),
      check("requested","3点を説明し、記入を依頼した"));
    for(const [key,name] of [["guarantor","身元保証書"],["number","マイナンバー提供確認同意書"],["bank","給与振込口座情報登録用紙"]]){
      const line=node("div",null,"cr-onboard-line");line.append(form(key,name),check(key,"回収済み"));line.querySelector("input").setAttribute("aria-label",name+" 回収済み");fourth.append(line);
    }
  }
  function upload(kind){
    const r=selected;
    const input=node("input");input.type="file";input.accept="application/pdf,.pdf";
    input.addEventListener("change",()=>{
      const f=input.files[0];if(!f)return;
      if(!/\.pdf$/i.test(f.name)||f.size<=0||f.size>10485760){message("10MB以内のPDFを選んでください。");return;}
      const recipient=person(r.employee_id);
      const txt=(kind==="signed"?"署名が完了したPDFとして「"+f.name+"」を登録し、この手続きを締結済みにします。":"「"+f.name+"」を登録します。")+
        (recipient?" 公開先は "+recipient.name+" さんです。":" 本人のアカウントを紐付けるまでOfficeで保管します。");
      showConfirm(txt,kind==="signed"?"締結済みPDFを登録":"PDFを登録",()=>run(async()=>{
        const common={id:r.id,revision:r.revision,kind,filename:f.name,size:f.size,confirmSigned:kind==="signed"};
        const ticket=await apiPost({...common,action:"prepareFile"});
        const uploaded=await fetch(ticket.uploadUrl,{method:"PUT",headers:{"Content-Type":"application/pdf","x-upsert":"false"},body:f});
        if(!uploaded.ok)throw Error("PDFを転送できませんでした。もう一度お試しください。");
        await apiPost({...common,action:"attach",fileId:ticket.fileId});return r.id;
      },kind==="signed"?"締結済みとして記録しました。":"PDFを登録しました。","documents"));
    },{once:true});input.click();
  }
  function drawDocs(r,proof=false){
    const area=$("documents"),uploads=$("uploads");area.hidden=false;uploads.replaceChildren();
    const linked=person(r.employee_id);
    $("audience").textContent=linked?(linked.status==="left" && r.category!=="offboarding"?"退職後はOfficeで保管します。":"公開先　"+linked.name+" さんの"+(linked.status==="left"?"退職者ページ":linked.status==="invited"?"入社準備ページ":"本人ダッシュボード")):
      "本人アカウント未連携。PDFはOfficeで保管します。";
    $("files").replaceChildren(...r.files.map(f=>{const line=node("div",null,"cr-fileline");line.append(node("span",f.kind==="signed"?"締結済み":"PDF","cr-state"),btn(f.name,()=>openFile(r,f)));return line;}));
    if(r.archived_at){$("audience").textContent="削除済みの行です。本人が開ける控えは、締結済みPDFと確認完了の書類です。";return;}
    if(!data.canFiles){$("audience").textContent="ファイル操作には契約書類を扱う権限が必要です。";return;}
    if(!done(r) && !r.preparing && (r.state!=="sent" || !r.fileCount))uploads.append(btn("PDFをアップロード",()=>guard(()=>upload("document"))));
    if((!done(r) && r.needs_signature) || proof)uploads.append(btn("締結済みPDFを登録",()=>guard(()=>upload("signed"))));
    if(!done(r) && !r.needs_signature && r.fileCount)uploads.append(btn("確認を完了",()=>guard(()=>showConfirm("登録した書類の確認を完了します。","完了する",()=>action("finish",{},"確認を完了しました。","documents")))));
    $("link-area").hidden=!!r.employee_id || !data.canFiles;
    if(!r.employee_id && data.canFiles)fillPeople($("link-person"));
  }
  async function copy(value){
    try{await navigator.clipboard.writeText(value);message("コピーしました。");}catch{message(value);}
  }
  function drawLinks(r,expanded) {
    const panel=$("legal-links"),fields=$("link-fields");fields.replaceChildren();
    panel.hidden=!data.canFiles || !!r.archived_at;panel.open=expanded;if(panel.hidden)return;
    function field(kind,label,registered){
      const box=node("div",null,"cr-link-edit"), input=node("input");
      input.type="url";input.autocomplete="off";input.spellcheck=false;input.maxLength=2000;
      input.placeholder=registered?"変更するURLを入力":"https://…";
      const caption=node("label",label+(registered?"（登録済み）":""));caption.append(input);box.append(caption);
      const buttons=node("div",null,"cr-actions");
      const save=(value)=>{
        const signer=kind==="signer";
        const go=()=>action("legalLink",{kind,url:value,confirmRecipient:signer},"LegalSignのURLを"+(value?"登録":"解除")+"しました。","legal-links");
        if(signer && value){
          const target=person(r.employee_id), name=target?.name||r.party_name, email=r.recipient_email||target?.email;
          showConfirm(name+" さんの本人画面に署名ボタンを表示します。署名依頼の宛先"+(email?"（"+email+"）":"")+"と「"+r.title+"」が一致することを確認してください。","本人の署名URLを登録",go);
        }
        else if(!value)showConfirm(label+"を解除します。","解除する",go);
        else go();
      };
      buttons.append(btn("URLを保存",()=>guard(()=>{const value=input.value.trim();if(!value || !input.checkValidity()){message("書類を開くhttpsのURLを入力してください。");input.focus();return;}save(value);})));
      if(registered){if(kind==="office")buttons.append(btn("書類を開く",()=>openOfficeLink(r)));buttons.append(btn("URLを解除",()=>guard(()=>save(""))));}
      box.append(buttons);fields.append(box);
    }
    field("office","担当者用の書類URL",r.hasOfficeLink);
    if(r.state==="sent" && r.employee_id)field("signer","本人専用の署名URL",r.hasSigningLink);
    else if(r.state==="sent")fields.append(node("p","本人のアカウントを紐付けると、署名URLを登録できます。"));
  }
  function drawSigning(r){
    const box=$("sign-work");box.replaceChildren();$("sign").hidden=!r.needs_signature || !data.canFiles;
    if($("sign").hidden)return;
    if(r.state==="signed"){box.append(node("p","締結済みPDFを本人用の書類として保管しています。"));return;}
    if(r.state==="sent"){box.append(node("p","署名依頼は送付済みです。LegalSignの完了を確認できたら、締結済みPDFを登録してください。"));return;}
    if(!r.fileCount){box.append(node("p","送付するPDFを上の契約書欄に登録してください。"));return;}
    if(!r.preparing){
      box.append(btn("署名依頼を準備",()=>guard(()=>action("reserve",{},"送付する書面を固定しました。","sign"))));return;
    }
    if(!r.myPreparation){box.append(node("p","別の担当者が送付を準備しています。"));}
    else{
      const f=r.files.find(f=>f.id===r.sent_file_id), email=r.recipient_email||person(r.employee_id)?.email;
      box.append(node("p","宛先　"+(email||"LegalSignで相手先のメールアドレスを確認してください。")));
      if(f?.onboardingPacket)box.append(node("p","送付書類　"+f.name+"。LegalSignで労働契約書と誓約書の署名位置を設定してください。"));
      const line=node("div",null,"cr-actions");if(email)line.append(btn("宛先をコピー",()=>copy(email)));
      line.append(btn("書類名をコピー",()=>copy(r.title)));if(f)line.append(btn("送付用PDFを保存",()=>openFile(r,f,true)));
      line.append(r.hasOfficeLink?btn("LegalSignの書類を開く",()=>openOfficeLink(r)):portalLink("LegalSignを開く"));
      box.append(line,node("p",data.preview?"プレビューでは署名依頼メールを送信せず、送付後の操作を試せます。":"LegalSignでPDFと宛先を確認して署名依頼を送信し、下のボタンで送付済みを記録してください。"));
      box.append(btn(data.preview?"送付済みを試す":"送付済みを記録",()=>guard(()=>showConfirm(data.preview?"テストとして署名待ちに進めます。":"LegalSignで宛先とPDFを確認し、署名依頼を送信しましたか？","署名待ちにする",()=>action("sent",{confirmed:true},"署名待ちにしました。","sign"))),"cr-primary"));
    }
    box.append(btn("準備を解除",()=>guard(()=>showConfirm("LegalSignで未送付であることを確認してから準備を解除してください。","未送付を確認して解除",()=>action("release",{confirmed:true},"送付準備を解除しました。","sign")))));
  }
  function openRow(id,section){
    selected=id?byId(id):null;if(id&&!selected)return;
    clearConfirm();message("");dirty=false;
    const newHire=view==="onboarding";
    const r=selected||{category:newHire?"onboarding":"renewal",renewal:"unknown",title:"",state:"new",needs_signature:newHire,priority:false};
    $("title").textContent=selected?r.party_name:"対象を追加";$("kicker").textContent=selected?categories[r.category]+"　"+r.title:"契約管理台帳";
    $("origin").hidden=!r.hr_agreed_at;
    if(r.hr_agreed_at){
      $("origin").textContent="HRで労働条件に同意　"+agreementDate.format(new Date(r.hr_agreed_at));
      if(r.hr_applicant_id && ctx.me?.access?.recruit){const a=node("a","HRの応募記録");a.href="/hr/applicants.html?workspace=office&id="+encodeURIComponent(r.hr_applicant_id);$("origin").append(a);}
    }
    $("form").hidden=!!r.archived_at;$("party-fields").hidden=!!selected;$("documents").hidden=true;$("sign").hidden=true;$("link-area").hidden=true;$("legal-links").hidden=true;setForm(r);
    drawOnboarding(selected,section==="onboarding" || (!section && newHire));
    if(selected){
      drawDocs(r,section==="proof");if(!r.archived_at)drawSigning(r);drawLinks(r,section==="legal-links");
    }else{fillPeople($("person"),true);$("name").value="";
      if(scopedHire && person(employeeId))$("person").value=employeeId;
      $("manual-label").hidden=!!$("person").value;}
    if(!$("dialog").open)$("dialog").showModal();
    if(section==="proof")section="documents";
    if(section&&!$(section).hidden)requestAnimationFrame(()=>$(section).scrollIntoView({block:"nearest"}));else $("dialog").scrollTop=0;
  }
  $("form").addEventListener("input",()=>{dirty=true;clearConfirm();$("email-label").hidden=!$("needs").checked||!data.canFiles;});
  $("person").addEventListener("change",()=>{$("manual-label").hidden=!!$("person").value;});
  $("form").addEventListener("submit",e=>{
    e.preventDefault();const chosen=$("person").value;
    const body={id:selected?.id||crypto.randomUUID(),revision:selected?.revision,action:selected?"save":"create",
      category:$("kind").value,title:$("doc-title").value,due_on:$("due").value,period_from:$("start").value,period_to:$("end").value,
      reference:$("ref").value,renewal:$("renew").value,note:$("note").value,priority:$("priority").checked,needs_signature:$("needs").checked,
      recipient_email:$("email").value,party_name:$("name").value};
    if(!selected && chosen){if(chosen.startsWith("case:"))body.sameParty=chosen.slice(5);else body.employee_id=chosen;}
    run(async()=>(await apiPost(body)).id,"保存しました。");
  });
  $("link").addEventListener("click",()=>guard(()=>{const p=person($("link-person").value);
    if(!p){message("アカウントを選択してください。");return;}
    showConfirm(selected.party_name+" の書類の公開先を "+p.name+"（"+(p.email||p.status)+"）に確定します。", "本人を確認して紐付け",()=>action("link",{employee_id:p.id,confirmRecipient:true},"本人アカウントを紐付けました。","documents"));
  }));
  $("confirm-no").onclick=clearConfirm;$("confirm-yes").onclick=()=>{const fn=confirming;clearConfirm();if(fn)fn();};
  $("quick-cancel").onclick=()=>$("quick").close();
  $("quick-ok").onclick=()=>{const fn=quickAction;$("quick").close();if(fn)fn();};
  $("quick").addEventListener("close",()=>{quickAction=null;});
  $("add").onclick=()=>openRow(null);$("close").onclick=()=>{if(!busy)$("dialog").close();};
  $("dialog").addEventListener("cancel",e=>{if(busy)e.preventDefault();});
  $("search").oninput=()=>{if(data)render();};$("category").onchange=()=>{if(data)render();};$("retry").onclick=refresh;
  const idle=()=>data && !busy && !$("dialog").open && !$("bulk").open && !$("quick").open;
  window.addEventListener("focus",()=>{if(idle())refresh();});
  setInterval(()=>{if(idle()&&!document.hidden)refresh();},60000);
  await refresh();
})();

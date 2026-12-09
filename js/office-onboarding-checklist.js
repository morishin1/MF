import { downloadOnboardingForm } from "./office-onboarding-download.js";
import { GROUPS, progressOf, joiningDate, sortChoices } from "./office-onboarding-progress.js?v=20261208onboarding1";

import { classify,collectChoices,visibilityOf,personKey } from "./office-onboarding-roster.js?v=20261210roster2";
const endpoint = "/api/office/contract-register";
const $ = id => document.getElementById(id);
const fields = [...document.querySelectorAll("[data-field]")];
const filenames = {
  nda: "入社時秘密保持誓約書", privacy: "個人情報取扱い同意書（社員用）",
  guarantor: "身元保証書", number: "マイナンバー提供確認同意書", bank: "給与振込口座情報登録用紙",
};
const post = body => API.api(endpoint, {method: "POST", body});
const readRegister = () => API.api(endpoint + "?onboardingSheet=1");
let register, procedures = [], choices = new Map(), selected = null, baseline = {}, busy = false;
let rosterMessage = "", filter = "current";
const statusOf=c=>classify(c,register?.rosterMeta,register?.today);
let canGuide = false, canRecruit = false;

function values() {
  return Object.fromEntries(fields.map(input => [input.dataset.field, input.type === "checkbox" ? input.checked : input.value.trim()]));
}
function edits() {
  return Object.fromEntries(Object.entries(values()).filter(([key,value]) => baseline[key] !== value));
}
function isDirty() { return !!selected && Object.keys(edits()).length > 0; }

function renderRoster(){
  const list=[...choices.values()].sort(sortChoices);
  const group=c=>statusOf(c).group;
  const current=list.filter(c=>group(c)==="current"),people=new Map();
  for(const c of current){const key=personKey(c);people.set(key,(people.get(key)??true)&&progressOf(c).status==="ready");}
  const ready=[...people.values()].filter(Boolean).length, countsReady=register?.visibilityReady===true&&!rosterMessage;
  $("kpi-all").textContent=countsReady?String(people.size):"—";
  $("kpi-working").textContent=countsReady?String(people.size-ready):"—";
  $("kpi-ready").textContent=countsReady?String(ready):"—";
  $("review-count").textContent=String(list.filter(c=>group(c)==="review").length);
  $("excluded-count").textContent=String(list.filter(c=>["excluded","history"].includes(group(c))).length);
  for(const b of document.querySelectorAll("[data-filter]"))b.setAttribute("aria-pressed",String(b.dataset.filter===filter));
  const visible=list.filter(c=>filter==="review"?group(c)==="review":filter==="excluded"?["excluded","history"].includes(group(c)):group(c)==="current"&&(filter==="current"||(filter==="ready"?progressOf(c).status==="ready":progressOf(c).status!=="ready")));
  const nodes=visible.map(c=>{
    const progress=progressOf(c),status=statusOf(c),wrapper=document.createElement("div"),button=document.createElement("button");
    wrapper.className="sheet-roster-entry";button.type="button";button.className="sheet-person-row";button.disabled=busy||["excluded","history"].includes(status.group);
    button.setAttribute("aria-current",String(c.key===selected?.key));
    const person=document.createElement("span"),name=document.createElement("strong"),date=document.createElement("small"),count=document.createElement("b");
    name.textContent=c.name;date.textContent=(joiningDate(c)?joiningDate(c)+" 入社日":"入社日未設定")+" ／ "+(c.row?(c.row.hr_applicant_id?"HR連携":"契約台帳"):"入退社手続き")+" ／ "+status.reason;
    person.append(name,date);count.textContent=status.group==="current"?progress.count+"/4 完了":status.group==="review"?"要確認":status.group==="history"?"完了・履歴":"対象外";
    count.className=progress.status==="ready"&&status.group==="current"?"is-ready":"";
    button.append(person,count);button.onclick=()=>choose(c.key);wrapper.append(button);
    const action=(label,mode)=>{const b=document.createElement("button");b.type="button";b.className="sheet-visibility";b.textContent=label;b.disabled=busy||register?.visibilityReady!==true;b.setAttribute("aria-label",c.name+" "+label);b.onclick=()=>changeVisibility(c,mode);wrapper.append(b);};
    if(status.group==="review"){action("入社予定に追加","included");action("削除","excluded");}
    else if(status.group==="current")action("削除","excluded");
    else if(status.group==="excluded"&&!status.automatic)action("復元","default");
    return wrapper;
  });
  if(!nodes.length){const empty=document.createElement("p");empty.textContent=filter==="current"?"現在の入社予定者はいません。旧記録は「要確認」から確認できます。":"対象の記録はありません。";nodes.push(empty);}
  $("person-list").replaceChildren(...nodes);
  $("visibility-warning").hidden=register?.visibilityReady===true;
}
function changeVisibility(c,mode){
  if(busy||register?.visibilityReady!==true)return;
  if(isDirty()&&!window.confirm("未保存の変更を破棄して操作しますか？"))return;
  const excluding=mode==="excluded",dialog=$("visibility-dialog");
  $("visibility-name").textContent=c.name;
  $("visibility-description").textContent=excluding?"入社管理一覧から外します。応募履歴・契約書・社員名簿・署名依頼は変更しません。":"入社管理の表示区分のみを変更します。HRの採否・契約は変更しません。";
  $("visibility-reason-wrap").hidden=!excluding;
  $("visibility-reason").value="";
  $("visibility-confirm").textContent=excluding?"一覧から外す":mode==="included"?"入社予定に追加":"復元する";
  $("visibility-confirm").onclick=()=>{
    const reason=excluding?$("visibility-reason").value:"";
    if(excluding&&!reason){$("visibility-dialog-message").textContent="理由を選択してください。";return;}
    dialog.close();
    const {identity,setting}=visibilityOf(c,register.rosterMeta);
    run(async()=>{
      await post({action:"onboardingVisibility",subjectKind:identity.kind,subjectId:identity.id,mode,reason,revision:setting?.revision||0,confirmed:true});
      selected=null;await reloadRegister();showPerson("");$("sheet-notice").textContent="一覧を更新しました。原本と履歴は保持されています。";
    });
  };
  $("visibility-dialog-message").textContent="";dialog.showModal();
}

function choose(next) {
  if(busy || next===selected?.key)return;
  if(isDirty()){ $("person").value=selected.key;run(async()=>{const row=await persistDraft();showPerson(next===selected?.key?row.id:next);}); }
  else showPerson(next);
}
function updateControls() {
  const canEdit = !!selected && !busy;
  const state = values();
  const collected = ["requested","guarantor","number","bank"].every(key => state[key]);
  $("collected").checked = collected;
  const progress=progressOf(selected,{...selected?.row?.onboardingChecks,...state});
  $("progress").textContent="完了 "+progress.count+" / 4";
  for(const g of GROUPS){
    const el=document.querySelector('[data-group-status="'+g.key+'"]');
    el.textContent=progress.groups[g.key]?"完了":"未完了";
    el.classList.toggle("is-ready",!!progress.groups[g.key]);
  }
  $("selected-next").textContent=progress.status==="ready"?"4項目の準備確認が完了しました。":"次の確認： "+(GROUPS.find(g=>!progress.groups[g.key])?.label||"");
  renderRoster();
  $("person").disabled = busy || !choices.size;
  for (const input of fields) input.disabled = !canEdit;
  $("save").disabled = !canEdit || (!!selected.row && !isDirty());
  $("print").disabled = !canEdit;
  for (const id of ["contract","source","recipient","prepare","record-sent","release","download-packet"]) $(id).disabled = !canEdit;
}

function makeChoices() {
  choices=collectChoices(register.rows,procedures);
  const prior = selected?.key;
  const select = $("person");
  select.replaceChildren(new Option(choices.size ? "入社者を選択" : "入社対象者がいません", ""));
  const counts = new Map();
  for (const c of choices.values()) counts.set(c.name,(counts.get(c.name) || 0) + 1);
  for (const c of [...choices.values()].filter(c=>["current","review"].includes(statusOf(c).group)).sort(sortChoices)) {
    const label = counts.get(c.name) === 1 ? c.name : [c.name,c.row?.title,c.row?.period_from || c.procedure?.targetOn].filter(Boolean).join(" ／ ");
    select.add(new Option(label,c.key));
  }
  if (prior && choices.has(prior)) select.value = prior;
}

function selectionFromUrl() {
  const q = new URLSearchParams(location.search);
  const exactCase = q.get("case"), exact = q.get("procedure");
  if (exactCase) return choices.has(exactCase) ? exactCase : "";
  const employee = q.get("employeeId"), applicant = q.get("applicantId");
  if (applicant) {
    const matched = [...choices.values()].filter(c => (c.row?.hr_applicant_id || register?.rosterMeta?.byEmployee?.[c.row?.employee_id||c.procedure?.employeeId]?.applicantId) === applicant && (!employee || !c.row.employee_id || c.row.employee_id === employee));
    if (matched.length === 1) return matched[0].key;
  }
  if (exact && choices.has(exact)) return exact;
  const matches = [...choices.values()].filter(c =>
    (exact && c.procedure?.id === exact) ||
    (employee && (c.row?.employee_id || c.procedure?.employeeId) === employee));
  return matches.length === 1 ? matches[0].key : "";
}

function showPerson(key, remember = true) {
  const candidate=choices.get(key);
  selected=candidate&&["current","review"].includes(statusOf(candidate).group)?candidate:null;
  if(selected)filter=statusOf(selected).group==="review"?"review":"current";
  $("person").value = selected?.key || "";
  const record = selected?.row, saved = record?.onboardingChecks || {};
  const start = joiningDate(selected,saved);
  for (const input of fields) {
    const name = input.dataset.field;
    if (input.type === "checkbox") {
      input.checked = saved[name] === true;
      if(name==="contractConfirmed" && record?.hr_agreed_at && !(Date.parse(saved.contractConfirmedAt)>=Date.parse(record.hr_agreed_at)))input.checked=false;
    }
    else input.value = name === "startDate" ? start : saved.staff || "";
  }
  baseline = values();
  $("sheet-detail").hidden=!selected;
  for(const group of document.querySelectorAll("details.sheet-task"))group.open=false;
  $("selected-name").textContent=selected?.name||"";
  const applicantId=record?.hr_applicant_id||register?.rosterMeta?.byEmployee?.[record?.employee_id||selected?.procedure?.employeeId]?.applicantId;
  $("applicant-link").hidden=!applicantId||!canRecruit;
  if(applicantId&&canRecruit)$("applicant-link").href="/hr/applicants.html?id="+encodeURIComponent(applicantId)+"&view=detail";
  else $("applicant-link").removeAttribute("href");
  $("intake-evidence").textContent=selected?.procedure?.intakeComplete===true?"本人フォームから入社情報・必須書類の提出を確認済みです。":selected?.procedure?.intakeComplete===false?"本人フォームの提出が揃っていません。別途受領した場合のみ確認を記録してください。":"本人フォームの進捗未連携。必要に応じて既存の入社手続きで確認してください。";
  const proc=selected?.procedure?.id, emp=record?.employee_id||selected?.procedure?.employeeId;
  for(const id of ["procedure-link","labor-link","prep-link"]){const el=$(id);el.hidden=!proc;if(proc)el.href="/admin-hr.html?id="+encodeURIComponent(proc);else el.removeAttribute("href");}
  $("guide-link").hidden=!emp||!canGuide;
  if(emp&&canGuide)$("guide-link").href="/keiei#onboarding/"+encodeURIComponent(emp);else $("guide-link").removeAttribute("href");
  $("contract").value = "";
  $("packet").open = false;
  $("packet-status").textContent = "";
  $("save-status").textContent = selected && !record ? "初回の保存で、この入社者の記録を作成します。" : "";
  $("sheet-notice").textContent = rosterMessage || (selected ? "" : (choices.size ? "入社者を選択してください。" : "入社対象者の登録後にチェックを記録できます。"));
  $("retry").hidden = !rosterMessage;
  $("roster-link").hidden = !!choices.size && !rosterMessage;
  if (remember) {
    const u = new URL(location.href);
    for (const k of ["case","procedure","employeeId","applicantId"]) u.searchParams.delete(k);
    if (selected) u.searchParams.set(record ? "case" : "procedure",selected.key);
    history.replaceState(null,"",u);
  }
  renderPacket();
  updateControls();
}

function renderPacket() {
  const row = selected?.row;
  const directoryEntry = register?.people.find(p => p.id === (row?.employee_id || selected?.procedure?.employeeId));
  const pending = !!row?.preparing, sent = row?.state === "sent", closed = ["signed","done"].includes(row?.state);
  const editor = !!selected && register.canFiles && !pending && !sent && !closed;
  $("packet-editor").hidden = !editor;
  const files = (row?.files || []).filter(f => f.kind === "document" && !f.onboardingPacket);
  $("source").replaceChildren(new Option("書類を選択",""),...files.map(f => new Option(f.name,f.id)));
  if (files.length === 1) $("source").value = files[0].id;
  $("source-label").hidden = !files.length;
  $("recipient").value = row?.recipient_email || directoryEntry?.email || "";
  const packet = row?.files?.find(f => f.id === row.sent_file_id);
  $("download-packet").hidden = !(register?.canFiles && packet && (row.myPreparation || sent || closed));
  $("record-sent").hidden = !(register?.canFiles && pending && row.myPreparation);
  $("release").hidden = $("record-sent").hidden;
  let info = "";
  if (!selected) info = "入社者を選択してください。";
  else if (!register.canFiles) info = "本人の労働契約書を扱う操作は、契約書類の閲覧権限を持つ担当者が行えます。";
  else if (closed) info = "この契約の署名手続きは完了しています。";
  else if (sent) info = "署名依頼は送付済みです。リーガルサインで締結状況を確認してください。";
  else if (pending) info = row.myPreparation ? "送付する書類　" + (packet?.name || row.title) + "。宛先　" + (row.recipient_email || "") : "別の担当者が送付を準備しています。";
  else info = "登録済みのPDFを選ぶか、本人用の確定版（10MB以内）を登録してください。";
  $("packet-info").textContent = info;
}

async function reloadRegister(id) {
  register = await readRegister();
  makeChoices();
  if (id && !choices.has(id)) throw Error("この入社記録は変更されています。最新の内容を読み込んでください。");
  return choices.get(id)?.row;
}
function notifyRegister() {
  try { localStorage.setItem("gw_contract_register_updated",String(Date.now())); } catch { /* Private browsing */ }
}
function displayError(error) {
  $("sheet-notice").textContent = error.hint || error.message || "保存できませんでした。";
  $("retry").hidden = false;
}
async function run(operation) {
  if (busy) return;
  busy = true;
  updateControls();
  try { await operation(); }
  catch (error) { displayError(error); if ($("packet").open) $("packet-status").textContent = error.hint || error.message; }
  finally { busy = false; updateControls(); }
}
async function persistDraft() {
  const patch = edits();
  let row = selected.row;
  if (!row) {
    const t = await API.api("/api/hr",{method:"POST",body:{action:"startOnboardingSheet",id:selected.procedure.id}});
    row = await reloadRegister(t.id);
    if (!t.created) throw Error("この入社者の記録は別の担当者が登録しました。最新の内容を読み込んでください。");
    selected = choices.get(t.id);
  }
  if (Object.keys(patch).length) {
    await post({action:"onboardingSheet",id:row.id,revision:row.revision,fields:patch});
    row = await reloadRegister(row.id);
  }
  selected = choices.get(row.id);
  $("person").value = row.id;
  baseline = values();
  notifyRegister();
  return row;
}
async function loadPage() {
  // The HR roster is optional. Its separate access check must not interrupt a permitted Office case.
  async function readRoster() {
    const token = await API.getToken();
    const response = await fetch("/api/hr?onboardingSheet=1",{headers:{Authorization:"Bearer " + token}});
    if (!response.ok) throw Error("入社予定一覧を取得できませんでした。");
    return response.json();
  }
  const [records,hr] = await Promise.allSettled([readRegister(),readRoster()]);
  if (records.status === "rejected") throw records.reason;
  register = records.value;
  rosterMessage = hr.status === "rejected" ? "入社予定一覧を取得できませんでした。契約台帳に登録済みの入社者を表示しています。" : "";
  procedures = hr.status === "fulfilled" ? (hr.value.onboarding || []).filter(p => p.employeeId && !p.cancelled && p.employmentType !== "業務委託") : [];
  makeChoices();
  showPerson(selectionFromUrl(),false);
}
async function openPrivate(query) {
  const tab = window.open("about:blank","_blank");
  if (!tab) { displayError(Error("別タブを開けませんでした。ブラウザのポップアップを許可してください。")); return; }
  tab.opener = null;
  try { const response = await API.api(endpoint + "?" + new URLSearchParams(query)); tab.location.replace(response.url); }
  catch (error) { tab.close(); displayError(error); }
}

const ctx = await KPLayout.init({active:"contract_reviews",access:"officeHr"});
if (ctx) {
  document.body.classList.add("sheet-ready");
  canGuide=!!(ctx?.me?.gw?.roles?.includes("owner") || ctx?.appRole==="owner");
  canRecruit=ctx?.me?.access?.recruit===true;
  $("hr-return").hidden=!canRecruit;
  for(const b of document.querySelectorAll("[data-filter]"))b.onclick=()=>{filter=b.dataset.filter;renderRoster();};
  $("visibility-cancel").onclick=()=>$("visibility-dialog").close();
  $("sheet").hidden = false;
  for (const input of fields) input.addEventListener("input",() => {
    $("save-status").textContent = isDirty() ? "未保存の変更があります。" : "";
    updateControls();
  });
  $("person").onchange = () => choose($("person").value);
  $("save").onclick = () => run(async () => {
    const row = await persistDraft();
    showPerson(row.id);
    $("save-status").textContent = row.party_name + " さんのチェック状況を保存しました。";
  });
  $("retry").onclick = () => {
    if (!isDirty() || window.confirm("未保存の変更を破棄して、最新の記録を表示しますか？")) run(loadPage);
  };
  window.addEventListener("beforeunload",e => { if (isDirty()) { e.preventDefault(); e.returnValue = ""; } });
  $("print").onclick = () => window.print();
  for (const btn of document.querySelectorAll("[data-pdf]")) btn.onclick = async () => {
    btn.disabled = true;
    try { await downloadOnboardingForm(btn.dataset.pdf,filenames[btn.dataset.pdf]); $("save-status").textContent = filenames[btn.dataset.pdf] + "のダウンロードを開始しました。"; }
    catch (error) { displayError(error); }
    finally { btn.disabled = false; }
  };
  $("legal").onclick = e => {
    if (selected?.row?.hasOfficeLink) { e.preventDefault(); openPrivate({case:selected.key,legal:"office"}); }
  };
  $("source").onchange = () => { if ($("source").value) $("contract").value = ""; };
  $("contract").onchange = () => { if ($("contract").files[0]) $("source").value = ""; };
  $("prepare").onclick = () => {
    const file = $("contract").files[0], source = $("source").value, email = $("recipient").value.trim();
    if (!file && !source) { $("packet-status").textContent = "労働契約書PDFを選んでください。"; return; }
    if (file && (!/\.pdf$/i.test(file.name) || file.size < 1 || file.size > 10*1024*1024)) { $("packet-status").textContent = "10MB以内のPDFを選んでください。"; return; }
    if (!email || !$("recipient").checkValidity()) { $("packet-status").textContent = "本人のメールアドレスを入力してください。"; $("recipient").focus(); return; }
    const filename = file?.name || $("source").selectedOptions[0].textContent;
    const linked = selected.row?.employee_id || selected.procedure?.employeeId;
    const disclosure = linked ? "登録したPDFは、紐付いた本人アカウントからも閲覧できます。" : "";
    if (!window.confirm(selected.name + " さんの「" + filename + "」に誓約書を追加します。宛先は " + email + " です。" + disclosure + " 送付用PDFを準備しますか？")) return;
    run(async () => {
      let row = await persistDraft(), sourceId = source;
      if (file) {
        const common = {id:row.id,revision:row.revision,filename:file.name,size:file.size,kind:"document"};
        const ticket = await post({...common,action:"prepareFile"});
        const uploaded = await fetch(ticket.uploadUrl,{method:"PUT",headers:{"Content-Type":"application/pdf","x-upsert":"false"},body:file});
        if (!uploaded.ok) throw Error("PDFの転送に失敗しました。もう一度お試しください。");
        await post({...common,action:"attach",fileId:ticket.fileId});
        sourceId = ticket.fileId;
        row = await reloadRegister(row.id);
        showPerson(row.id); document.querySelector('[data-group="contract"]').open = true; $("packet").open = true; $("source").value = sourceId; $("recipient").value = email;
      }
      await post({action:"reserve",id:row.id,revision:row.revision,contractFileId:sourceId,recipient_email:email,confirmOnboardingSignature:true});
      await reloadRegister(row.id); showPerson(row.id); document.querySelector('[data-group="contract"]').open = true; $("packet").open = true;
      $("packet-status").textContent = "PDFを保存し、リーガルサインで宛先と両方の署名位置を確認して送信してください。";
      notifyRegister();
    });
  };
  $("download-packet").onclick = () => openPrivate({case:selected.key,file:selected.row.sent_file_id,download:"1"});
  for (const [id,action,prompt] of [["record-sent","sent","リーガルサインで本人への署名依頼を送信しましたか？"],["release","release","リーガルサインで未送信のことを確認し、送付準備を解除しますか？"]]) {
    $(id).onclick = () => {
      if (!window.confirm(selected.name + " さんの書類です。" + prompt)) return;
      run(async () => {
        const row = await persistDraft();
        await post({id:row.id,revision:row.revision,action,confirmed:true});
        await reloadRegister(row.id); showPerson(row.id); document.querySelector('[data-group="contract"]').open = true; $("packet").open = true; notifyRegister();
      });
    };
  }
  await run(loadPage);
}

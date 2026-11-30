(async function () {
  "use strict";
  const ctx = await KPLayout.init({ active: "contract_reviews", access: "officeHr" });
  if (!ctx) return;
  const el = id => document.getElementById(id);
  const esc = KPLayout.esc;
  const endpoint = "/api/office/contract-reviews";
  const buckets = { signing: "締結状況", action: "要対応", verify: "原本照合", upcoming: "30日以内", done: "確認済み" };
  const steps = {
    prepare: ["書類作成の確認日", "依頼した書面の作成状況を確認"],
    send: ["書類受領後の送付確認", "受領した書面の送付状況を確認"],
    signature: ["署名の確認日", "本人への送付・署名状況を確認"],
  };
  const dialog = el("review-dialog");
  let members = [], bucket = new URLSearchParams(location.search).get("view") === "action" ? "action" : "signing", editing = null, saving = false, readOnly = false, generation = 0;
  const isOpen = m => Boolean(m.queue && !m.completed_at);
  const isPriority = m => isOpen(m) && m.queue === "priority";
  const hasExpiry = m => m.period_to && (m.period_to <= m.today || m.bucket === "upcoming");
  const nextDate = m => [isOpen(m) && m.follow_up_on, m.check_on, hasExpiry(m) && m.period_to].filter(Boolean).sort()[0];
  function reasons(m) {
    const reasons = [];
    if (["sent","gw_sent"].includes(m.signing?.status)) reasons.push("本人に署名依頼中");
    if (isOpen(m)) reasons.push(isPriority(m) ? "優先確認" : "原本照合");
    if (m.step) reasons.push(steps[m.step][0]);
    if (hasExpiry(m)) reasons.push(m.period_to < m.today ? "満了日経過" : m.period_to === m.today ? "本日満了" : "満了予定");
    if (m.bucket === "done") reasons.push("確認済み");
    return reasons;
  }
  function actionText(m) {
    if (["sent","gw_sent"].includes(m.signing?.status)) return OfficeLegalSign.next(m);
    if ((isOpen(m) || m.bucket === "done") && m.next_action) return m.next_action;
    if (m.step) return steps[m.step][1];
    return "更新後の雇用契約書と契約期間を確認";
  }

  const inBucket = (m,key) => key==="signing" ? Boolean(m.bucket || m.signing?.previousId || ["sent","gw_sent","signed","gw_signed"].includes(m.signing?.status)) : m.bucket===key;
  function render() {
    const signing = bucket==="signing";
    el("signing-controls").hidden=!signing;
    const selected=el("signing-filter").value;
    const group=m=>(m.signing?.status || "unverified").replace("gw_","");
    const normalize=name=>String(name || "").normalize("NFKC").replace(/\s+/g,"").toLocaleLowerCase("ja");
    const name=signing && normalize(el("signing-search").value);
    const scope=members.filter(m=>name ? normalize(m.display_name).includes(name) : inBucket(m,bucket));
    for(const option of el("signing-filter").options) {
      const count=scope.filter(m=>option.value==="all" || group(m)===option.value).length;
      option.textContent=({all:"すべて",unverified:"締結未確認",sent:"本人署名待ち",signed:"締結確認済み"})[option.value]+"（"+count+"人）";
    }
    const list = scope.filter(m=>!signing || selected==="all" || group(m)===selected).sort((a,b) =>
      Number(isPriority(b)) - Number(isPriority(a))
      || (nextDate(a) || "9999").localeCompare(nextDate(b) || "9999")
      || a.display_name.localeCompare(b.display_name,"ja") || a.employee_id.localeCompare(b.employee_id));
    el("review-filters").innerHTML = Object.entries(buckets).map(([key,label]) =>
      '<button type="button" data-bucket="'+key+'" aria-pressed="'+(bucket === key)+'">'+label
      +'<strong>'+members.filter(m => inBucket(m,key)).length+'人</strong></button>').join("");
    el("review-list").innerHTML = list.length ? '<div class="review-list"><div class="review-columns" aria-hidden="true"><span>氏名</span><span>'+(signing?"締結状況":"対応理由")+'</span><span>次にすること</span><span>'+(signing?"期限・確認日":"確認日")+'</span></div>'
      + list.map(m => '<button type="button" class="review-row" data-employee="'+esc(m.employee_id)+'">'
        +'<strong>'+esc(m.display_name)+'</strong><span class="review-tag '+(m.bucket === "action" ? "urgent" : "")+'">'
        + esc(signing ? OfficeLegalSign.label(m) : reasons(m).join("・"))+'</span><span class="review-next">'+esc(signing ? OfficeLegalSign.next(m,actionText(m)) : actionText(m))+'</span>'
        +'<span class="review-date">'+esc((signing && m.signing?.dueOn) || nextDate(m) || (m.bucket === "done" ? "完了" : "未設定"))+'</span>'
        +'<span class="review-arrow" aria-hidden="true">›</span></button>').join("")+'</div>'
      : '<p class="review-empty">「'+buckets[bucket]+'」に該当する人はいません。</p>';
    el("review-add").disabled = !members.length;
  }
  async function refresh(message = "") {
    const run = ++generation;
    try {
      const data = await API.api(endpoint);
      if (run !== generation) return;
      if (!Array.isArray(data.members)) throw Error("一覧を取得できませんでした。");
      members = data.members;
      readOnly = data.readOnly === true;
      el("review-add").hidden = readOnly;
      el("review-status").textContent = message || (readOnly ? "閲覧用プレビュー" : "");
      render();
    } catch (error) {
      if (run !== generation) return;
      members = [];
      el("review-add").disabled = true;
      el("signing-controls").hidden=true;
      el("review-filters").replaceChildren();
      el("review-list").innerHTML = '<button type="button" class="review-retry" data-retry>再読み込み</button>';
      el("review-status").textContent = error.hint || error.message;
    }
  }

  function populate(m, adding) {
    editing = m || null;
    el("review-title").textContent = adding ? "確認対象を追加" : m.display_name;
    el("person-field").hidden = !adding;
    el("review-queue").value = m?.queue || "priority";
    el("review-context").value = m?.context || "";
    el("review-next").value = m?.next_action || (m?.bucket ? actionText(m) : "");
    el("review-date").value = m?.completed_at ? "" : (m?.follow_up_on || "");
    el("review-complete").hidden = readOnly || !m || !isOpen(m);
    el("review-save").hidden = readOnly;
    for (const field of ["review-queue","review-context","review-next","review-date"]) el(field).disabled = readOnly;
    el("review-save").textContent = m?.completed_at ? "確認を再開" : "保存";
    el("review-message").textContent = "";
    if (!m) { el("review-evidence").replaceChildren(); return; }
    const id = encodeURIComponent(m.employee_id);
    const info = [];
    if (m.period_to) info.push("台帳の契約満了日 "+m.period_to);
    if (m.step) info.push(steps[m.step][0]+" "+m.check_on);
    if (m.completed_at) info.push("前回の確認完了 "+new Date(m.completed_at).toLocaleDateString("ja-JP",{timeZone:"Asia/Tokyo"}));
    const source = encodeURIComponent(m.source_id || "");
    const signHref = m.step === "signature" ? "/admin-esign.html?tab=list&requestId="+source
      : m.step ? "/admin-esign.html?tab=order&orderId="+source : "/admin-esign.html?tab=list&employeeId="+id;
    el("review-evidence").innerHTML = '<div class="review-evidence">'
      +(info.length ? '<p>'+esc(info.join(" ／ "))+'</p>' : "")
      +'<a href="/admin-contracts.html?employeeId='+id+'">この人の契約書類</a>'
      +'<a href="'+esc(signHref)+'">'+(m.step && m.step !== "signature" ? "作成依頼を開く" : "電子署名を確認")+'</a></div>';
    const signingButton=document.createElement("button");
    signingButton.type="button"; signingButton.className="btn btn-primary btn-sm review-sign-button";
    signingButton.textContent="LegalSignの手続き"; signingButton.onclick=()=>openSigning(m);
    el("review-evidence").append(signingButton);
  }
  function openSigning(m) {
    if (dialog.open) dialog.close();
    OfficeLegalSign.open(m,readOnly,async msg => { bucket="signing"; await refresh(msg); });
  }
  function open(m) {
    const adding = !m;
    const picker = el("review-person");
    picker.innerHTML = '<option value="">選択してください</option>' + [...members]
      .sort((a,b) => a.display_name.localeCompare(b.display_name,"ja"))
      .map(p => '<option value="'+esc(p.employee_id)+'">'+esc(p.display_name)+'</option>').join("");
    picker.value = m?.employee_id || "";
    populate(m, adding);
    dialog.showModal();
  }
  async function submit(action) {
    if (readOnly || saving || !editing) return;
    if (action === "complete" && !window.confirm(editing.display_name+"さんの確認事項を完了にしますか？")) return;
    saving = true;
    const controls = Array.from(el("review-form").elements);
    controls.forEach(c => c.disabled = true);
    try {
      const body = { action, employeeId: editing.employee_id, revision: editing.revision };
      if (action === "save") Object.assign(body, { queue: el("review-queue").value, context: el("review-context").value,
        nextAction: el("review-next").value, followUpOn: el("review-date").value || null });
      await API.api(endpoint, { method: "POST", body });
      const id = editing.employee_id;
      dialog.close();
      await refresh(action === "complete" ? "確認事項を完了しました。" : "確認事項を保存しました。");
      const updated = members.find(m => m.employee_id === id);
      if (updated?.bucket) { bucket = updated.bucket; render(); }
    } catch (error) {
      if (error.status === 409 || error.status === 404) {
        dialog.close();
        await refresh(error.hint || "最新の一覧から開き直してください。");
      } else {
        el("review-message").textContent = error.hint || error.message;
      }
    } finally {
      saving = false;
      controls.forEach(c => c.disabled = false);
    }
  }
  el("signing-search").oninput=render;
  el("signing-filter").onchange=render;
  el("review-add").onclick = () => open(null);
  el("review-close").onclick = () => dialog.close();
  dialog.addEventListener("cancel", e => { if (saving) e.preventDefault(); });
  el("review-person").onchange = e => populate(members.find(m => m.employee_id === e.target.value), true);
  el("review-form").onsubmit = e => { e.preventDefault(); submit("save"); };
  el("review-complete").onclick = () => submit("complete");
  el("review-list").onclick = e => {
    const row = e.target.closest("[data-employee]");
    if (row) { const m=members.find(m => m.employee_id===row.dataset.employee); if (bucket==="signing") openSigning(m); else open(m); }
    if (e.target.closest("[data-retry]")) refresh();
  };
  el("review-filters").onclick = e => {
    const button = e.target.closest("[data-bucket]");
    if (button) { bucket = button.dataset.bucket; render(); el("review-filters").querySelector('[aria-pressed="true"]').focus(); }
  };
  window.addEventListener("pageshow", e => { if (e.persisted) refresh(); });
  await refresh();
})();

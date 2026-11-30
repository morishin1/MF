(() => {
  "use strict";
  const el=id=>document.getElementById(id);
  const state=m=>m.signing?.status || "unverified";
  const labels={unverified:"締結未確認",sent:"LegalSignで本人署名待ち",gw_sent:"GWで本人署名待ち",signed:"締結確認済み",gw_signed:"現契約の署名済み記録あり"};
  const label=m=>labels[state(m)];
  function next(m,fallback) {
    if(state(m)==="sent") return "本人がLegalSignで署名後、Officeが締結を確認";
    if(state(m)==="gw_sent") return "本人がGWで契約書を確認・署名";
    if(["signed","gw_signed"].includes(state(m))) return m.bucket==="action" ? (fallback || "台帳と契約期間を照合") : "締結記録を確認";
    return fallback || "最新の署名済み原本を確認";
  }
  const dialog=el("signing-dialog"), form=el("signing-form");
  let member=null,preview=false,busy=false,action="",requestId=null,onSaved;
  const verbs={share:"本人のダッシュボードに掲載",confirm:"締結確認を記録",file:"締結済みの原本を記録",withdraw:"ダッシュボードから取り下げる"};
  function example() {
    el("signing-example-card").innerHTML=MemberContractHandoffs.card({
      title:el("signing-document").value.trim() || member.signing?.title || "雇用契約書",
      dueOn:el("signing-date").value || (state(member)==="sent"?member.signing?.dueOn:""),provider:"legalsign"},true);
  }
  function choose(mode) {
    action=mode; requestId=["share","file"].includes(mode)?crypto.randomUUID():member.signing?.previousId;
    form.reset();
    const sharing=mode==="share", proof=["confirm","file"].includes(mode), titled=sharing||mode==="file";
    el("signing-fields").hidden=false; el("signing-fields").disabled=false;
    for(const [field,show] of Object.entries({title:titled,url:sharing,date:sharing,proof,ref:proof,check:sharing||proof}))
      el("signing-"+field+"-field").hidden=!show;
    el("signing-complete-field").hidden=!(proof && member.queue && !member.completed_at);
    el("signing-document").required=titled;el("signing-url").required=sharing;
    el("signing-proof").required=proof;el("signing-check").required=sharing||proof;
    el("signing-check-label").textContent=sharing?"LegalSignの宛先がこの本人で、対象の契約書と同じ版であることを確認しました。":"署名済み書面または締結完了通知で、対象者・契約書・版が一致することを確認しました。";
    el("signing-legend").textContent=mode==="share"?"LegalSignで発行した書類を渡す":verbs[mode];
    el("signing-submit").textContent=verbs[mode];el("signing-submit").disabled=preview;
    el("signing-msg").textContent=preview?"閲覧用プレビューです。下の表示例で本人の画面を確認できます。":"";
    el("signing-example").hidden=!sharing;
    if(sharing) example();
  }
  function open(m,readOnly,callback) {
    member=m;preview=readOnly;onSaved=callback;busy=false;action="";form.reset();
    el("signing-title").textContent=m.display_name+"さんの契約";
    el("signing-summary").textContent=[label(m),m.signing?.title,m.signing?.recordedAt ? "締結確認 "+new Date(m.signing.recordedAt).toLocaleDateString("ja-JP",{timeZone:"Asia/Tokyo"}):"",m.signing?.evidence,m.signing?.documentRef,m.context].filter(Boolean).join(" ／ ");
    el("signing-fields").hidden=true;el("signing-example").hidden=false;el("signing-example").open=false;
    el("signing-msg").textContent=preview?"閲覧用プレビュー":"";
    const container=el("signing-actions");container.replaceChildren();
    const current=state(m);
    const actions=current==="sent"?["confirm","withdraw"]:current==="gw_sent"?[]:["share","file"];
    actions.forEach(key=>{
      const b=document.createElement("button");b.type="button";b.className="btn "+(key===actions[0]?"btn-primary":"btn-secondary")+" btn-sm";
      b.textContent=key==="share"?(current==="signed" || current==="gw_signed"?"次の契約を本人に渡す":"LegalSignで本人に渡す"):verbs[key];
      b.onclick=()=>choose(key);container.append(b);
    });
    if(current==="gw_sent"){
      const a=document.createElement("a");a.href="/admin-esign.html?tab=list&requestId="+encodeURIComponent(m.signing.requestId);
      a.textContent="GWの署名依頼を確認";container.append(a);
    }
    example();dialog.showModal();
  }
  el("signing-document").oninput=example;el("signing-date").oninput=example;
  el("signing-close").onclick=()=>{if(!busy) dialog.close();};
  dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
  form.onsubmit=async e=>{
    e.preventDefault();
    if(busy || preview || !action || !form.reportValidity())return;
    if(!window.confirm(member.display_name+"さんの「"+(el("signing-document").value || member.signing?.title || "契約書")+"」について「"+verbs[action]+"」を実行しますか？"))return;
    const body={action,employeeId:member.employee_id,requestId,previousId:member.signing?.previousId || null,revision:member.revision,
      title:el("signing-document").value,url:el("signing-url").value,dueOn:el("signing-date").value || null,evidence:el("signing-proof").value,
      contractRef:el("signing-ref").value,completeReview:el("signing-complete-review").checked,sameDoc:el("signing-check").checked};
    busy=true;el("signing-fields").disabled=true;el("signing-actions").inert=true;
    try {
      await API.api("/api/office/contract-reviews",{method:"POST",body});
      dialog.close();await onSaved(action==="share"?"本人のダッシュボードに署名依頼を掲載しました。":"締結状況を更新しました。");
    } catch(err) {
      if(err.status===409 || err.status===404){dialog.close();await onSaved(err.hint || "最新の状況を確認してください。");}
      else el("signing-msg").textContent=err.hint || "手続きを保存できませんでした。再度お試しください。";
    } finally {busy=false;el("signing-fields").disabled=false;el("signing-actions").inert=false;}
  };
  window.OfficeLegalSign={open,label,next};
})();

(() => {
  "use strict";
  const esc = s => KPLayout.esc(String(s ?? ""));
  function card(item, preview=false) {
    const isExternal=item.provider==="legalsign";
    const label=isExternal ? "LegalSignで確認・署名" : "契約書を確認・署名";
    const url=item.url || "";
    const validLink=isExternal ? /^https:\/\//i.test(url) : /^\/contracts\.html\?id=/.test(url);
    const button=!preview && validLink ? '<a class="btn btn-primary btn-sm" href="'+esc(url)+'"'
      +(isExternal?' target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer"':'')+'>'+label+'</a>'
      : '<button type="button" class="btn btn-primary btn-sm" disabled>'+label+'</button>';
    return '<div class="member-sign-row"><div><strong>'+esc(item.title)+'</strong>'
      +(item.dueOn?'<small>署名期限 '+esc(item.dueOn)+'</small>':'')+'</div>'+button+'</div>';
  }

  function mount(box) {
    let serial=0;
    async function refresh() {
      const run=++serial;
      try {
        const data=await API.api("/api/sign/contract-handoffs");
        if(run!==serial) return;
        if(!Array.isArray(data.pending)) throw Error("署名依頼を取得できませんでした。");
        box.hidden=!data.pending.length;
        box.innerHTML=data.pending.length ? '<h2>契約書の確認・署名 <span>'+data.pending.length+'件</span></h2>'
          + data.pending.map(item=>card(item,data.readOnly)).join("") : "";
      } catch(error) {
        if(run!==serial) return;
        box.hidden=false;
        box.innerHTML='<p>契約書の署名依頼を取得できませんでした。 <button type="button" class="btn btn-secondary btn-sm">再読み込み</button></p>';
        box.querySelector("button").onclick=refresh;
      }
    }
    refresh();
    window.addEventListener("pageshow",e=>{ if(e.persisted) refresh(); });
    document.addEventListener("visibilitychange",()=>{ if(!document.hidden) refresh(); });
    window.setInterval(()=>{ if(!document.hidden) refresh(); },60000);
  }
  window.MemberContractHandoffs={card,mount};
})();

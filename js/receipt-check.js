(async () => {
  const O = window.OfficeLayout, esc = O.esc;
  const ctx = await O.init({ active: "billing", access: "officeFinance" });
  if (!ctx) return;
  if (!O.allows(ctx.me) || !ctx.me.access?.officeFinance) { location.replace("/office/"); return; }
  const el = name => document.getElementById("rc-" + name);
  const month = el("month"), run = el("run"), close = el("close");
  const categories = { received:"受領確認済み", missing:"未着候補", difference:"金額差異", duplicate:"重複候補", new:"新規候補", review:"個別照合" };
  const choices = { "":"未確認", waiting:"回答待ち", ok:"確認済み", none:"今月は対象外" };
  const resolved = r => ["ok","none"].includes(r.decision);
  const date = v => v ? new Date(v).toLocaleString("ja-JP", { timeZone:"Asia/Tokyo", dateStyle:"short", timeStyle:"short" }) : "";
  const today = new Date(Date.now()+9*3600000).toISOString().slice(0,7);
  const param = new URLSearchParams(location.search).get("month");
  month.value = /^20\d\d-(0[1-9]|1[012])$/.test(param) ? param : today;
  document.getElementById("receipt").hidden = false;
  let view, busy = false, pause = false, filter = "", failed = false;
  const api = body => API.api("/api/office/receipt-check", { method:"POST", body, invalidates:[] });
  function controls() {
    month.disabled = busy;
    run.disabled = busy || !view || failed;
    el("reload").disabled = busy;
    close.disabled = busy || failed || view?.pending || !!view?.closedAt || !view?.rows.length || !view.rows.every(resolved);
    for (const s of el("rows").querySelectorAll("select")) s.disabled = busy || failed || view.pending || !!view.closedAt;
  }
  function render() {
    const v = view;
    el("result").hidden = !v?.rows.length || v.pending;
    run.textContent = v?.pending ? "チェックを再開" : v?.scannedAt ? "再チェック" : "請求書チェックを実行";
    if (!v) return;
    el("status").textContent = v.pending ? "チェックは途中です" : v.closedAt ?
      "確認完了　" + v.closedBy + "　" + date(v.closedAt) : v.scannedAt ?
      "最終チェック　" + v.scannedBy + "　" + date(v.scannedAt) : "この支払月はまだチェックしていません";
    el("note").textContent = v.pending ? "再開すると未処理のメールから続けます。" :
      !v.scannedAt ? "実行ボタンを押したときだけ受信分を取得します。" :
      "複数の判定に該当する場合があります。個別照合は経営担当者に台帳の行番号を伝えてください。";
    if (el("result").hidden) return;
    const left = v.rows.filter(r=>!resolved(r)).length;
    el("filters").innerHTML = Object.entries(categories).map(([k,label])=>{
      const n = v.rows.filter(r=>r.flags.includes(k)).length;
      return '<button type="button" class="of-tile '+(n && k !== "received" ? "rc-hot" : "")+'" data-filter="'+k+'" aria-pressed="'+(k===filter)+'"><span class="lb">'+label+'</span><span class="val">'+n+'<small> 件</small></span></button>';
    }).join("");
    const rows=v.rows.filter(r=>(!filter || r.flags.includes(filter)) && (!el("open").checked || !resolved(r)));
    el("count").textContent=(categories[filter]||"すべて")+"　"+rows.length+"件";
    el("progress").textContent=v.closedAt ? "全件確認済み" : "残り "+left+" 件 ／ 全 "+v.rows.length+" 件";
    el("rows").innerHTML = rows.map(r=>{
      const tags=r.flags.map(f=>O.pill(categories[f]||"支払日超過", f==="received"?"ok":f==="due"?"danger":"attention")).join("");
      const source=[r.source,r.due?"支払予定 "+r.due:""].filter(Boolean).join("　");
      const opts=Object.entries(choices).map(([k,l])=>'<option value="'+k+'" '+(k===r.decision?"selected":"")+'>'+l+'</option>').join("");
      return '<article class="of-panel"><div><b>'+esc(r.label)+'</b><div class="of-muted">'+esc(source)+'</div></div><div>'+tags+
        '<div class="of-muted">前月 '+esc(r.previous||"記録なし")+' ／ 当月 '+esc(r.current||"空欄")+'</div></div><div><select aria-label="'+esc(r.label)+' の確認結果" data-row="'+esc(r.id)+'">'+opts+
        '</select><div class="of-muted">'+esc([r.by,date(r.at)].filter(Boolean).join("　"))+'</div></div></article>';
    }).join("") || '<div class="of-panel">該当する項目はありません。</div>';
    controls();
  }
  async function send(action,extra={}) {
    if (busy) return;
    busy=true; pause=false; failed=false;
    el("error").hidden=true;
    const scan=action==="start" || action==="next";
    el("pause").hidden=!scan; el("pause").disabled=false;
    if (action==="read") { view=null; render(); }
    controls();
    el("status").textContent=scan?"受信分と支払い一覧を照合しています…":action==="read"?"前回の結果を読み込んでいます…":"確認結果を保存しています…";
    el("note").textContent=scan?"この画面を開いたままお待ちください。途中で止めても再開できます。":"";
    try {
      let step=0;
      do {
        view=await api({month:month.value,action,version:view?.version||"",...extra});
        if(!view || view.month!==month.value || !Array.isArray(view.rows)) throw new Error();
        if(!scan || !view.pending || pause || ++step>=20) break;
        action="next";
        el("status").textContent="チェック中　"+step+" 回分の処理を保存しました";
        await new Promise(resolve=>setTimeout(resolve,1200));
      } while(!pause);
    } catch(e) {
      failed=true;
      el("error").hidden=false;
      el("error").textContent=e.hint || "結果を取得できませんでした。結果を再表示してください。";
    } finally {
      busy=false; el("pause").hidden=true;
      render(); controls();
      if(failed)el("status").textContent="最新の処理結果は未確認です";
    }
  }
  function reset(){filter="";el("open").checked=false}
  month.onchange=()=>{
    if(!/^20\d\d-(0[1-9]|1[012])$/.test(month.value)){month.value=view?.month||today;return}
    history.replaceState(null,"","?month="+month.value);
    reset();send("read");
  };
  el("filters").onclick=e=>{const k=e.target.closest("[data-filter]")?.dataset.filter;if(k){filter=k===filter?"":k;el("open").checked=false;render()}};
  el("open").onchange=render;
  el("reset").onclick=()=>{reset();render()};
  el("rows").onchange=e=>{if(e.target.dataset.row)send("review",{row:e.target.dataset.row,decision:e.target.value})};
  el("reload").onclick=()=>send("read");
  el("pause").onclick=()=>{pause=true;el("pause").disabled=true;el("status").textContent="処理中の分を保存して停止します…"};
  run.onclick=()=>{
    if(view?.closedAt && !confirm("再チェックすると完了記録を履歴に残し、再度確認できる状態に戻します。続けますか？"))return;
    reset();send(view?.pending?"next":"start");
  };
  close.onclick=()=>{if(confirm(month.value+" の全件確認を完了し、確認者と日時を記録しますか？"))send("close")};
  await send("read");
})();

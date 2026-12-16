// 試作専用。日付は日本時間の暦日で統一し、外部データを扱わない。
const samples = [
  ['A','SES費用',600000,15,'未対応','担当A'],
  ['B','保守費用',50000,16,'未対応','担当B'],
  ['C','開発費用',300000,16,'対応中','担当A'],
  ['D','スペース利用料',80000,20,'未対応','担当B'],
  ['E','SES費用',650000,25,'発行済み','担当A']
].map(([id,item,amount,day,status,owner]) => ({
  company:id+'株式会社', item, amount, due:'2026-12-'+day, status, owner, payment:'2027-01-31'
}));
const steps = [
  ['取引情報の確認','営業','契約成立時','契約書と請求先・対象期間を照合する'],
  ['管理シートへ登録','営業','取引確認後','品名・数量・金額・税区分と両期限を入力する'],
  ['予定表に反映','経理','登録後','元の行と予定表の件数・金額が一致することを確認する'],
  ['発行期限の仕分け','経理','毎朝','期限超過と本日期限を優先し、未設定の期限を確認する'],
  ['担当者に依頼','経理責任者','作業開始前','対象・期限・完了条件を伝え、担当者の受諾を確認する'],
  ['請求内容の確認','経理','発行前','契約・税額・宛先を照合し、不備があれば保留する'],
  ['請求書の作成・発行','発行担当','発行期限まで','重複がないことと承認を確認し、発行番号を記録する'],
  ['取引先へ送付','発行担当','発行後','指定の方法で送付し、送付先と日時を記録する'],
  ['入金確認','経理','支払期限','入金額を照合し、差額や未入金を担当者へ報告する'],
  ['完了・履歴保存','経理責任者','入金確認後','証憑と対応履歴の保存を確認し、依頼を完了する']
];
const labels = ['期限超過','本日期限','期限間近','発行予定','期限未設定','発行済み'];
export function classify(row, base, horizon=3) {
  if (['発行済み','入金待ち','完了'].includes(row.status)) return 5;
  if (!row.due) return 4;
  const days = (Date.parse(row.due)-Date.parse(base))/86400000;
  return days<0 ? 0 : days===0 ? 1 : days<=horizon ? 2 : 3;
}

export function mount(live = false) {
  const root = document.getElementById('finance-view');
  const get = id => root.querySelector('#'+id);
  root.innerHTML = `
    <style>
      #finance-view [hidden]{display:none!important}
      #finance-view .strip{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin:14px 0}
      #finance-view .metric{flex:1 0 100px;justify-content:space-between;padding:10px}
      #finance-view .metric strong{font-size:19px}
      #finance-view [aria-pressed=true]{outline:2px solid var(--primary)}
      #finance-view .tag{padding:4px 8px;border-radius:6px;background:#edf2f7;color:#334155;font-weight:600}
      #finance-view .d0{background:#fff1f2;color:#ad1834}
      #finance-view .d1{background:#fff4df;color:#994000}
      #finance-view .d2{background:#fff9ce;color:#795600}
      #finance-view .d3{background:#eaf4ff;color:#18589a}
      #finance-view .d5{background:#e4f7ef;color:#09634a}
      #finance-view details{border-top:1px solid var(--border);padding:12px 0}
      #finance-view summary{cursor:pointer;font-weight:600}
      #finance-view summary small{float:right;color:#53647a}
      #finance-view label{flex:1 1 145px}
      #finance-view table{white-space:nowrap;width:100%}
      #finance-view td,#finance-view th{padding:12px 8px;text-align:left;border-bottom:1px solid var(--border)}
      #finance-view .money{text-align:right;font-variant-numeric:tabular-nums}
      #finance-view dialog{border:0;border-radius:14px;padding:24px;width:min(420px,90vw);color:var(--text)}
      #finance-view dialog::backdrop{background:#14284466}
    </style>
    <section class="card">
      <a href="#documents">← 社内文書に戻る</a>
      <div class="strip"><a class="btn btn-secondary" href="#finance">経理業務の全体図</a>
        ${live?'<a class="btn btn-primary" href="#office-plan">請求書発行予定表</a>':''}
        <a class="btn btn-secondary" href="#schedule">仮データで試す</a></div>
      <section id="real" hidden></section><p id="sample-note" class="muted">操作例は仮データです。仮データからの発行・送付・通知は行いません。</p>
      <div id="flow">
        <h2>請求書発行業務チャート</h2>
        <p>登録 → 期限管理 → 発行・送付 → 入金確認</p>
        <p class="muted">工程を開くと、担当・期限・完了条件を確認できます（仮マニュアル）。</p>
        ${steps.map(([title,owner,time,task],i)=>`<details>
          <summary><small>${owner}</small>${String(i+1).padStart(2,'0')}　${title}</summary>
          <p>${time} ｜ ${task}。</p>
          <a href="${live?"#office-plan":"#schedule"}">予定表で確認</a>　${i<3?'管理シート（接続状況は予定表で確認）':i===4?'<a href="index.html">GWホーム</a>':i>=6&&i<=7?'Board（直接発行は未接続）':''}
        </details>`).join('')}
      </div>
      <div id="plan">
        <h2>請求書発行予定表</h2>
        <div class="strip">
          <label>検証用の基準日（日本時間）<input type="date" id="base" value="2026-12-16"></label>
          <label>会社名・担当者<input id="find" type="search" placeholder="例　担当A"></label>
          <label>発行期限<input type="date" id="due"></label>
          <label>対応状況<select id="status"><option value="">すべて</option>${[...new Set(samples.map(r=>r.status))].map(s=>'<option>'+s+'</option>').join('')}</select></label>
        </div>
        <div class="strip" id="counts"></div>
        <div class="strip"><strong id="total" aria-live="polite"></strong><button class="btn btn-secondary btn-sm" id="reset">絞り込み解除</button></div>
        <div style="overflow:auto"><table><thead><tr>${['会社名','品名','金額（税込）','発行期限','期限区分','対応状況','担当者','支払期限'].map((s,i)=>'<th class="'+(i===2?'money':'')+'">'+s+'</th>').join('')}</tr></thead><tbody id="rows"></tbody></table></div>
        <p class="muted">会社名から詳細を確認できます。期限間近は翌日から3日以内です。</p>
        <dialog id="detail"><form method="dialog"><button class="btn btn-secondary" style="float:right">閉じる</button></form><div id="summary"></div></dialog>
      </div>
    </section>`;
  let selected = -1;
  function render() {
    const base = get('base').value || '2026-12-16';
    const q = get('find').value.trim().toLowerCase();
    const matches = samples.filter(r => (r.company+r.owner).toLowerCase().includes(q)
      && (!get('status').value || r.status===get('status').value)
      && (!get('due').value || r.due===get('due').value))
      .sort((a,b)=>(a.due||'Z').localeCompare(b.due||'Z'));
    const rows = matches.filter(r=>selected<0 || classify(r,base)===selected);
    get('counts').innerHTML = labels.map((label,i)=>`<button class="btn metric d${i}" aria-pressed="${selected===i}" data-filter="${i}">${label}<strong>${matches.filter(r=>classify(r,base)===i).length}</strong></button>`).join('');
    get('total').textContent = (labels[selected]||'すべて')+'　'+rows.length+'件 / 検索結果 '+matches.length+'件';
    get('rows').innerHTML = rows.map(r=>{
      const k = classify(r,base);
      return `<tr><td><button class="btn btn-secondary btn-sm" data-row="${samples.indexOf(r)}">${r.company}</button></td>
        <td>${r.item}</td><td class="money">${r.amount.toLocaleString('ja-JP')}円</td><td>${r.due||'未設定'}</td>
        <td>${k===5?'—':'<span class="tag d'+k+'">'+labels[k]+'</span>'}</td><td>${r.status}</td><td>${r.owner}</td><td>${r.payment}</td></tr>`;
    }).join('') || '<tr><td colspan="8">該当する請求はありません</td></tr>';
  }
  get('plan').oninput = render;
  get('counts').onclick = e=>{
    const b=e.target.closest('button');
    if (!b) return;
    selected = selected===+b.dataset.filter ? -1 : +b.dataset.filter;
    render();
  };
  get('reset').onclick = ()=>{
    selected=-1;
    for (const id of ['find','due','status']) get(id).value='';
    render();
  };
  get('rows').onclick = e=>{
    const button=e.target.closest('button');
    if (!button) return;
    const r=samples[button.dataset.row];
    get('summary').innerHTML=`<h2>${r.company}</h2><p>仮データ ｜ ${r.owner}・${r.status}</p>
      <p>2026年12月分　${r.item}　1式<br>税込 ${r.amount.toLocaleString('ja-JP')}円</p>
      <p>発行期限　${r.due}<br>支払期限　${r.payment}</p>
      <p>${classify(r,get('base').value)===5?'送付履歴と入金状況を確認してください。':'契約金額・税区分・送付先を確認してください。'}</p>
      <a href="#finance" id="manual">発行手順を確認</a>`;
    get('manual').onclick=()=>get('detail').close();
    get('detail').showModal();
  };
  const openLive = live ? officePlan(get('real')) : null;
  function navigate() {
    const real = live && location.hash==='#office-plan';
    get('real').hidden=!real;
    get('sample-note').hidden=real;
    if (real) openLive();
    const plan = location.hash==='#schedule';
    root.hidden = !real && !plan && location.hash!=='#finance';
    document.getElementById('general-docs').hidden=!root.hidden;
    get('flow').hidden=plan||real;
    get('plan').hidden=!plan;
    if (plan) render();
  }
  window.addEventListener('hashchange',navigate);
  navigate();
}

function officePlan(root) {
  const esc=x=>KPLayout.esc(String(x??''));
  const month=new URLSearchParams(location.search).get('month');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(new Date());
  root.innerHTML=`<h2>請求書発行予定表 ｜ GW月次業務</h2>
    <div class="strip"><label>対象月<input type="month"></label><button class="btn btn-secondary">更新</button>
      <a data-month>月次業務で作成・送付を記録</a><a href="/calendar.html">カレンダー・引継ぎ</a></div>
    <p>現場契約ごとの進捗です。金額は精算計算値です。請求書の発行・送付はBoardで行ってください。</p>
    <p role="status"></p><a data-sheet hidden target="_blank" rel="noopener noreferrer">月初シートを開く</a><div class="strip"><label>取引先・要員・担当者・管理番号<input type="search"></label>
    <label>発行期限<input type="date"></label><label>進捗<select><option value="">すべて</option>
    ${['確認中','稼働確認済み','作成済み','送付済み'].map(s=>'<option>'+s+'</option>').join('')}</select></label></div>
    <div class="strip" data-counts></div><div style="overflow:auto" data-table></div>
    <dialog><button class="btn btn-secondary" style="float:right">閉じる</button><div></div></dialog>`;
  const q=s=>root.querySelector(s);
  const period=q('[type=month]'), search=q('[type=search]'), due=q('[type=date]'), status=q('select');
  const message=q('[role=status]'), box=q('dialog'), detail=q('dialog div');
  period.value=month||today.slice(0,7);
  if(!period.value) period.value=today.slice(0,7);
  let data,filter=-1,seq=0;
  const endpoint=()=>'/api/office/invoice-plan?month='+encodeURIComponent(period.value);
  const money=r=>r.amount==null?'未確定':Number(r.amount).toLocaleString('ja-JP')+'円';
  const bucket=r=>['作成済み','送付済み'].includes(r.status)?5:classify(r,data.today);
  const titles=labels.slice(0,5).concat('作成・送付済み');
  async function refresh(){
    const n=++seq;
    data=null;
    q("[data-sheet]").hidden=true;
    box.close();
    q('[data-counts]').replaceChildren();
    q('[data-table]').replaceChildren();
    q('[data-month]').href='/office/monthly.html?month='+period.value+'&tag=invoice';
    if(!period.value){message.textContent='対象月を選択してください。';return;}
    message.textContent='月次業務を確認中…';
    try {
      const result=await API.api(endpoint());
      if(n!==seq) return;
      data=result;
      if(result.sheetUrl){
        q("[data-sheet]").href=result.sheetUrl;
        q("[data-sheet]").hidden=false;
      }
      message.textContent=data.sheet+(data.readOnly?' ｜ 閲覧専用':'');
      render();
    } catch(e){if(n===seq) message.textContent=e.hint||'月次業務を取得できません。権限と接続を確認してください。';}
  }
  function render(){
    if(!data)return;
    const matches=data.rows.filter(r=>[r.company,r.item,r.owner,r.ref].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())
      &&(!due.value||due.value===r.due)&&(!status.value||status.value===r.status))
      .sort((a,b)=>(a.due||'Z').localeCompare(b.due||'Z'));
    const rows=matches.filter(r=>filter<0||bucket(r)===filter);
    q('[data-counts]').innerHTML=titles.map((s,i)=>`<button class="btn metric d${i}" data-i="${i}" aria-pressed="${filter===i}">${s}<strong>${matches.filter(r=>bucket(r)===i).length}</strong></button>`).join('');
    q('[data-table]').innerHTML=`<p>${filter<0?'すべて':titles[filter]}　${rows.length}件</p><table>
      <thead><tr>${['上位先・現場','要員','精算額','発行期限','期限区分','Board進捗','担当者','シート提出期限（参考）'].map(s=>'<th>'+s+'</th>').join('')}</tr></thead>
      <tbody>${rows.map((r,i)=>`<tr><td><button class="btn btn-secondary btn-sm" data-row="${i}">${esc(r.company)}</button></td>
      <td>${esc(r.item)}</td><td class="money">${money(r)}</td><td>${esc(r.due||'未設定')}</td>
      <td><span class="tag d${bucket(r)}">${titles[bucket(r)]}</span></td><td>${esc(r.status)}</td>
      <td>${esc(r.owner||'未設定')}${r.waiting?'（受諾待ち）':''}</td><td>${esc(r.candidate?.rule||'照合なし')}</td></tr>`).join('')}</tbody></table>`;
    q('[data-table]').onclick=e=>{
      const b=e.target.closest('button');
      if(b) show(rows[+b.dataset.row]);
    };
  }
  async function show(r){
    const n=seq;
    detail.innerHTML=`<h2>${esc(r.company)}</h2><p>${esc(r.item)} ｜ ${money(r)} ｜ ${esc(r.status)}</p>
      <p>${r.candidate?esc(r.candidate.kind+' '+r.candidate.line+'行目（候補） 提出期限 '+r.candidate.rule+' ／ 作成 '+r.candidate.created+' ／ 送付 '+r.candidate.sent):'月初シートの照合候補なし'}</p>
      <p>管理番号 ${esc(r.ref)} ｜ 担当 ${esc(r.owner||'未設定')}</p>
      <p>完了条件　Boardで作成・送付し、月次業務に両方の記録を残す</p>
      <p>${r.task?.status==='done'&&r.status!=='送付済み'?'タスク完了済み・送付記録を確認してください。':''}</p>
      <div data-action></div><p role="alert"></p>`;
    box.showModal();
    const action=q('[data-action]'),alert=q('[role=alert]');
    if(data.readOnly||bucket(r)===5)return;
    if(!r.progress){alert.textContent='先に月次業務で進捗を登録してください。';return;}
    const op=crypto.randomUUID();
    if(r.candidate && [r.candidate.created,r.candidate.sent].includes('済')){
      alert.textContent='月初シートに作成・送付の記録があります。二重作業を防ぐため、月次業務で確認してください。';return;
    }
    if(!r.task){
      action.innerHTML=`<label>発行期限<input type="date" required value="${esc(r.due)}"></label>
        <button class="btn btn-primary">自分のタスクに登録</button>`;
    }else{
      if(r.waiting||!r.task.mine||!['todo','doing'].includes(r.task.status)){
        alert.textContent=r.waiting?'受諾待ちです。カレンダーで確認できます。':'担当者がカレンダーで管理します。';return;
      }
      action.innerHTML='<a href="/calendar.html?date='+encodeURIComponent(r.due||today)+'">予定を調整</a>';
      try{
        const people=[];
        for(let offset=0;;offset+=100){
          const page=await API.api('/api/tasks/handoffs?view=people&offset='+offset);
          if(n!==seq||!action.isConnected)return;
          people.push(...page.rows);
          if(!page.more)break;
        }
        action.insertAdjacentHTML('beforeend',`<label>引継ぎ先（経理・月次業務権限が必要）<select><option value="">選択してください</option>
          ${people.map(p=>'<option value="'+esc(p.id)+'">'+esc(p.display_name)+'</option>').join('')}</select></label>
          <label><input type="checkbox"> 期限と作業内容を共有し、依頼者が最終確認します</label>
          <button class="btn btn-primary">引継ぎを依頼</button>`);
      }catch{alert.textContent='担当者を取得できません。';return;}
    }
    const btn=action.querySelector('button');
    btn.onclick=async()=>{
      const body=r.task?{action:'request',recipient:action.querySelector('select').value,confirm:action.querySelector('input').checked,op,version:r.task.version}
        :{action:'create',due:action.querySelector('input').value};
      if(r.task?(!body.confirm||!body.recipient):!body.due){alert.textContent='必要な項目を入力してください。';return;}
      btn.disabled=true;
      try{
        await API.api(endpoint(),{method:'POST',body:{...body,contract:r.contract}});
        if(n===seq) await refresh();
      }catch(e){alert.textContent=e.hint||'登録できません。権限と最新の進捗を確認してください。';btn.disabled=false;}
    };
  }
  q('dialog button').onclick=()=>box.close();
  q('button').onclick=period.onchange=refresh;
  search.oninput=due.oninput=status.onchange=render;
  q('[data-counts]').onclick=e=>{
    const b=e.target.closest('button');
    if(b){filter=filter===+b.dataset.i?-1:+b.dataset.i;render();}
  };
  return refresh;
}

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

export function mount() {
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
        <a class="btn btn-secondary" href="#schedule">請求書発行予定表</a></div>
      <p class="muted">試作版・仮データ ｜ 管理シート未接続。発行・送付・通知は行いません。</p>
      <div id="flow">
        <h2>請求書発行業務チャート</h2>
        <p>登録 → 期限管理 → 発行・送付 → 入金確認</p>
        <p class="muted">工程を開くと、担当・期限・完了条件を確認できます（仮マニュアル）。</p>
        ${steps.map(([title,owner,time,task],i)=>`<details>
          <summary><small>${owner}</small>${String(i+1).padStart(2,'0')}　${title}</summary>
          <p>${time} ｜ ${task}。</p>
          <a href="#schedule">予定表で確認</a>　${i<3?'管理シート（未接続）':i===4?'<a href="index.html">GWホーム</a>':i>=6&&i<=7?'発行システム（未接続）':''}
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
  function navigate() {
    const plan = location.hash==='#schedule';
    root.hidden = !plan && location.hash!=='#finance';
    document.getElementById('general-docs').hidden=!root.hidden;
    get('flow').hidden=plan;
    get('plan').hidden=!plan;
    if (plan) render();
  }
  window.addEventListener('hashchange',navigate);
  navigate();
}

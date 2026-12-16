const boardLink='<a class="btn btn-primary" href="https://the-board.jp/" target="_blank" rel="noopener noreferrer">Boardを開く ↗</a>';
const workStates=['未対応','受諾待ち','対応中','確認待ち','請求済','送付記録あり','確認済み'];
const labels=['期限超過','本日期限','期限間近','対応予定','期限未設定','確認済み'];
export function classify(row,base) {
  if (row.verified)return 5;
  if (!row.due)return 4;
  const days=(Date.parse(row.due)-Date.parse(base))/86400000;
  return days<0?0:days===0?1:days<=3?2:3;
}
export function mount(live=false){
  const root=document.getElementById('finance-view');
  root.innerHTML=`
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
      #finance-view dialog{border:0;border-radius:14px;padding:24px;width:min(420px,90vw);color:var(--text)}
      #finance-view dialog::backdrop{background:#14284466}
    </style>
    <section class="card">
      <div class="strip"><a href="#documents">← 社内文書</a>
      ${live?'<a class="btn btn-secondary" href="#office-plan">請求対応</a>':''}
      <a class="btn btn-secondary" href="#finance">業務の流れ</a>${boardLink}</div>
      <div id="flow">
        <h2>請求業務の流れ</h2>
        <details open><summary>1　GWで担当者と対応期限を決める</summary>
        <p>経理担当者が対象月・現場・要員を確認し、自分のタスクに登録します。引継ぎ先の受諾までは依頼者が担当します。</p>
        <a href="/calendar.html">カレンダーで引継ぎを確認</a></details>
        <details open><summary>2　Boardで請求書を作成・送付する</summary>
        <p>担当者が期限までに宛先・金額・既存の請求書を確認し、Boardで発行・送付します。請求済みでも送付履歴は別途確認してください。</p></details>
        <details open><summary>3　Boardで入金を確認し、GWで結果を共有する</summary>
        <p>支払期限にBoardで入金を照合します。差額や未入金などの要確認事項を依頼者に報告し、GWのタスクで対応を完了します。</p></details>
      </div><section id="real" hidden></section>
    </section>`;
  const real=root.querySelector('#real');
  const refresh=live?officePlan(real):null;
  function navigate(){
    const plan=live&&['#office-plan','#schedule'].includes(location.hash);
    root.hidden=!plan&&location.hash!=='#finance';
    document.getElementById('general-docs').hidden=!root.hidden;
    root.querySelector('#flow').hidden=!!plan;
    real.hidden=!plan;
    if(plan)refresh();
  }
  window.addEventListener('hashchange',navigate);
  navigate();
}

function officePlan(root) {
  const esc=x=>KPLayout.esc(String(x??''));
  const month=new URLSearchParams(location.search).get('month');
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Tokyo'}).format(new Date());
  root.innerHTML=`<h2>請求対応・未確認一覧</h2>
    <div class="strip"><label>対象月<input type="month"></label><button class="btn btn-secondary">更新</button>
      <a data-month>月次業務を確認</a><a href="/calendar.html">カレンダー・引継ぎ</a></div>
    <div class="strip"><strong data-summary aria-live="polite"></strong>
      <button class="btn btn-secondary btn-sm" data-prev hidden></button></div>
    <div class="strip" data-scopes></div>
    <p class="muted">請求済みでも、送付記録と最終確認がそろうまで未確認に残ります。入金管理はBoardで行います。</p>
    <p role="status"></p><a data-sheet hidden target="_blank" rel="noopener noreferrer">月初シートを開く</a><div class="strip"><label>取引先・要員・担当者・管理番号<input type="search"></label>
    <label>対応期限<input type="date"></label><label>進捗<select><option value="">すべて</option>
    ${workStates.map(s=>'<option>'+s+'</option>').join('')}</select></label></div>
    <div class="strip" data-counts></div><div style="overflow:auto" data-table></div>
    <dialog><button class="btn btn-secondary" style="float:right">閉じる</button><div></div></dialog>`;
  const q=s=>root.querySelector(s);
  const period=q('[type=month]'), search=q('[type=search]'), due=q('[type=date]'), status=q('select');
  const message=q('[role=status]'), box=q('dialog'), detail=q('dialog div');
  period.value=month||today.slice(0,7);
  if(!period.value) period.value=today.slice(0,7);
  let data,filter=-1,seq=0,scope=0;
  const scopes=[
    ['未確認',r=>!r.verified],['自分の未確認',r=>!r.verified&&r.task?.mine],
    ['担当・期限未設定',r=>!r.verified&&(!r.owner||!r.due)],
    ['受諾待ち',r=>r.waiting],['送付記録なし',r=>!r.sent],
    ['最終確認待ち',r=>!r.verified&&!r.missing.length],['確認済み',r=>r.verified],['すべて',()=>true]
  ];
  function reset(){
    filter=-1;scope=0;
    search.value=due.value=status.value='';
  }
  async function previous(n){
    const date=new Date(period.value+'-01T00:00:00Z');
    date.setUTCMonth(date.getUTCMonth()-1);
    const prev=date.toISOString().slice(0,7);
    const button=q('[data-prev]');
    button.hidden=false;
    button.textContent=prev+' を確認中…';
    button.onclick=()=>{period.value=prev;reset();refresh();};
    try{
      const result=await API.api('/api/office/invoice-plan?month='+prev);
      if(n===seq)button.textContent=prev+' 未確認 '+result.rows.filter(r=>!r.verified).length+'件 →';
    } catch {if(n===seq)button.textContent=prev+' 取得失敗・確認する →';}
  }
  const endpoint=()=>'/api/office/invoice-plan?month='+encodeURIComponent(period.value);
  const bucket=r=>classify(r,data.today);
  const titles=labels;
  async function refresh(){
    const n=++seq;
    data=null;
    q('[data-summary]').textContent='';
    q('[data-prev]').hidden=true;
    q('[data-scopes]').replaceChildren();
    q("[data-sheet]").hidden=true;
    box.close();
    q('[data-counts]').replaceChildren();
    q('[data-table]').replaceChildren();
    q('[data-month]').href='/office/monthly.html?month='+period.value;
    if(!period.value){message.textContent='対象月を選択してください。';return;}
    message.textContent='月次業務を確認中…';
    try {
      const result=await API.api(endpoint());
      if(n!==seq) return;
      data=result;
      previous(n);
      if(result.sheetUrl){
        q("[data-sheet]").href=result.sheetUrl;
        q("[data-sheet]").hidden=false;
      }
      message.textContent=data.boardNote+" ｜ "+data.sheet+(data.readOnly?' ｜ 閲覧専用':'');
      render();
    } catch(e){if(n===seq) message.textContent=e.hint||'月次業務を取得できません。権限と接続を確認してください。';}
  }
  function render(){
    if(!data)return;
    const count=data.rows.filter(r=>!r.verified).length;
    q('[data-summary]').textContent=data.rows.length?'未確認 '+count+'件 ／ 対象 '+data.rows.length+'件':'対象データなし。月次業務を確認してください。';
    q('[data-scopes]').innerHTML=scopes.map(([label,test],i)=>`<button data-s="${i}" class="btn btn-sm ${scope===i?'btn-primary':'btn-secondary'}" aria-pressed="${scope===i}">${label} ${data.rows.filter(test).length}</button>`).join('');
    const matches=data.rows.filter(scopes[scope][1]).filter(r=>[r.company,r.item,r.owner,r.ref].join(' ').toLowerCase().includes(search.value.trim().toLowerCase())
      &&(!due.value||due.value===r.due)&&(!status.value||status.value===r.status))
      .sort((a,b)=>Number(a.verified)-Number(b.verified)||a.priority-b.priority||(a.due||'Z').localeCompare(b.due||'Z'));
    const rows=matches.filter(r=>filter<0||bucket(r)===filter);
    q('[data-counts]').innerHTML=titles.slice(0,5).map((s,i)=>`<button class="btn metric d${i}" data-i="${i}" aria-pressed="${filter===i}">${s}<strong>${matches.filter(r=>bucket(r)===i).length}</strong></button>`).join('');
    q('[data-counts]').hidden=scope===6;
    q('[data-table]').innerHTML=`<p>${filter<0?scopes[scope][0]:titles[filter]}　${rows.length}件</p><table>
      <thead><tr>${['上位先・現場','要員','次の確認','担当者','対応期限','期限区分','対応状況','Board（参照）','シート提出期限（参考）'].map(s=>'<th>'+s+'</th>').join('')}</tr></thead>
      <tbody>${rows.map((r,i)=>`<tr><td><button class="btn btn-secondary btn-sm" data-row="${i}">${esc(r.company)}</button></td>
      <td>${esc(r.item)}</td><td>${r.verified?'確認済み':esc(r.missing[0]||'最終確認')}${r.missing.length>1?' ほか'+(r.missing.length-1)+'件':''}</td>
      <td>${esc(r.owner||'未設定')}</td><td>${esc(r.due||'未設定')}</td>
      <td><span class="tag d${bucket(r)}">${titles[bucket(r)]}</span></td><td>${esc(r.status)}</td>
      <td>${esc(r.board||'未接続')}</td><td>${esc(r.candidate?.rule||'照合なし')}</td></tr>`).join('')}</tbody></table>`;
    if(!rows.length) q('[data-table]').insertAdjacentHTML('beforeend','<p>該当する業務はありません。</p>');
    q('[data-table]').onclick=e=>{
      const b=e.target.closest('button');
      if(b) show(rows[+b.dataset.row]);
    };
  }
  async function show(r){
    const n=seq;
    detail.innerHTML=`<h2>${esc(r.company)}</h2><p>${esc(r.item)} ｜ ${esc(r.status)}</p>
      <ul>${r.missing.map(x=>'<li>'+esc(x)+'</li>').join('')}</ul>
      ${r.review?'<p>最終確認　'+esc(r.review.name)+'　'+esc(new Date(r.review.at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'}))+'</p>':''}
      <div class="strip"><a href="${esc(q('[data-month]').href)}">月次業務を確認</a><a href="/calendar.html">タスク・引継ぎ</a></div>
      <p>${r.candidate?esc(r.candidate.kind+' '+r.candidate.line+'行目（候補） 提出期限 '+r.candidate.rule+' ／ 作成 '+r.candidate.created+' ／ 送付 '+r.candidate.sent):'月初シートの照合候補なし'}</p>
      <p>管理番号 ${esc(r.ref)} ｜ 担当 ${esc(r.owner||'未設定')}</p>
      <p>Board（参照）　${esc(r.board||"未接続")}</p><p>Boardで請求・送付状況を確認し、依頼者へ結果を報告してください。</p>${boardLink}
      <p>${r.task?.status==='done'&&!r.sent?'タスク完了済み・送付記録を確認してください。':''}</p>
      <div data-action></div><p role="alert"></p>`;
    box.showModal();
    const action=q('[data-action]'),alert=q('[role=alert]');
    if(data.readOnly||bucket(r)===5)return;
    if(!r.missing.length){
      action.innerHTML='<label><input type="checkbox"> Boardの送付履歴と対象・宛先を確認しました</label><button class="btn btn-primary" disabled>最終確認を記録</button>';
      const check=action.querySelector('input'),save=action.querySelector('button');
      check.onchange=()=>{save.disabled=!check.checked;};
      save.onclick=async()=>{
        if(!check.checked)return;
        save.disabled=check.disabled=true;
        try{
          await API.api(endpoint(),{method:'POST',body:{action:'verify',contract:r.contract,version:r.version,checked:true}});
          if(n===seq)await refresh();
        }catch(e){alert.textContent=e.hint||'確認を保存できません。再読み込みしてください。';check.disabled=false;check.checked=false;}
      };
      return;
    }
    if(r.status==='確認待ち'||r.created||r.sent||r.status==='請求済'){
      alert.textContent='Boardの履歴とGWの進捗を確認してください。';return;
    }
    if(!r.progress){alert.textContent='先に月次業務で進捗を登録してください。';return;}
    const op=crypto.randomUUID();
    if(!r.task){
      action.innerHTML=`<label>対応期限<input type="date" required value="${esc(r.due)}"></label>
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
  q('button').onclick=refresh;
  period.onchange=()=>{reset();refresh();};
  q('[data-scopes]').onclick=e=>{
    const b=e.target.closest('button');
    if(b){reset();scope=+b.dataset.s;render();}
  };
  search.oninput=due.oninput=status.onchange=render;
  q('[data-counts]').onclick=e=>{
    const b=e.target.closest('button');
    if(b){filter=filter===+b.dataset.i?-1:+b.dataset.i;render();}
  };
  return refresh;
}

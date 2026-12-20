(async()=>{
  const $=id=>document.getElementById(id), root=$('work'), esc=x=>KPLayout.esc(String(x??''));
  const labels={pending:'承認待ち',running:'作成中',returned:'差し戻し',accepted:'採用',rejected:'却下',failed:'作成失敗',cancelled:'取消済み',
    match:'候補抽出',decision:'候補判定',schedule:'定期設定',register:'登録',toggle:'稼働状態変更',request:'依頼',resubmit:'再提出',cancel:'取消'};
  const yen=x=>x==null?'未入力':x.toLocaleString('ja-JP')+'円';
  const date=x=>new Date(x).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'});
  const button=(action,label,id)=>'<button type="button" data-action="'+action+'" data-id="'+esc(id)+'">'+label+'</button>';
  let data,busy=false;
  function schedule(){
    if(!data.actor.owner)return '';
    const last=data.lastRun;
    return '<section><h2>定期業務</h2><p>月〜金 8:00（日本時間）　'+(data.schedule?'設定済み':'停止中')+
      '　集計のみ・自動承認なし</p>'+(last?'<p>最終実行　'+esc(last.date)+(last.ok?'　成功':'　失敗（権限・入力を確認）')+'</p>':'')+
      (data.schedule?button('disable','定期実行を解除',''):'<small>朝報の依頼欄で取得結果を確認後、定期実行を設定できます。</small>')+'</section>';
  }
  function form(t){
    const v=t?.versions.at(-1);
    const agents=data.agents.filter(a=>a.active);
    const reviewers=data.people.filter(p=>p.id!==data.actor.id);
    if(!agents.length||!reviewers.length)return '<p>稼働中のAI社員と、依頼者以外の承認者が必要です。</p>';
    return '<form data-task="'+esc(t?.id)+'">'+(t?'':'<div class="line"><label>AI社員 <select name="agent">'+agents.map(a=>'<option value="'+a.id+'">'+esc(a.name)+'</option>').join('')+'</select></label><label>承認者 <select name="reviewer">'+reviewers.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join('')+'</select></label></div>')+
      (data.actor.owner&&!t?'<p>'+button('import','KPI表から取得','')+' <small>取得後に数字を確認してください。</small></p>':'')+
      '<p><small>今月の目標と前日までの累計実績を円で入力してください。未入力の事業は小計に含みません。</small></p><table><tr><th>事業</th><th>目標（円）</th><th>実績（円）</th></tr>'+
      data.units.map((u,i)=>'<tr><td>'+esc(u)+'</td>'+['target','actual'].map(k=>'<td><input type="number" min="0" max="1000000000000" aria-label="'+esc(u)+(k==='target'?'目標':'実績')+'" name="'+k+i+'" value="'+esc(v?.report.rows[i][k])+'"></td>').join('')+'</tr>').join('')+
      '</table><div class="line"><label>根拠・集計日 <input required name="source" maxlength="150" placeholder="例　営業月報 12/20" value="'+esc(v?.source)+'"></label>'+
      (data.limit?'<label><input type="checkbox" name="ai"> 集計データを外部AIに送り提案を追加（月'+data.limit+'回まで）</label>':'<small>集計のみ・外部AI無効</small>')+
      '<button type="submit">'+(t?'修正して再提出':'朝報を依頼')+'</button></div>'+(data.actor.owner&&!t?'<p><button type="button" data-action="enable" hidden>この秘書と承認者で定期実行を設定</button></p>':'')+'</form>';
  }
  function matching(){
    const users=data.people.filter(p=>p.sales&&p.id!==data.actor.id);
    const active=data.agents.filter(a=>a.active);
    if(!data.actor.sales)return '';
    if(!active.length||!users.length)return '<p>候補抽出には稼働中のAI社員と別の営業権限者が必要です。</p>';
    return '<details><summary>ENGER案件の候補抽出（手動取込）</summary><form id="matching"><p>提案可能な範囲で照合した匿名の候補を入力。氏名や連絡先は入力しないでください。</p>'+
      '<div class="line"><label>担当 <select name="agent">'+active.map(a=>'<option value="'+a.id+'">'+esc(a.name)+'</option>').join('')+'</select></label>'+
      '<label>承認者 <select name="reviewer">'+users.map(p=>'<option value="'+p.id+'">'+esc(p.name)+'</option>').join('')+'</select></label>'+
      '<input required name="code" placeholder="案件ID"><label><input type="checkbox" required name="open"> 募集中を確認済み</label></div>'+
      '<p>候補ID、可／提案済／不可、必須スキル・単価・開始日・勤務条件（各○／×／?）、歓迎一致数、更新日をカンマ区切りで1名1行。</p>'+
      '<textarea style="width:100%" required rows="4" name="input" placeholder="T001,可,○,○,?,○,2,2026-12-20"></textarea><button type="submit">上位5名を抽出</button></form></details>';
  }
  function matchOutput(v,t){
    const {excluded:x,candidates}=v.match;
    return '<p>案件 '+esc(v.source)+'　除外　提案済 '+x.proposed+' ／ 不可 '+x.unavailable+' ／ 条件不一致 '+x.mismatch+'</p>'+
      (candidates.length?candidates.map(c=>'<p>'+esc(c.id)+'　'+(c.unknown?'要確認':'適合')+'　'+c.conditions.map((v,i)=>['スキル','単価','開始','勤務'][i]+v).join(' ')+'　歓迎 '+c.bonus+'　'+esc(c.updated)+'<br>'+esc(c.decision)+' '+esc(c.reason)+'</p>'+
        (t.status==='pending'&&t.reviewer===data.actor.id?['採用','保留','見送り'].map(d=>button('decision',d,t.id+':'+c.id)).join(' '):'')).join(''):'該当なし');
  }
  function output(v){
    const r=v.report;
    return '<small>'+date(v.at)+' ｜ 根拠　'+esc(v.source)+'</small><div class="scroll"><table><tr><th>事業</th><th>目標</th><th>実績</th><th>不足</th><th>達成率</th></tr>'+
      r.rows.map(x=>'<tr><td>'+esc(x.unit)+'</td><td>'+yen(x.target)+'</td><td>'+yen(x.actual)+'</td><td>'+yen(x.gap)+'</td><td>'+(x.target==null?'未設定':x.rate==null?'—':x.rate+'%')+'</td></tr>').join('')+
      '</table></div><b>'+(r.partial?'取得済み事業の小計':'実績合計')+'　'+yen(r.total)+'</b><p>不足額の大きい事業　'+esc(r.priority.join('、')||'なし')+'</p>'+
      (v.note?'<p>AIの提案（要確認）<br>'+esc(v.note)+'</p><small>'+esc(v.model)+' ｜ '+esc(v.tokens??'不明')+' tokens</small>':'')+
      (v.review?'<p>'+labels[v.review.decision]+'　'+esc(v.review.reason)+'</p>':'');
  }
  function render(){
    const {agents,tasks,actor,people}=data;
    const name=id=>esc(people.find(p=>p.id===id)?.name||'利用対象外');
    const pending=t=>t.status==='pending'&&t.reviewer===actor.id;
    root.innerHTML='<div class="stats">'+[['稼働中',agents.filter(a=>a.active).length],['自分の承認待ち',tasks.filter(pending).length],['採用済み',tasks.filter(t=>t.status==='accepted').length]].map(([k,v])=>'<div>'+k+'<strong>'+v+'</strong></div>').join('')+'</div>'+
      '<section><h2>AI社員一覧</h2>'+agents.map(a=>'<p>'+esc(a.name)+'　'+(a.active?'稼働中':'停止中')+'　'+(actor.owner?button('toggle',a.active?'停止':'稼働開始',a.id):'')+'</p>').join('')+
      (actor.owner?'<form id="register" class="line"><input name="name" aria-label="AI社員名" placeholder="AI社長秘書" maxlength="40" required><button type="submit">AI社員を登録</button></form>':'')+'</section>'+
      '<p>今月のAI呼び出し　'+(data.used||0)+' ／ '+data.limit+' 回</p>'+schedule()+matching()+'<details '+(!tasks.length?'open':'')+'><summary>仕事を依頼する</summary>'+form()+'</details><h2>自分の依頼・承認</h2>'+
      (tasks.length?'':'<p>依頼はまだありません。</p>')+
      [...tasks].sort((a,b)=>Number(pending(b))-Number(pending(a))).map(t=>{
        const a=agents.find(x=>x.id===t.agent), mine=t.by===actor.id;
        return '<details '+(pending(t)?'open':'')+'><summary>'+labels[t.status]+'　'+esc(a.name)+'　'+date(t.versions.at(-1).at)+'</summary><p>'+name(t.by)+' → '+name(t.reviewer)+'　 第'+t.versions.length+'版</p>'+
          t.versions.map((v,i)=>v.match?matchOutput(v,t):i===t.versions.length-1?output(v):'<details><summary>第'+(i+1)+'版</summary>'+output(v)+'</details>').join('')+
          (mine&&['returned','failed'].includes(t.status)&&a.active?form(t):'')+
          '<div class="line">'+(pending(t)&&a.active&&t.match?(!t.versions[0].match.candidates.length?button('accepted','確認済み',t.id):''):pending(t)&&a.active?button('accepted','採用',t.id)+button('returned','差し戻し',t.id)+button('rejected','却下',t.id):'')+
          (mine&&['pending','running','returned','failed'].includes(t.status)?button('cancel','依頼取消',t.id):'')+'</div></details>';
      }).join('')+'<details><summary>最近の操作</summary>'+data.events.slice().reverse().map(e=>'<p>'+date(e.at)+'　'+(e.by==='system'?'自動処理':name(e.by))+'　'+labels[e.action]+'</p>').join('')+'</details>';
  }
  async function sync(b){
    if(busy)return;
    busy=true;$('msg').textContent='';root.inert=true;
    try{
      if(b)await API.api('/api/ai-staff',{method:'POST',body:{...b,revision:data.revision}});
      data=await API.api('/api/ai-staff');render();
    }catch(e){
      if(!b||!data||e.status===403)root.replaceChildren();
      $('msg').textContent=e.hint||e.message;
    }finally{busy=false;root.inert=false;}
  }
  root.onsubmit=e=>{
    e.preventDefault();
    const f=new FormData(e.target),task=e.target.dataset.task;
    if(e.target.id==='matching')return sync({...Object.fromEntries(f),action:'match',open:f.has('open')});
    if(e.target.id==='register')return sync({action:'register',name:f.get('name')});
    const num=k=>f.get(k)===''?null:Number(f.get(k));
    sync({action:task?'resubmit':'request',task,agent:f.get('agent'),reviewer:f.get('reviewer'),source:f.get('source'),ai:f.has('ai'),
      rows:data.units.map((_,i)=>({target:num('target'+i),actual:num('actual'+i)}))});
  };
  root.onclick=e=>{
    const {action,id}=e.target.dataset;
    if(!action)return;
    if(action==='decision'){
      const [task,candidate]=id.split(':');
      const reason=prompt('判定理由（150字以内）');
      if(reason)sync({action,task,candidate,reason,decision:e.target.textContent});
      return;
    }
    if(action==='disable')return sync({action:'schedule',enabled:false});
    if(action==='enable'){
      const f=new FormData(e.target.form);
      if(confirm('平日8時にKPI表の朝報を作成し、選択中の承認者に共有しますか？'))sync({action:'schedule',enabled:true,agent:f.get('agent'),reviewer:f.get('reviewer')});
      return;
    }
    if(action==='import'){
      const f=e.target.form;
      if(!f||busy)return;
      busy=true;root.inert=true;$('msg').textContent='取得中…';
      API.api('/api/ai-staff',{method:'POST',body:{action,revision:data.revision}}).then(x=>{
        x.rows.forEach((row,i)=>['actual','target'].forEach(k=>f.elements[k+i].value=row[k]??''));
        f.elements.source.value=x.source;
        f.querySelector('[data-action=enable]').hidden=false;
        $('msg').textContent='';
      }).catch(err=>$('msg').textContent=err.hint||err.message).finally(()=>{busy=false;root.inert=false;});
      return;
    }
    if(action==='toggle')return sync({action,agent:id,active:!data.agents.find(x=>x.id===id).active});
    const reason=['returned','rejected'].includes(action)?prompt('理由を入力してください（300字以内）'):'';
    if(reason===null)return;
    if(['cancel','accepted'].includes(action)&&!confirm(action==='cancel'?'依頼を取り消しますか？':'この版を社内用に採用しますか？'))return;
    sync({action,task:id,reason,version:data.tasks.find(t=>t.id===id).versions.length});
  };
  await KPLayout.init({active:'ai_staff',roles:['member','admin','owner']});
  $('reload').onclick=()=>sync();
  await sync();
  const target=location.hash==='#matching'?$('matching'):location.hash==='#report'?root.querySelector('form[data-task=""]'):null;
  if(target){target.closest('details').open=true;target.scrollIntoView();}
})();

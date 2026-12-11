import {channels,counts,notes,validMetrics,shift,monday,rate,delta,liveRows} from './marketing-channels-model.mjs';
const $=id=>document.getElementById('ch-'+id);
const node=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
const api=(...args)=>window.API.api(...args);
const show=n=>n==null?'—':n.toLocaleString('ja-JP');
const current=monday();
let view='all',week=shift(current,-7),rows=null,generation=0,editing,posting=false,initial='',report='';
const find=(key,d=week)=>rows.find(x=>x.channel===key && x.week_start===d);
const span=()=>week+' 〜 '+shift(week,6)+(week===current?'（集計途中）':'');
function append(id,values){
  const tr=node('tr','');
  for(const x of values){
    const cell=node('td','');cell.append(x instanceof Node?x:String(x));tr.append(cell);
  }
  $(id).append(tr);
}
function workUrl(state,source='',weekStart=''){
  const q=new URLSearchParams({step:'work',tab:'work',workFilter:state});
  if(source)q.set('workSource',source);
  if(weekStart)q.set('workWeek',weekStart);
  return '/marketing/?'+q.toString();
}
function countLink(n,url,label){
  if(!Number.isInteger(n)||n<=0)return String(n);
  const a=node('a',n+' →');a.href=url;a.className='ch-count-link';
  a.setAttribute('aria-label',label+' '+n+'件を開く');return a;
}
function live(work,desk){
  if(!Array.isArray(work?.sources)||!Array.isArray(work?.items))work=null;
  if(!Array.isArray(desk?.sources)||!Array.isArray(desk?.items))desk=null;
  const ok=work?.sources.some(s=>s.state==='ok');
  const pending=ok?work.items.filter(i=>i.status.open):[];
  const open=desk?.items.filter(x=>x.state==='open');
  const readable=desk?.sources?.some(s=>s.state==='ok');
  const cards=[['原本の対応待ち',ok?pending.length:null,workUrl('open')],['うち未読',ok&&work.readsReady?pending.filter(x=>x.read===false).length:null,workUrl('unread')],
    ['台帳の未完了',readable?open.length:null,'/marketing/inquiry-desk.html?filter=open'],['うち期限超過',readable?open.filter(x=>Date.parse(x.dueAt)<Date.now()).length:null,'/marketing/inquiry-desk.html?filter=overdue']];
  $('cards').replaceChildren();
  for(const [label,n,url] of cards){
    const box=node(n>0?'a':'div',label);
    if(n>0){box.href=url;box.className='ch-card-link';box.setAttribute('aria-label',label+' '+n+'件を開く');}
    if(label==='うち期限超過' && n>0)box.classList.add('overdue');
    box.append(node('b',n==null?'未取得':n+'件'+(n>0?' →':'')));$('cards').append(box);
  }
  $('scope').textContent=[ok?'閲覧できる原本のみ':'原本を取得できません',!readable?'台帳未取得':desk.capped||desk.sources.some(s=>s.state!=='ok')?'台帳は一部のみ':'閲覧可能な台帳を集計','原本と台帳には重複があります。'].join(' ／ ');
  if(work) liveRows(work,week).forEach((r,i)=>{
    const s=work.sources[i];
    if(s.state==='ok'){
      r[2]=countLink(r[2],workUrl('open',s.key),s.label+'の対応待ち');
      r[3]=countLink(r[3],workUrl('all',s.key,week),s.label+'の対象週の受付');
      r[4]=countLink(r[4],workUrl('all',s.key,shift(week,-7)),s.label+'の前週の受付');
    }
    append('live',r);
  });
}
function render(){
  $('rows').replaceChildren();$('tasks').replaceChildren();$('report').hidden=true;
  if(!rows)return;
  const visible=channels.filter(([key])=>view==='all'||(view==='member'?key==='member':key!=='member'));
  const title={all:'集客・問い合わせ',member:'会員登録',inquiry:'問い合わせ・応募'}[view];
  const lines=['【'+title+'週報】'+span(),'受付の前週差は同じ窓口で比較。— は未計測または分母なし。'];
  let saved=0;
  for(const c of visible){
    const [key,name,goal,next,url]=c;
    const row=find(key),m=row?.metrics||{},prev=find(key,shift(week,-7))?.metrics||{};
    const a=node('a',name+' / '+goal);a.href=url;a.target='_blank';a.rel='noopener';
    const b=node('button',row?'編集':'入力');b.className='of-btn sec';b.onclick=()=>edit(c);b.setAttribute('aria-label',a.textContent+'を'+b.textContent);
    const diff=delta(m.received,prev.received),start=rate(m.starts,m.visits),done=rate(m.success,m.starts);
    append('rows',[a,b,show(m.visits),start,done,show(m.received),diff,show(m.valid),next+' '+show(m.outcome),show(m.unanswered),show(m.missed)]);
    if(!row)continue;
    saved++;
    lines.push(a.textContent+'　訪問 '+show(m.visits)+'／開始率 '+start+'／完了率 '+done+'／受付 '+show(m.received)+'（前週差 '+diff+'）／有効 '+show(m.valid)+'／'+next+' '+show(m.outcome)+'／未返信 '+show(m.unanswered)+'／通知漏れ '+show(m.missed));
    if(m.source) lines.push('集計範囲　'+m.source);
    if(m.plan||m.result||m.owner||m.due){
      const description='担当 '+(m.owner||'未定')+'　期限 '+(m.due||'未定')+'\n改善　'+(m.plan||'未記入')+'\n結果　'+(m.result||'未記入');
      const task=node('div','');task.append(node('strong',a.textContent),node('div',description));$('tasks').append(task);lines.push(description);
    }
  }
  $('msg').textContent='共有保存済み '+saved+' / '+visible.length+' 窓口';
  if(!$('tasks').childElementCount)$('tasks').textContent='各窓口の入力欄から改善内容を登録できます。';
  $('copy').disabled=!saved;report=lines.join('\n');
}
$('filters').addEventListener('click',e=>{
  const target=e.target.closest('button[data-view]');
  if(!target || target.dataset.view===view)return;
  view=target.dataset.view;
  for(const button of $('filters').querySelectorAll('button')){
    button.classList.toggle('on',button===target);
    button.setAttribute('aria-pressed',String(button===target));
  }
  $('inquiries').hidden=view==='member';
  $('heading').textContent={all:'サービス別の集客・応募実績',member:'会員登録の実績',inquiry:'問い合わせ・応募の実績'}[view];
  render();
});
async function reload(sources){
  const id=++generation;
  rows=null;
  $('period').textContent=span();$('week').value=week;$('next').disabled=week>=current;
  $('prev').disabled=week<='2000-01-03';$('copy').disabled=true;$('report').hidden=true;
  for(const k of ['cards','live','scope','tasks','rows'])$(k).replaceChildren();
  $('msg').textContent='読み込み中…';$('scope').textContent='受付状況を確認しています…';
  const safe=url=>api(url).catch(()=>null);
  const [[work,desk],data]=await Promise.all([
    sources ?? Promise.all([safe('/api/marketing?view=work'),safe('/api/marketing/intake')]),
    safe('/api/marketing/channels?week='+week)
  ]);
  if(id!==generation)return;
  if(Array.isArray(data?.rows)){rows=data.rows;render();}
  else $('msg').textContent='週次実績を取得できません。権限・接続を確認して更新してください。';
  live(work,desk);
}
function edit(c){
  const [key,name,goal,next]=c;
  editing=find(key)||{channel:key,version:0,metrics:{}};
  $('title').textContent=name+' / '+goal;$('editWeek').textContent=span()+(editing.updated_at?'　更新 '+new Date(editing.updated_at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'}):'');
  $('inputs').replaceChildren();$('error').textContent='';
  const labels=['訪問数','入力開始数','送信完了数','受付件数','有効件数',next+'（有効分のうち）','未返信件数','通知漏れ件数','集計元・流入経路','改善担当','期限','課題・改善策・成功条件','結果と次の判断'];
  [...counts,...notes].forEach((k,i)=>{
    const label=node('label',labels[i]),long=['result','plan'].includes(k);
    const field=node(long?'textarea':'input','');field.name=k;
    if(counts.includes(k)){field.type='number';field.min=0;field.max=1e9;field.placeholder='未計測';}
    else if(k==='due')field.type='date';
    else field.maxLength=({owner:60,source:160})[k]||480;
    if(long||k==='source')label.className='wide';
    field.value=editing.metrics[k]??'';label.append(field);$('inputs').append(label);
  });
  initial=state();$('editor').showModal();
}
const state=()=>JSON.stringify([...new FormData($('edit'))]);
function close(){if(!posting&&(initial===state()||confirm('未保存の変更を破棄しますか？')))$('editor').close();}
$('cancel').onclick=close;$('editor').oncancel=e=>{e.preventDefault();close();};
window.addEventListener('beforeunload',e=>{if($('editor').open&&(posting||initial!==state())){e.preventDefault();e.returnValue='';}});
$('edit').onsubmit=async e=>{
  e.preventDefault();if(posting)return;
  const m=Object.fromEntries(new FormData(e.target));
  for(const k of counts)m[k]=m[k]===''?null:Number(m[k]);
  for(const k of notes)m[k]=m[k].trim();
  if(!validMetrics(m)){$('error').textContent='訪問 ≧ 開始 ≧ 完了、受付 ≧ 有効 ≧ 成果の順で、未返信・通知漏れも受付件数以内にしてください。日付は2000〜2099年です。';return;}
  if(!editing.version&&counts.every(k=>m[k]===null)&&notes.every(k=>!m[k])){$('error').textContent='実績または改善内容を入力してください。';return;}
  posting=true;$('fields').disabled=true;
  try{
    const {row}=await api('/api/marketing/channels',{method:'POST',body:{week,channel:editing.channel,metrics:m,version:editing.version}});
    if(!row)throw Error();
    rows=rows.filter(x=>x.channel!==row.channel||x.week_start!==week).concat(row);
    $('editor').close();render();$('msg').textContent+='　保存しました。';
  }catch(err){$('error').textContent=err.status===409?'他の担当者が更新しました。入力内容を控えて閉じ、更新ボタンで再取得してください。':'保存を確認できません。入力内容を控えて接続と保存状況を確認してください。';}
  finally{posting=false;$('fields').disabled=false;}
};
$('prev').onclick=()=>{week=shift(week,-7);reload();};
$('next').onclick=()=>{week=shift(week,7);reload();};
$('week').min='2000-01-03';$('week').max=shift(current,6);
$('week').onchange=e=>{if(!e.target.value||!e.target.validity.valid){e.target.value=week;return;}week=monday(Date.parse(e.target.value));reload();};
$('refresh').onclick=()=>reload();
$('copy').onclick=async()=>{try{await navigator.clipboard.writeText(report);$('msg').textContent='入力済みの週報をコピーしました。';}catch{$('report').value=report;$('report').hidden=false;$('report').select();}};
// The host performs the access check. Keep the selected week and filter across tab switches.
export function mountChannels(sources){
  if(!generation)return reload(sources);
}

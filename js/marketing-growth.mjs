import {shift} from './marketing-channels-model.mjs';
import {
  brands,mediaNames,formats,counts,tasks,goals,reviewNotes,notes,dayKeys,reviewKey,today,
  weekday,weekOf,isDay,dates,dayStats,summarize,reportRanges,trackingLink
} from './marketing-growth-model.mjs';

const $=name=>document.getElementById('gr-'+name);
const api=(...args)=>window.API.api(...args);
const make=(tag,value='')=>{const e=document.createElement(tag);e.textContent=value;return e;};
const num=n=>n==null?'—':n.toLocaleString('ja-JP');
const labelDate=d=>d.slice(5).replace('-','/')+'（'+'月火水木金土日'[weekday(d)]+'）';
const keyFor=d=>dayKeys[weekday(d)];
const fields=weekly=>$(weekly?'weekly':'daily').elements;
const box=weekly=>$(weekly?'weekly':'daily').querySelector('fieldset');
const msg=weekly=>$(weekly?'weekly-msg':'daily-msg');
const initial=new Map();
let day=today(),records=null,automatic={},loading=false,saving=false,started=false;
const row=(date,key=keyFor(date))=>records?.find(r=>r.channel===key&&r.week_start===weekOf(date));
const stats=d=>dayStats(row(d)?.metrics,automatic[d]);
const rangeStats=([from,to])=>summarize(dates(from,to).map(stats));
function showMessage(el,value,error=false){
  el.textContent=value;
  el.classList.toggle('gr-error',error);
  if(el===$('daily-msg')){
    $('quick-msg').textContent=value;
    $('quick-msg').classList.toggle('gr-error',error);
  }
}
function table(target,head,rows,highlight=-1){
  const t=make('table'),header=t.createTHead().insertRow();
  for(const title of head){
    const th=make('th',title);th.scope='col';header.append(th);
  }
  const body=t.createTBody();
  rows.forEach((values,i)=>{
    const tr=body.insertRow();
    if(i===highlight)tr.className='gr-selected';
    for(const v of values)tr.insertCell().append(v instanceof Node?v:String(v));
  });
  $(target).replaceChildren(t);
}
function shareGuide(){
  return [
    '【3サービスの会員獲得に向けたお願い】',
    '各事業の皆さんは、お客様からよく聞かれる質問や、公開できる事例をマーケ担当に共有してください。誰が何に困り、どう解決したかが分かると助かります。',
    'マーケ担当は、1つのテーマからコラム・SNS・ショート動画を作ります。AIの下書きに現場の事例を加え、事実と掲載許可を確認してください。読んだ方に次に取ってほしい行動を1つ決め、投稿ごとに計測リンクを付けましょう。',
    ...brands.map(b=>'・'+b.name+'　'+b.media.map(m=>mediaNames[m]).join('／')+' → '+b.action),
    '毎日の流れ　前日の数字を確認 → テーマ決定 → コラム作成・公開 → SNSと動画に展開 → 返信・記録。3サービス合計で約2時間45分が目安です。',
    '初月の仮目標は3サービス合計で新規会員150人・社、コラム20本、SNS90件、ショート動画20本です。',
    '業務の最後にグループウェアの「マーケティング → 会員獲得」でチェックと実績を共有保存してください。毎週月曜の30分で、どの発信から登録や利用につながったかを確認し、今週試すこと、担当、期限を決めます。',
    location.origin+'/marketing/?step=growth'
  ].join('\n');
}
async function copy(text,target){
  try{await navigator.clipboard.writeText(text);showMessage(target,'コピーしました。');}
  catch{
    const dialog=$('text'),area=dialog.querySelector('textarea');
    area.value=text;dialog.showModal();area.select();
  }
}
function buildControls(){
  tasks.forEach(([name,minutes],i)=>{
    const label=make('label'),check=make('input');
    check.type='checkbox';check.name='task'+i;
    label.append(check,make('span',name),make('small',minutes+'分'));
    $('checks').append(label);
  });
  for(const b of brands){
    const section=make('section');section.append(make('strong',b.name));
    const add=(entries,kind)=>{
      const group=make('div');group.className=kind;
      for(const [k,title] of entries){
        const label=make('label',title),input=make('input');
        input.name=k;input.type='number';input.min=0;input.max=10000000;input.placeholder='—';
        input.setAttribute('aria-label',b.name+' '+title);
        label.append(input);group.append(label);
      }
      section.append(group);
    };
    add(formats.map((k,i)=>[b.key+'_'+k,['コラム','SNS','短尺動画'][i]]),'gr-format-row');
    add(b.members,'gr-member-row');
    $('inputs').append(section);
    $('link').elements.site.add(new Option(b.name,b.key));
  }
}
function renderTopics(){
  const i=weekday(day);
  $('weekday').textContent='月火水木金土日'[i]+'曜の発信テーマ';
  $('topics').replaceChildren();
  for(const b of brands){
    const card=make('article');
    card.append(make('strong',b.name),make('b',b.topics[i]),
      make('small',b.audience+'へ　'+b.media.map(m=>mediaNames[m]).join(' / ')),
      make('small','誘導先　'+b.action));
    $('topics').append(card);
  }
  table('calendar',['曜日',...brands.map(b=>b.name)],
    [...'月火水木金土日'].map((w,j)=>[w,...brands.map(b=>b.topics[j])]),i);
}
const checks=()=>[...$('checks').querySelectorAll('input')];
function read(weekly){
  const f=fields(weekly);
  const m=Object.fromEntries(Object.keys(weekly?reviewNotes:notes).map(k=>[k,f[k].value.trim()]));
  if(!weekly){
    m.done=checks().map(c=>c.checked);
    for(const k of counts){
      // Auto numbers are displayed only. Do not replace the original manual observation.
      m[k]=f[k].readOnly?row(day)?.metrics[k]??null:f[k].value===''?null:f[k].valueAsNumber;
    }
  }
  return m;
}
function progress(){
  $('progress').textContent=checks().filter(c=>c.checked).length+' / '+tasks.length+' 完了';
}
function restore(weekly){
  const f=fields(weekly),record=row(day,weekly?reviewKey:keyFor(day)),m=record?.metrics;
  for(const k of Object.keys(weekly?reviewNotes:notes))f[k].value=m?.[k]??'';
  if(!weekly){
    checks().forEach((c,i)=>{c.checked=m?.done[i]??false;});
    progress();
    const auto=automatic[day];
    for(const k of counts){
      f[k].readOnly=auto?.[k]!=null;
      f[k].value=auto?.[k]??m?.[k]??'';
    }
    $('auto').textContent=auto?'新規会員は連携値を表示（編集不可）':'新規会員は手入力';
  }
  initial.set(weekly,JSON.stringify(read(weekly)));
  const updated=record?.updated_at?new Date(record.updated_at).toLocaleString('ja-JP',{timeZone:'Asia/Tokyo'}):'';
  showMessage(msg(weekly),record?'共有済み '+updated:'未保存');
}
const dirty=w=>initial.has(w)&&JSON.stringify(read(w))!==initial.get(w);
const activity=(d,v)=>labelDate(d)+'　新規 '+num(v.total)+'人・社　コラム '+num(v.column)+'本　SNS '+num(v.sns)+'件　動画 '+num(v.video)+'本';
function summaryText(s,key){
  const {value,n}=s[key];
  return num(value)+(n&&n<s.days?'（'+n+'/'+s.days+'日）':'');
}
function compareRows(){
  const ranges=reportRanges(day);
  return [['先週','lastWeek'],['先々週','weekBefore'],['月初から','month'],['前月同期','lastMonth']].map(([title,k])=>{
    const range=ranges[k],s=rangeStats(range);
    return [title+' '+range.map(d=>d.slice(5).replace('-','/')).join('〜'),
      ...['total','d','e','s',...formats].map(key=>summaryText(s,key))];
  });
}
function renderStats(){
  const from=day.slice(0,8)+'01',month=rangeStats([from,day]);
  $('month').textContent=day.slice(0,4)+'年'+Number(day.slice(5,7))+'月'+Number(day.slice(-2))+'日までの累計と初月の仮目標';
  $('kpis').replaceChildren();
  for(const [k,[title,max,unit]] of Object.entries(goals)){
    const {n,value}=month[k],card=make('section'),line=make('div'),bar=make('progress');
    bar.max=max;bar.value=value??0;bar.setAttribute('aria-label',title+'の進捗');
    line.append(make('strong',num(value)),' / '+max+unit);
    card.append(make('div',title),line);
    if(n)card.append(bar);
    card.append(make('small',n?'集計済み '+n+' / '+month.days+'日　'+Math.round(value*100/max)+'%':'未集計'));
    $('kpis').append(card);
  }
  const prev=shift(day,-1);
  $('yesterday').textContent=(day===today()?'昨日 ':'前日 ')+activity(prev,stats(prev))+'　／　— は未集計';
  const days=dates(shift(day,-6),day),max=Math.max(1,...days.map(d=>stats(d).total));
  table('trend',['日付',...brands.map(b=>b.name),'合計','推移','集計元'],days.map(d=>{
    const s=stats(d),btn=make('button',labelDate(d)),bar=make('progress');
    btn.type='button';btn.onclick=()=>load(d);bar.max=max;bar.value=s.total??0;
    bar.setAttribute('aria-label',labelDate(d)+'の新規会員');
    return [btn,num(s.d),num(s.e),num(s.s),num(s.total),s.total==null?'—':bar,
      s.auto?'自動':[s.d,s.e,s.s].some(n=>n!=null)?'手入力':'未集計'];
  }),6);
  $('week').textContent=labelDate(weekOf(day))+' 〜 '+labelDate(shift(weekOf(day),6))+' の改善計画';
  table('compare',['比較期間','新規合計',...brands.map(b=>b.name),'コラム','SNS','動画'],compareRows());
  if(day===today()){
    const snap=document.getElementById('growth-summary');
    document.getElementById('growth-snapshot').textContent='昨日 '+activity(prev,stats(prev))+'　今月の新規 '+summaryText(month,'total')+' / 150人・社';
    snap.hidden=![...Object.keys(goals)].some(k=>month[k].n||stats(prev)[k]!=null);
  }
}
function setLocked(locked){
  box(true).disabled=box(false).disabled=$('checks').disabled=$('quick').querySelector('button').disabled=locked;
}
async function load(next){
  if(saving||loading||!isDay(next)||next>today()||next<$('day').min||
    ((dirty(true)||dirty(false))&&!confirm('未保存の記録を破棄して読み込みますか？'))){
    $('day').value=day;return;
  }
  loading=true;day=next;records=null;automatic={};initial.clear();
  setLocked(true);
  $('day').max=today();$('day').value=day;
  $('prev').disabled=day===$('day').min;$('next').disabled=day>=today();
  showMessage($('status'),'記録を読み込んでいます。');
  renderTopics();
  restore(false);restore(true);
  for(const k of ['trend','compare','kpis','yesterday','month','week'])$(k).replaceChildren();
  if(day===today())document.getElementById('growth-summary').hidden=true;
  try{
    const [result,auto]=await Promise.all([api('/api/marketing/channels?day='+day),api('/api/marketing/growth').catch(()=>null)]);
    if(!Array.isArray(result?.rows))throw Error();
    records=result.rows;automatic=auto?.days??{};
    restore(false);restore(true);renderStats();setLocked(false);
    showMessage($('status'),(Object.keys(automatic).length?'連携済みの日は新規会員の自動集計を優先。':'会員の自動集計は未取得。手入力で記録できます。')+
      ' 3サービスの登録件数を合算します。括弧内は集計日数です。');
  }catch{
    showMessage($('status'),'共有記録を取得できません。権限と接続を確認して「更新」を押してください。',true);
  }finally{loading=false;}
}
async function save(weekly){
  if(loading||saving||!records)return;
  if(!dirty(weekly)){showMessage(msg(weekly),'変更はありません。');return;}
  const channel=weekly?reviewKey:keyFor(day),before=row(day,channel);
  const body={week:weekOf(day),day,channel,version:before?.version??0,metrics:read(weekly)};
  saving=true;setLocked(true);showMessage(msg(weekly),'保存中…');
  try{
    const result=await api('/api/marketing/channels',{method:'POST',body});
    if(!result?.row)throw Error();
    records=records.filter(r=>r!==before).concat(result.row);
    restore(weekly);renderStats();showMessage(msg(weekly),'共有保存しました。');
  }catch(err){
    showMessage(msg(weekly),err.status===409?'他のメンバーが更新しました。入力を控えてから「更新」で最新の記録を確認してください。':'保存できません。入力内容は保持しています。',true);
  }finally{saving=false;setLocked(false);}
}
function dailyText(){
  const m=read(false),s=dayStats(m,automatic[day]);
  const lines=['【会員獲得・日報】'+day+'　担当 '+(m.owner||'未定'),activity(day,s),
    '作業 '+m.done.filter(Boolean).length+'/'+tasks.length+' 完了'];
  for(const b of brands){
    const details=b.members.map(([k,name])=>name+' '+num(automatic[day]?.[k]??m[k]));
    lines.push(b.name+'　'+details.join(' ／ '));
  }
  if(m.done.includes(false))lines.push('残り　'+tasks.filter((_,i)=>!m.done[i]).map(t=>t[0]).join('、'));
  if(m.memo)lines.push(m.memo);
  lines.push('新規は登録件数の合計。— は未集計。');
  return lines.join('\n');
}
function weeklyText(){
  const m=read(true);
  return ['【会員獲得・週報】'+weekOf(day)+'の週',
    ...compareRows().map(([period,n,d,e,s,c,p,v])=>period+'　新規 '+n+'（無限道場 '+d+'、エンジャー '+e+'、エイトスペース '+s+'）　コラム '+c+'／SNS '+p+'／動画 '+v),
    '— は未集計、日数の表示は集計済みの日のみ。月次は選択日まで。',
    '先週の気づき　'+(m.findings||'未記入'),'今週の目標　'+(m.goal||'未定'),
    '試すこと　'+(m.plan||'未定'),'担当 '+(m.owner||'未定')+'　期限 '+(m.due||'未定')].join('\n');
}
function setupLinks(){
  const form=$('link'),f=form.elements;
  function clear(){ $('url').hidden=true;$('url').value='';$('link-msg').textContent=''; }
  function update(){
    const b=brands.find(v=>v.key===f.site.value);
    f.source.replaceChildren(...b.media.map(k=>new Option(mediaNames[k],k)));
    f.destination.value=b.host+(b.key==='d'?'/register':'/');
    clear();
  }
  f.site.onchange=update;update();
  form.oninput=clear;
  form.onsubmit=async e=>{
    e.preventDefault();
    try{
      const link=trackingLink(f.site.value,f.destination.value.trim(),f.source.value,f.campaign.value.trim(),f.content.value.trim());
      $('url').hidden=false;$('url').value=link;
      await copy(link,$('link-msg'));
    }catch(err){showMessage($('link-msg'),err.message,true);}
  };
}
async function traffic(){
  $('traffic').disabled=true;$('sources').replaceChildren();
  showMessage($('source-msg'),'計測状況を確認しています…');
  try{
    const {from,to,rows,states,ready}=await api('/api/marketing/growth?traffic=1');
    const captions={measured:'取得済み',unavailable:'取得失敗',unconfigured:'未接続または権限なし',unmeasured:'集計条件を確認'};
    const status=brands.map(b=>b.name+' '+captions[states[b.key]]).join(' ／ ');
    showMessage($('source-msg'),from+' 〜 '+to+'　GA4　'+status+'。'+
      (ready?'登録は各サービスの上位30経路内で、訪問後7日以内に登録した暫定値です。':'登録経路の集計は未取得です。')+
      ' GA4のセッションと自社の計測訪問は別集計です。— は未取得。'+(rows.length?'':' 対象の投稿データはありません。'));
    if(rows.length)table('sources',['サービス','媒体','施策ID','投稿ID','GA4セッション','計測訪問','経由登録'],
      rows.map(r=>[brands.find(b=>b.key===r.site).name,mediaNames[r.source],r.campaign,r.content,num(r.sessions),num(r.visits),num(r.signups)]));
  }catch{showMessage($('source-msg'),'投稿別の計測結果を取得できません。',true);}
  finally{$('traffic').disabled=false;}
}
function init(){
  buildControls();setupLinks();
  $('day').onchange=e=>load(e.target.value);
  $('prev').onclick=()=>load(shift(day,-1));$('next').onclick=()=>load(shift(day,1));
  $('today').onclick=()=>load(today());$('refresh').onclick=()=>load(day);
  $('guide').onclick=()=>copy(shareGuide(),$('guide-msg'));
  $('traffic').onclick=traffic;
  $('copy').onclick=()=>copy(dailyText(),msg(false));
  $('copy-week').onclick=()=>copy(weeklyText(),msg(true));
  for(const weekly of [true,false]){
    const form=$(weekly?'weekly':'daily');
    form.onsubmit=e=>{e.preventDefault();save(weekly);};
    form.oninput=()=>showMessage(msg(weekly),dirty(weekly)?'未保存の変更があります。':'');
  }
  $('checks').oninput=()=>{progress();$('daily').oninput();};
  window.addEventListener('beforeunload',e=>{
    if(saving||dirty(true)||dirty(false)){e.preventDefault();e.returnValue='';}
  });
}
export function mountGrowth(step){
  if(!started){init();started=true;return load(today());}
  if(step==='growth'&&!loading&&!records)return load(day);
}

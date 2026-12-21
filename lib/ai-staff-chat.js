import {check,view,report,shortlist} from './ai-staff.js';
import {japanDay} from './ai-staff-kpi.js';

const key=(actor,agent)=>actor.id+'/'+agent;
const modes=['inbox','sales','kpi'];
const allowed=(mode,user)=>mode==='inbox'||mode==='sales'&&user.sales||mode==='kpi'&&user.owner;
const now=()=>new Date().toISOString();
const minute=60000;
function active(s,agent){
  const a=s.agents.find(a=>a.id===agent);
  check(a?.active,'このAI社員は停止中です。',409);
  return a;
}
function thread(s,user,agent){
  s.dialogs??={};
  return s.dialogs[key(user,agent)]??={messages:[],rules:[]};
}
function append(d,item){
  d.messages.push(item);
  d.messages=d.messages.slice(-40);
}
const visible=(m,u)=>!m.scope||allowed(m.scope,u);
export function chats(s,user){
  return s.agents.map(({id})=>{
    const d=s.dialogs?.[key(user,id)];
    return {agent:id,messages:(d?.messages||[]).filter(m=>visible(m,user)),
      rules:(d?.rules||[]).filter(r=>allowed(r,user)),
      waiting:!!d?.lock&&Date.now()-d.lock.time<minute};
  });
}
function inbox(s,user,agent,sales=false){
  const tasks=view(s,user).tasks.filter(t=>t.agent===agent&&(!sales||t.match));
  const pending=tasks.filter(t=>t.status==='pending'&&t.reviewer===user.id);
  const retry=tasks.filter(t=>t.by===user.id&&['returned','failed'].includes(t.status));
  const waiting=tasks.filter(t=>t.by===user.id&&t.status==='pending');
  const lines=['このAI社員の業務　'+tasks.length+'件','あなたの承認待ち '+pending.length+'件 ／ 再対応 '+retry.length+'件 ／ 相手の確認待ち '+waiting.length+'件'];
  if(sales){
    const list=tasks.filter(t=>t.status==='pending');
    for(const t of list.slice(0,5)){
      const c=t.versions.at(-1).match.candidates.filter(x=>!x.decision||x.decision==='保留');
      lines.push('案件 '+t.versions.at(-1).source+'　未確定 '+c.length+'名（要確認 '+c.filter(x=>x.unknown).length+'名）');
    }
    if(!list.length)lines.push('進行中の案件はありません。匿名候補を取り込むと、この会話で確認できます。');
  }
  if(pending.length||retry.length)lines.push('下の「自分の依頼・承認」から対応できます。');
  return lines.join('\n');
}
const yen=n=>n===null?'未入力':n.toLocaleString('ja-JP')+'円';
export function summary(r){
  return [(r.partial?'入力済み事業の小計':'実績合計')+'　'+yen(r.total),
    ...r.rows.map(x=>x.unit+'　'+yen(x.actual)+(x.gap===null?'': ' ／ 不足 '+yen(x.gap))),
    r.priority.length?'不足額が大きい順　'+r.priority.join('、'):'算出できた範囲で不足はありません。'].join('\n');
}
export async function runRead(s,u,agent,mode,readKpi){
  active(s,agent);
  check(allowed(mode,u),'この業務の閲覧権限がありません。',403);
  if(mode!=='kpi')return inbox(s,u,agent,mode==='sales');
  const input=await readKpi();
  return input.source+'\n'+summary(report(input.rows));
}
function classify(q){
  if(/^(候補抽出|候補を抽出)(?:\n|$)/.test(q))return 'rank';
  if(/(送信|送って|契約|振込|削除|承認して|採用して|投稿して|連絡して)/.test(q))return 'restricted';
  if(/^(?:今日の|今月の|最新の|昨日の)?(?:朝報|売上|KPI|売上進捗)(?:を)?(?:出して|作って|見せて|確認して|教えて|作成して|は)?[。？?！!]*$/i.test(q))return 'kpi';
  if(/^(?:保留候補|候補の状況|候補の進捗|案件の状況)(?:を)?(?:確認して|教えて|見せて)?[。？?]*$/.test(q))return 'sales';
  if(/^(?:今日の|自分の|私の)?(?:承認待ち|タスク|業務状況|やること)(?:を)?(?:確認して|教えて|見せて|整理して|は)?[。？?]*$/.test(q))return 'inbox';
  return 'chat';
}
export function begin(s,b,user,limit){
  const agent=active(s,b.agent),d=thread(s,user,agent.id);
  check(!d.lock||Date.now()-d.lock.time>minute,'前の依頼を処理中です。少し待って更新してください。',409);
  if(b.action==='chatRule'){
    check(modes.includes(b.mode)&&allowed(b.mode,user)&&typeof b.enabled==='boolean','設定権限がありません。',403);
    d.rules=d.rules.filter(r=>r!==b.mode);
    if(b.enabled)d.rules.push(b.mode);
    append(d,{at:now(),scope:b.mode,reply:({inbox:'業務状況',sales:'保留候補',kpi:'朝報'})[b.mode]+(b.enabled?'を月〜金の朝8時にこの会話で報告します。':'の定期報告を解除しました。')});
    return;
  }
  check(typeof b.text==='string'&&b.text.trim()&&b.text.length<=1800);
  const q=b.text.trim(),kind=classify(q);
  const mode=kind==='rank'?'sales':kind;
  if(modes.includes(mode))check(allowed(mode,user),'この業務の閲覧権限がありません。',403);
  const item={at:now(),question:q};
  if(kind==='chat'&&/毎朝|毎日|平日.{0,5}時|定期的に/.test(q)){
    item.reply='この会話の下にある「定期報告」で項目を選ぶと、月〜金の朝8時に実行します。まだ設定は変更していません。';
  }
  if(kind==='restricted')item.reply='この会話では社外送信・契約・採否の確定などは行えません。文案の作成や状況確認はできます。';
  if(kind==='rank'){
    check(q.includes('\n'),'2行目以降に匿名候補を入力してください。');
    const {candidates,excluded}=shortlist(q.slice(q.indexOf('\n')+1));
    item.scope='sales';
    item.reply=['上位候補 '+candidates.length+'名',...candidates.map(c=>c.id+'　'+(c.unknown?'要確認':'適合')+' ／ 歓迎 '+c.bonus+'件'),
      '除外　提案済み '+excluded.proposed+'・不可 '+excluded.unavailable+'・不一致 '+excluded.mismatch,'照合のみ。提案や承認は行っていません。'].join('\n');
  }
  if(item.reply){append(d,item);return;}
  if(kind==='chat'){
    check(b.consent===true,'外部AIへの送信を確認してください。');
    const month=japanDay().slice(0,7);
    check((s.usage[month]||0)<limit,'AI利用が無効または月間上限です。業務状況の確認は利用できます。',409);
    s.usage[month]=(s.usage[month]||0)+1;
  }
  check(typeof b.id==='string'&&/^[\w-]{12,64}$/.test(b.id));
  check(!d.messages.some(m=>m.id===b.id),'送信済みです。更新してください。',409);
  d.lock={id:b.id,time:Date.now()};
  return {agent:agent.id,id:b.id,kind,item,question:q,role:agent.name,
    history:d.messages.filter(m=>m.dialog&&!m.error&&!m.scope).slice(-6).map(m=>[m.question,m.reply])};
}
export async function execute(s,job,user,readKpi,consult){
  const {item,kind}=job;
  try{
    if(kind==='chat'){
      const answer=await consult(job);
      if(modes.includes(answer.tool)){
        item.scope=answer.tool;
        item.reply=await runRead(s,user,job.agent,answer.tool,readKpi);
      }else{
        check(typeof answer.reply==='string'&&answer.reply.trim());
        item.dialog=true;
        item.reply=answer.reply.trim().slice(0,1600);
      }
    }else{
      item.scope=kind;
      item.reply=await runRead(s,user,job.agent,kind,readKpi);
    }
  }catch(e){
    item.error=true;
    item.reply=e.pilotStatus?e.message:item.scope==='kpi'?'KPI表を取得できません。接続を確認してください。':'AIに接続できませんでした。時間をおいて再送してください。';
  }
  return item;
}
export function complete(s,job,user){
  const d=s.dialogs?.[key(user,job.agent)];
  if(d?.lock?.id!==job.id)return false;
  delete d.lock;
  if(s.agents.some(a=>a.id===job.agent&&a.active)&&visible(job.item,user))
    append(d,{...job.item,id:job.id});
  return true;
}
export function pushReport(s,scheduled,reply,day){
  const d=thread(s,{id:scheduled.by},scheduled.agent);
  append(d,{at:now(),scope:'kpi',reply:'定期朝報　'+day+'\n'+reply});
}
export async function daily(s,users,day,readKpi){
  let changed=false;
  for(const u of users)for(const a of s.agents){
    if(!a.active)continue;
    // Private reminders only. One alert per task version, even if cron is replayed.
    const stale=s.tasks.filter(t=>t.agent===a.id&&(!t.match||u.sales)&&
      ((t.status==='pending'&&t.reviewer===u.id)||(['returned','failed'].includes(t.status)&&t.by===u.id))&&
      Date.now()-Date.parse(t.versions.at(-1).review?.at||t.versions.at(-1).at)>=86400000);
    if(stale.length){
      const box=thread(s,u,a.id);
      box.alerts??={};
      for(const match of [false,true]){
        const items=stale.filter(t=>!!t.match===match&&box.alerts[t.id]!==t.status+':'+t.versions.length);
        if(!items.length)continue;
        const pending=items.filter(t=>t.status==='pending').length;
        append(box,{at:now(),scope:match?'sales':'inbox',reply:'24時間以上経過した'+(match?'候補判定':'依頼')+'があります。承認待ち '+pending+'件、再対応 '+(items.length-pending)+'件です。「自分の依頼・承認」を確認してください。'});
        for(const t of items)box.alerts[t.id]=t.status+':'+t.versions.length;
        changed=true;
      }
    }
    const d=s.dialogs?.[key(u,a.id)];
    if(!d)continue;
    d.done??={};
    for(const mode of d.rules){
      if(!allowed(mode,u)||d.done[mode]===day)continue;
      let reply;
      try{reply=await runRead(s,u,a.id,mode,readKpi);}
      catch{reply='集計できませんでした。接続と参照権限を確認してください。';}
      append(d,{at:now(),scope:mode,reply:'定期報告　'+day+'\n'+reply});
      d.done[mode]=day;
      changed=true;
    }
  }
  return changed;
}

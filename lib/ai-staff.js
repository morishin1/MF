import {randomUUID} from 'node:crypto';

export const units=['ENGER','エイトスペース','無限道場','EC','受託'];
export const initial=()=>({agents:[],tasks:[],events:[],usage:{}});
export function check(ok,hint='入力内容を確認してください。',status=400){
  if(!ok) throw Object.assign(new Error(hint),{pilotStatus:status});
}
function field(v,max=100){
  check(typeof v==='string' && v.trim() && v.length<=max);
  return v.trim();
}
export function eligible(ctx,ids){
  const e=ctx?.employee;
  return !!(ctx?.tenantId && e?.tenant_id===ctx.tenantId && e.status==='active'
    && ids.includes(e.id) && ctx.roles.some(r=>['owner','manager'].includes(r)));
}
export function report(rows){
  check(Array.isArray(rows) && rows.length===units.length);
  const money=n=>n===null||Number.isSafeInteger(n)&&n>=0&&n<=1e12;
  const result=units.map((unit,i)=>{
    const r=rows[i];
    check(r && money(r.target) && money(r.actual));
    const {target,actual}=r, missing=target===null||actual===null;
    return {unit,target,actual,missing,gap:missing?null:Math.max(0,target-actual),
      rate:missing||!target?null:Math.round(actual/target*1000)/10};
  });
  const valid=result.filter(r=>r.actual!==null);
  check(valid.length,'実績を少なくとも1事業分入力してください。');
  return {rows:result,partial:valid.length!==units.length,
    total:valid.reduce((n,r)=>n+r.actual,0),
    priority:valid.filter(r=>r.gap>0).sort((a,b)=>b.gap-a.gap).slice(0,3).map(r=>r.unit)};
}
export const related=(t,id)=>[t.by,t.reviewer].includes(id);
export function view(s,actor){
  const tasks=s.tasks.filter(t=>related(t,actor.id)&&(!t.match||actor.sales));
  return {agents:s.agents,tasks,schedule:actor.owner?s.schedule:null,lastRun:actor.owner?s.lastRun:null,events:s.events.filter(e=>!e.task||tasks.some(t=>t.id===e.task)).slice(-60)};
}
export function change(state,b,actor,people,now=new Date().toISOString(),limit=0){
  const s=structuredClone(state), id=actor.id;
  const a=s.agents.find(x=>x.id===b.agent);
  let t=s.tasks.find(x=>x.id===b.task), agent=a, job;
  const manager=()=>check(actor.owner,'経営者のみ操作できます。',403);
  const audit=action=>s.events.push({at:now,by:id,action,task:t?.id,agent:agent?.id});
  if(b.action==='match'){
    check(actor.sales&&a?.active&&b.reviewer!==id&&people.some(p=>p.id===b.reviewer&&p.sales),'営業権限のある承認者が必要です。',403);
    check(s.tasks.length<200&&b.open===true&&typeof b.code==='string'&&/^[a-zA-Z0-9_-]{1,40}$/.test(b.code));
    t={id:randomUUID(),by:id,reviewer:b.reviewer,agent:a.id,match:true,status:'pending',
      versions:[{at:now,source:b.code,match:shortlist(b.input)}]};
    s.tasks.unshift(t);
  }else if(b.action==='decision'){
    check(actor.sales&&t?.match&&t.reviewer===id&&t.status==='pending'&&people.some(p=>p.id===t.by&&p.sales), '判定できません。',403);
    agent=s.agents.find(x=>x.id===t.agent);
    const list=t.versions[0].match.candidates;
    const item=list.find(x=>x.id===b.candidate);
    check(agent?.active&&item&&['採用','保留','見送り'].includes(b.decision));
    item.decision=b.decision;item.reason=field(b.reason,150);
    if(list.every(x=>x.decision&&x.decision!=='保留'))t.status='accepted';
  }else if(b.action==='schedule'){
    manager();
    check(typeof b.enabled==='boolean');
    if(b.enabled) check(a?.active && people.some(p=>p.id===b.reviewer&&p.id!==id),'稼働中の秘書と承認者を指定してください。');
    s.schedule=b.enabled?{by:id,agent:a.id,reviewer:b.reviewer}:null;
    t=null;
  }else if(b.action==='register'){
    manager();
    check(s.agents.length<20 && !s.agents.some(x=>x.name===b.name?.trim()));
    agent={id:randomUUID(),name:field(b.name,40),by:id,active:false};
    s.agents.push(agent);
    t=null;
  }else if(b.action==='toggle'){
    manager(); check(a && typeof b.active==='boolean');
    a.active=b.active;t=null;
    if(!a.active) for(const [k,d] of Object.entries(s.dialogs||{})){
      if(k.endsWith('/'+a.id))delete d.lock;
    }
    if(!a.active) for(const item of s.tasks){
      if(item.agent===a.id && item.status==='running') item.status='failed';
    }
  }else if(b.action==='request'||b.action==='resubmit'){
    if(b.action==='request'){
      check(a?.active && people.some(p=>p.id===b.reviewer) && b.reviewer!==id,'別の在籍中の承認者を指定してください。');
      check(s.tasks.length<200,'試験運用の上限に達しました。');
      t={id:randomUUID(),agent:a.id,by:id,reviewer:b.reviewer,versions:[]};
      s.tasks.unshift(t);
    }else{
      check(!t?.match && t?.by===id && ['returned','failed'].includes(t.status),'再提出できません。',409);
      agent=s.agents.find(x=>x.id===t.agent);
      check(agent?.active && people.some(p=>p.id===t.reviewer) && t.versions.length<10);
    }
    const v={at:now,source:field(b.source,150),report:report(b.rows),note:'',mode:'calc'};
    t.versions.push(v); t.status='pending';
    if(b.ai===true){
      const month=new Date(Date.parse(now)+32400000).toISOString().slice(0,7);
      const used=s.usage[month]||0;
      check(used<limit,'AI利用が無効または月間回数の上限です。',409);
      s.usage[month]=used+1;
      v.mode='ai';t.status='running';
      job={task:t.id,version:t.versions.length,report:v.report};
    }
  }else{
    check(t && (!t.match||actor.sales) && related(t,id),'対象を確認できません。',403);
    agent=s.agents.find(x=>x.id===t.agent);
    check(t.versions.length===b.version,'最新版を確認してください。',409);
    if(b.action==='cancel'){
      check(t.by===id && ['running','pending','returned','failed'].includes(t.status));
      t.status='cancelled';
    }else{
      if(t.match)check(!t.versions[0].match.candidates.length&&b.action==='accepted');
      check(t.reviewer===id && t.by!==id,'承認権限がありません。',403);
      check(t.status==='pending' && agent?.active && people.some(p=>p.id===t.by),'状態が変わりました。',409);
      check(['accepted','returned','rejected'].includes(b.action));
      t.status=b.action;
      t.versions.at(-1).review={at:now,by:id,decision:b.action,reason:b.action==='accepted'?'':field(b.reason,300)};
    }
  }
  audit(b.action);
  return {s,job};
}
export function finish(s,job,result){
  const t=s.tasks.find(x=>x.id===job.task);
  if(!t||t.status!=='running'||t.versions.length!==job.version)return false;
  const v=t.versions.at(-1);
  t.status=result?'pending':'failed';
  if(result) Object.assign(v,result);
  s.events.push({at:new Date().toISOString(),task:t.id,agent:t.agent,by:'system',action:t.status});
  return true;
}

// Only opaque IDs and screening outcomes are accepted, never resumes or names.
export function shortlist(input){
  const lines=field(input,12000).split(/\r?\n/);
  check(lines.length<=200);
  const ids=new Set(),candidates=[],excluded={proposed:0,unavailable:0,mismatch:0};
  for(const line of lines){
    const [id,status,skill,rate,date,work,bonus,updated,...rest]=line.trim().split(/[,\t]/).map(x=>x.trim());
    check(/^[A-Za-z0-9_-]{1,40}$/.test(id)&&!ids.has(id)&&!rest.length&&
      ['可','提案済','不可'].includes(status)&&[skill,rate,date,work].every(x=>['○','×','?'].includes(x))&&
      /^\d{1,2}$/.test(bonus)&&/^\d{4}-\d\d-\d\d$/.test(updated)&&Number.isFinite(Date.parse(updated)),
      '候補ID、提案可否、必須4項目、歓迎一致数、更新日を確認してください。IDは重複できません。');
    ids.add(id);
    if(status==='提案済'){excluded.proposed++;continue;}
    if(status==='不可'){excluded.unavailable++;continue;}
    const conditions=[skill,rate,date,work];
    if(conditions.includes('×')){excluded.mismatch++;continue;}
    candidates.push({id,conditions,unknown:conditions.includes('?'),bonus:+bonus,updated});
  }
  candidates.sort((a,b)=>Number(a.unknown)-Number(b.unknown)||b.bonus-a.bonus||
    b.updated.localeCompare(a.updated)||a.id.localeCompare(b.id));
  return {candidates:candidates.slice(0,5),excluded};
}

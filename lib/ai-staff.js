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
  const valid=result.filter(r=>!r.missing);
  check(valid.length,'目標と実績を少なくとも1事業分入力してください。');
  return {rows:result,partial:valid.length!==units.length,
    total:valid.reduce((n,r)=>n+r.actual,0),
    priority:valid.filter(r=>r.gap>0).sort((a,b)=>b.gap-a.gap).slice(0,3).map(r=>r.unit)};
}
export const related=(t,id)=>[t.by,t.reviewer].includes(id);
export function view(s,actor){
  const tasks=s.tasks.filter(t=>related(t,actor.id));
  return {agents:s.agents,tasks,events:s.events.filter(e=>!e.task||tasks.some(t=>t.id===e.task)).slice(-60)};
}
export function change(state,b,actor,people,now=new Date().toISOString(),limit=0){
  const s=structuredClone(state), id=actor.id;
  const a=s.agents.find(x=>x.id===b.agent);
  let t=s.tasks.find(x=>x.id===b.task), agent=a, job;
  const manager=()=>check(actor.owner,'経営者のみ操作できます。',403);
  const audit=action=>s.events.push({at:now,by:id,action,task:t?.id,agent:agent?.id});
  if(b.action==='register'){
    manager();
    check(s.agents.length<20 && !s.agents.some(x=>x.name===b.name?.trim()));
    agent={id:randomUUID(),name:field(b.name,40),by:id,active:false};
    s.agents.push(agent);
    t=null;
  }else if(b.action==='toggle'){
    manager(); check(a && typeof b.active==='boolean');
    a.active=b.active;t=null;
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
      check(t?.by===id && ['returned','failed'].includes(t.status),'再提出できません。',409);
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
    check(t && related(t,id),'対象を確認できません。',403);
    agent=s.agents.find(x=>x.id===t.agent);
    check(t.versions.length===b.version,'最新版を確認してください。',409);
    if(b.action==='cancel'){
      check(t.by===id && ['running','pending','returned','failed'].includes(t.status));
      t.status='cancelled';
    }else{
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

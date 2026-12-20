import {test} from 'node:test';
import assert from 'node:assert/strict';
import {initial,change,view,report,finish,eligible} from '../lib/ai-staff.js';
const a={id:'a',owner:true}, b={id:'b'}, c={id:'c'}, people=[a,b,c];
const rows=[{target:28000000,actual:21000000},...Array(4).fill({target:null,actual:null})];
const step=(s,x,u=a)=>change(s,x,u,people,undefined,1).s;
const draft=step(initial(),{action:'register',name:'秘書'});
const agent=draft.agents[0].id;
const on=step(draft,{action:'toggle',agent,active:true});
const req={action:'request',agent,reviewer:b.id,source:'月報',rows};
const state=step(on,req), task=state.tasks[0].id;
const accept={action:'accepted',task,version:1};
test('KPI and missing units',()=>{
  const r=report(rows);
  assert.equal(r.rows[0].gap,7000000);assert.equal(r.rows[0].rate,75);
  assert.equal(r.partial,true);assert.equal(r.total,21000000);
  assert.equal(report([{target:0,actual:1},...rows.slice(1)]).rows[0].rate,null);
  assert.throws(()=>report(rows.slice(1)));
  assert.throws(()=>report(Array(5).fill(rows[1])));
});
test('department pilot requires active role and tenant',()=>{
  const e={tenantId:'t',roles:['owner'],employee:{id:'a',tenant_id:'t',status:'active'}};
  assert.ok(eligible(e,['a']));
  assert.ok(!eligible({...e,tenantId:'x'},['a']));
  assert.ok(!eligible(e,[]));
  assert.ok(!eligible({...e,roles:[]},['a']));
  e.employee.status='left';assert.ok(!eligible(e,['a']));
});
test('owner controls publication',()=>{
  assert.throws(()=>step(draft,req));
  assert.throws(()=>step(on,{action:'toggle',agent,active:false},b));
});
test('no self approval and no unrelated reads',()=>{
  assert.throws(()=>step(on,{...req,reviewer:'a'}));
  assert.throws(()=>step(state,accept));assert.throws(()=>step(state,accept,c));
  assert.equal(view(state,c).tasks.length,0);
  assert.ok(!view(state,c).events.some(e=>e.task));
});
test('stale version and duplicate approval rejected',()=>{
  const s=step(state,{...accept,action:'returned',reason:'修正'},b);
  const v=step(s,{...req,action:'resubmit',task});
  assert.throws(()=>step(v,accept,b));
  const ok={...accept,version:2};
  const closed=step(v,ok,b);
  assert.equal(closed.tasks[0].status,'accepted');
  assert.throws(()=>step(closed,ok,b));
});
test('monthly cap and late results after stop',()=>{
  const {s,job}=change(on,{...req,ai:true},a,people,undefined,1);
  assert.throws(()=>step(s,{...req,ai:true}));
  const stopped=step(s,{action:'toggle',agent,active:false});
  assert.equal(finish(stopped,job,{note:'late'}),false);
  assert.ok(finish(s,job,{note:'ok'}));
  assert.equal(s.tasks[0].status,'pending');
  assert.equal(finish(s,job,null),false);
});
import {parseKpi} from '../lib/ai-staff-kpi.js';
test('month guard, correction, yesterday and untargeted EC',()=>{
  const daily=[['','2026-12'],[],[],[],[],[0,0,0,'紹介・SES','SaaS','スペース','無限道場','EC売上（円）','','','受託売上（円）','EC確定売上'],['12/1','',0,10,20,0,0,9,null,null,null,5],['12/2','',0,99]];
  const p=[['','2026-12']];
  [12,18,28,21,53,67].forEach((x,i)=>p[x-1]=[['紹介・SES','SaaS','スペース','無限道場','EC','受託'][i],'売上',null,null,i<4?20:null]);
  const {rows}=parseKpi(daily,p,'2026-12-02');
  assert.equal(report(rows).total,35);
  assert.equal(rows[0].target,40);
  assert.throws(()=>parseKpi(daily,p,'2026-11-02'));
  assert.throws(()=>parseKpi(daily,p,'2026-12-01'));
});
test('candidate routing and individual holds',()=>{
  const x={...a,sales:true},y={...b,sales:true};
  const input=['A,可,○,○,○,○','B,可,?,○,○,○','C,提案済,○,○,○,○','D,可,×,○,○,○'].map(v=>v+',1,2026-12-01').join('\n');
  const m={action:'match',agent,reviewer:y.id,code:'X1',input,open:true};
  assert.throws(()=>step(on,m));
  let s=change(on,m,x,[x,y]).s;
  assert.equal(view(s,a).tasks.length,0);
  const list=s.tasks[0].versions[0].match;
  assert.deepEqual(list.candidates.map(c=>c.id),['A','B']);
  assert.equal(list.excluded.mismatch,1);
  const decide=(candidate,decision)=>change(s,{task:s.tasks[0].id,action:'decision',candidate,decision,reason:'条件'},y,[x,y]).s;
  s=decide('A','採用');s=decide('B','保留');assert.equal(s.tasks[0].status,'pending');
  s=decide('B','見送り');assert.equal(s.tasks[0].status,'accepted');
});
test('schedule requires owner and separate reviewer',()=>{
  const job={action:'schedule',agent,enabled:true,reviewer:b.id};
  assert.throws(()=>step(on,job,b));
  assert.throws(()=>step(on,{...job,reviewer:a.id}));
  assert.equal(step(on,job).schedule.by,a.id);
});

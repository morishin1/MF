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

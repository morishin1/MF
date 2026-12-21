import test from 'node:test';
import assert from 'node:assert/strict';
import {initial,change} from '../lib/ai-staff.js';
import {begin,chats,execute,complete,daily,pushReport} from '../lib/ai-staff-chat.js';
const u={id:'u',owner:true,sales:true},other={id:'other'};
const fixture=()=>({...initial(),agents:[{id:'s',name:'秘書',active:true},{id:'m',name:'照合',active:true}]});
let sequence=0;
const cmd=(text,agent='s')=>({action:'chat',text,agent,id:'chat-command-'+(++sequence),consent:true});
const rows=Array(5).fill({target:200,actual:80});
const read=async()=>({source:'テスト',rows});
const say=async()=>({tool:'none',reply:'会議の案です'});
async function run(s,text,model=say){
  const job=begin(s,cmd(text),u,10);
  if(job){await execute(s,job,u,read,model);assert.ok(complete(s,job,u));}
  return chats(s,u)[0].messages.at(-1);
}
test('private per actor and per agent; limited context',async()=>{
  const s=fixture();
  await run(s,'会議の準備');
  assert.equal(chats(s,other)[0].messages.length,0);
  assert.equal(chats(s,u)[1].messages.length,0);
  const next=begin(s,cmd('続き'),u,4);
  assert.deepEqual(next.history,[['会議の準備','会議の案です']]);
  assert.throws(()=>begin(s,cmd('並列'),u,4));
});
test('AI can request only server reads; results are excluded from external context',async()=>{
  const s=fixture();
  const result=await run(s,'進捗どう？',async()=>({tool:'kpi'}));
  assert.match(result.reply,/400円/);
  assert.equal(chats(s,{...u,owner:false})[0].messages.length,0);
  assert.deepEqual(begin(s,cmd('質問'),u,10).history,[]);
});
test('unauthorized reads, external actions, consent and quota',async()=>{
  const s=fixture();
  assert.throws(()=>begin(s,cmd('朝報'),other,1));
  assert.throws(()=>begin(s,cmd('保留候補'),other,1));
  assert.throws(()=>begin(s,{...cmd('挨拶'),consent:false},u,1));
  assert.throws(()=>begin(s,cmd('挨拶'),u,0));
  assert.match((await run(s,'顧客へ送って')).reply,/行えません/);
  assert.equal(s.tasks.length,0);
  assert.deepEqual(s.usage,{});
});
test('stopping prevents late replies',async()=>{
  const s=fixture(),job=begin(s,cmd('相談'),u,1);
  const next=change(s,{action:'toggle',active:false,agent:'s'},u,[]).s;
  assert.equal(complete(next,job,u),false);
  assert.throws(()=>begin(next,cmd('朝報'),u,1));
});
test('scheduled checks are scoped and idempotent, can be disabled',async()=>{
  const s=fixture(),rule={action:'chatRule',mode:'kpi',agent:'s',enabled:true};
  begin(s,rule,u);
  assert.equal(await daily(s,[{...u,owner:false}],'2026-12-21',read),false);
  assert.equal(await daily(s,[u],'2026-12-21',read),true);
  assert.equal(await daily(s,[u],'2026-12-21',read),false);
  begin(s,{...rule,enabled:false},u);
  assert.equal(await daily(s,[u],'2026-12-22',read),false);
  pushReport(s,{by:u.id,agent:'s'},'朝報','2026-12-22');
  assert.equal(chats(s,other)[0].messages.length,0);
});
test('anonymous ranking remains internal and has no write side effects',async()=>{
  const s=fixture();
  const m=await run(s,'候補抽出\nA,可,○,○,○,○,3,2026-12-20\nB,不可,○,○,○,○,3,2026-12-19');
  assert.match(m.reply,/A　適合/);
  assert.equal(s.tasks.length,0);
  assert.deepEqual(s.usage,{});
});
test('24h unattended review alerts only reviewer once',async()=>{
  const s=fixture();
  s.tasks.push({agent:'s',id:'123',by:'other',reviewer:'u',status:'pending',versions:[{at:'2020-01-01'}]});
  assert.equal(await daily(s,[u,other],'2026-12-21',read),true);
  assert.equal(await daily(s,[u,other],'2026-12-22',read),false);
  assert.equal(chats(s,other)[0].messages.length,0);
  assert.match(chats(s,u)[0].messages[0].reply,/24時間/);
});
test('failure is not represented as a successful action and lock clears',async()=>{
  const s=fixture();
  assert.ok((await run(s,'業務相談',async()=>{throw Error('secret');})).error);
  assert.equal(chats(s,u)[0].waiting,false);
  assert.ok(!JSON.stringify(chats(s,u)).includes('secret'));
});

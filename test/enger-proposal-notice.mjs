import test from 'node:test';
import assert from 'node:assert/strict';
import {createHmac,randomBytes,randomUUID} from 'node:crypto';
import handler from '../api/enger/proposal-notice.js';
const tenant='4c19bc4d-ad43-4e6a-9d93-9e6091d0dbac',company='27cb6934-570c-494e-b10d-64795fc1f25f';
const secret=randomBytes(32).toString('hex');
const hook=['https://hooks.slack.com','services','TA778EJ4Q','BTEST','stub'].join('/');
async function call(body, invalid=false, method='POST',version='enger-proposal-v1') {
  const sig=createHmac('sha256',secret).update([version,body.issued,body.tenant,body.company,body.id].join(':')).digest('hex');
  const res={setHeader(){},status(n){this.code=n;return this},json(value){this.result=value.receipt;}};
  await handler({method,body,headers:{'x-enger-signature':invalid?'0'.repeat(64):sig}},res);
  return [res.code,res.result];
}
test('Only Eight signed production deliveries, fixed Slack destination, no supplied message or URL',async t=>{
  const env=process.env;
  t.after(()=>{process.env=env;});
  process.env={VERCEL_ENV:'production',ENGER_EIGHT_PROPOSAL_KEY:secret,SALES_SLACK_WEBHOOK_URL:hook};
  const sent=t.mock.method(globalThis,'fetch',async()=>new Response('ok'));
  const ok={id:randomUUID(),tenant,company,issued:Date.now(),text:'secret-name',url:'https://invalid.example',channel:'different'};
  assert.deepEqual(await call(ok,false,'GET'),[200,'ready']);
  for(const bad of [{tenant:randomUUID()},{company:randomUUID()},{issued:Date.now()-90000},{id:'test&x'}])
    assert.deepEqual(await call({...ok,...bad}),[403,'invalid']);
  assert.deepEqual(await call(ok,true),[403,'invalid']);
  process.env.VERCEL_ENV='preview';
  assert.deepEqual(await call(ok),[503,'disabled']);
  process.env.VERCEL_ENV='production';
  process.env.SLACK_WEBHOOK_URL=hook;
  for(const value of ['',hook.replace('TA778EJ4Q','TOTHER'),hook.replace('slack.com','slack.com.invalid')]){
    process.env.SALES_SLACK_WEBHOOK_URL=value;
    assert.deepEqual(await call(ok),[503,'disabled']);
  }
  process.env.SALES_SLACK_WEBHOOK_URL=hook;
  assert.equal(sent.mock.callCount(),0);
  assert.deepEqual(await call(ok),[200,'accepted']);
  const [url,request]=sent.mock.calls[0].arguments;
  assert.equal(url,hook);
  assert.equal(request.redirect,'error');
  assert.ok(request.body.includes('companyId='+company+'&proposal='+ok.id));
  assert.doesNotMatch(request.body,/secret-name|different|invalid.example|channel/);
  const qa={...ok,tenant:'23b8ff9f-1547-4573-9bc6-c4a279c96c7b',company:'a8add86f-a01a-47e1-9a2c-052f4a21c219'};
  const simulated=body=>call(body,false,'POST','enger-proposal-qa-v1');
  assert.deepEqual(await call(qa),[403,'invalid']);
  for(const bad of [ok,{...qa,company},{...qa,tenant},{...qa,company:'55df3dbd-174f-485d-8cb4-e374b6bc5aee'}])
    assert.deepEqual(await simulated(bad),[403,'invalid']);
  assert.equal(sent.mock.callCount(),1);
  assert.deepEqual(await simulated(qa),[200,'accepted']);
  const testBody=sent.mock.calls[1].arguments[1].body;
  assert.match(testBody,/【テスト・対応不要】/);
  assert.ok(testBody.includes(qa.id));
  assert.doesNotMatch(testBody,/https:|secret-name|channel|エイト宛て/);
  sent.mock.mockImplementation(async()=>new Response('',{status:429}));
  assert.deepEqual(await call(ok),[429,'rate_limited']);
  sent.mock.mockImplementation(async()=>{throw Error('network')});
  assert.deepEqual(await call(ok),[502,'uncertain']);
});

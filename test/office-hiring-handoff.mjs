// Office人事労務のみ：採用決定をもとに安全なキュー、旧通知と現行PDFの状態を返す。
import assert from 'node:assert/strict';
import {createHandler} from '../api/office/hiring-documents.js';
const A='11111111-1111-4111-8111-111111111111',B='22222222-2222-4222-8222-222222222222';
const T='tenant-1';
const fixture={
 gw_hr_applicants:[
  {id:A,tenant_id:T,name:'架空 内定者',email:'test@example.test',stage:'offer',status:'offer_draft_pending',decision:'hired',offer_type:'part_time',employee_id:null,updated_at:'2026-11-15T01:00:00Z'},
  {id:B,tenant_id:T,name:'架空 待機者',stage:'applied',status:'todo',decision:null,offer_type:null,updated_at:'2026-11-15T01:00:00Z'},
  {id:'training',tenant_id:T,name:'育成枠',status:'offer_draft_pending',decision:'hired',offer_type:'training'},
  {id:'other-tenant',tenant_id:'other',name:'別会社',status:'offer_draft_pending',decision:'hired',offer_type:'part_time'}
 ],
 gw_hr_candidate_documents:[
  {applicant_id:A,tenant_id:T,kind:'terms',status:'published',created_at:'2026-11-15T01:00:00Z'},
  {applicant_id:A,tenant_id:T,kind:'employment_contract',status:'draft',created_at:'2026-11-15T01:01:00Z'}
 ],
 gw_hr_offers:[{applicant_id:A,tenant_id:T,notice_pdf_path:'test/path.pdf',sent_at:'2026-11-15T00:00:00Z',created_at:'2026-11-15T00:00:00Z',revoked_at:null}]
};
let ctx={tenantId:T,isHr:true,roles:['hr'],apps:['office']},breakDocs=false,breakLegacy=false;
const sb={from(table){
  let rows=fixture[table]||[];
  const builder={
    select(){return this;},
    eq(k,v){rows=rows.filter(r=>r[k]===v);return this;},
    in(k,values){rows=rows.filter(r=>values.includes(r[k]));return this;},
    order(k,{ascending=true}={}){rows=[...rows].sort((a,b)=>String(a[k]||'').localeCompare(String(b[k]||''))*(ascending?1:-1));return this;},
    range(from,to){rows=rows.slice(from,to+1);return this;},
    limit(n){rows=rows.slice(0,n);return this;},
    then(resolve){return Promise.resolve({data:rows,error:breakDocs&&table==='gw_hr_candidate_documents'||breakLegacy&&table==='gw_hr_offers'?{code:'PGRST202'}:null}).then(resolve)}
  };return builder;
}};
const handler=createHandler({requireUser:async()=>({id:'test-user'}),gwContext:async()=>ctx,admin:()=>sb});
async function call(method='GET',h=handler){
 const res={statusCode:200,headers:{},setHeader(k,v){this.headers[k]=v;},end(v){this.body=JSON.parse(v);}};
 await h({method,url:'/api/office/hiring-documents'},res);return res;
}
ctx={tenantId:T,roles:['recruiter'],apps:['hr'],isHr:false};
assert.equal((await call()).statusCode,403,'HR採用担当はOffice正式書類キューに入れない');
ctx={tenantId:T,roles:['finance'],apps:['office'],isHr:false};
assert.equal((await call()).statusCode,403,'Office経理も労務へ入れない');
ctx={tenantId:T,isHr:true,roles:['hr'],apps:['office']};
let res=await call();assert.equal(res.statusCode,200);
assert.equal(res.body.ready,true);
assert.equal(res.body.candidates.length,1,'本人と同一テナント・内定済みだけ、育成枠は除外');
assert.equal(res.body.pending,0,'書類を登録済みなら本人公開・署名未確認でも書類未対応に数えない');
const savedContract=fixture.gw_hr_candidate_documents.pop();
const missing=await call();
assert.equal(missing.body.pending,1,'契約書が無い場合だけ未アップロードに数える');
assert.equal(missing.body.candidates[0].uploadedKinds.employment_contract,false);
fixture.gw_hr_candidate_documents.push(savedContract);

// 主書類のみ必須。労働条件通知書は別紙がある場合に追加する。
const savedTerms=fixture.gw_hr_candidate_documents.shift();
res=await call();
assert.equal(res.body.pending,0,'雇用契約書があれば別紙なしでも契約書未登録に数えない');
assert.deepEqual(res.body.candidates[0].availableKinds,['employment_contract','terms']);
assert.equal(res.body.candidates[0].primaryKind,'employment_contract');
assert.equal(res.body.candidates[0].uploadedKinds.terms,false);
fixture.gw_hr_candidate_documents.unshift(savedTerms);
// 採用区分が空欄なら契約種別を勝手に推測せず、入力を止める。
const applicant=fixture.gw_hr_applicants[0],originalType=applicant.offer_type;
applicant.offer_type=null;
res=await call();
assert.equal(res.body.candidates[0].primaryKind,null);
assert.deepEqual(res.body.candidates[0].availableKinds,[]);
assert.equal(res.body.pending,0,'区分未設定を契約書未登録に数えない');
// 業務委託は委託契約書1種類だけ。
applicant.offer_type='contractor';
res=await call();
assert.equal(res.body.candidates[0].primaryKind,'contractor_contract');
assert.deepEqual(res.body.candidates[0].availableKinds,['contractor_contract']);
assert.equal(res.body.pending,1);
fixture.gw_hr_candidate_documents.push({applicant_id:A,tenant_id:T,kind:'contractor_contract',status:'draft',created_at:'2026-11-15T02:00:00Z'});
res=await call();
assert.equal(res.body.pending,0,'業務委託契約書の登録で未登録者ではなくなる');
fixture.gw_hr_candidate_documents.pop();applicant.offer_type=originalType;
res=await call();
const readonly=createHandler({requireUser:async()=>({id:'test-user'}),gwContext:async()=>ctx,admin:()=>sb,canSeeSalary:()=>false});
const readonlyReply=await call('GET',readonly);
assert.equal(readonlyReply.statusCode,200,'Office人事労務は給与権限がなくても引継ぎ状況を閲覧できる');
assert.equal(readonlyReply.body.canManageDocuments,false,'PDF操作権限は別に管理');

assert.equal(res.body.candidates[0].workflow.offer,'旧通知で本人へ送付済み');
assert.equal(res.body.candidates[0].workflow.phase,'contract_review');
assert.equal(res.body.candidates[0].workflow.terms,'本人に公開済み');
assert.equal(res.body.candidates[0].workflow.contract,'アップロード済み（未公開）');
assert.deepEqual(res.body.candidates[0].uploadedKinds,{
 terms:true,employment_contract:true,contractor_contract:false
},'Office画面には公開/署名と無関係な2値のアップロード状態を返す');
assert.ok(!JSON.stringify(res.body).includes('test/path.pdf'),'Storageの内部パスを返さない');
assert.ok(!JSON.stringify(res.body).includes('架空 待機者'),'未採用・他社のデータを返さない');
breakLegacy=true;res=await call();assert.equal(res.statusCode,200,'旧通知の状態取得失敗でも新台帳は参照できる');
assert.equal(res.body.candidates[0].workflow.offer,'旧通知の状況はHRで確認','旧通知を未発行と誤認しない');
breakLegacy=false;breakDocs=true;res=await call();
assert.equal(res.statusCode,503,'書類台帳を取得できないときは未提出と表示しない');
assert.equal(res.body.ready,false);
assert.equal(res.body.candidates,undefined,'書類取得失敗時は未アップロードと断定しない');
breakDocs=false;
const originalDocs=fixture.gw_hr_candidate_documents;
fixture.gw_hr_candidate_documents=Array.from({length:1000},(_,i)=>({
 applicant_id:A,tenant_id:T,kind:'employment_contract',status:'draft',created_at:'2026-11-15T02:00:'+String(i%60).padStart(2,'0')+'Z'
}));
res=await call();
assert.equal(res.statusCode,503,'1000件上限で台帳が途切れたときに2値ステータスを断定しない');
assert.equal(res.body.error,'documents_truncated');
fixture.gw_hr_candidate_documents=originalDocs;
console.log('PASS Office handoff queue: role/tenant checks, legacy sent offer, actual PDF status, fail-closed');

// 本人の回答だけを入社準備に使う。旧方式・PDF方式の二重登録、辞退と取り消しも確認。
const oldFlag=process.env.HR_PDF_FLOW;
try {
 process.env.HR_PDF_FLOW='1';
 const source=async()=>(await call()).body.candidates[0]?.agreementSource;
 const offer=fixture.gw_hr_offers[0];
 applicant.status='accepted';
 assert.equal(await source(),null,'手動ステータスと送付記録だけでは未承諾');
 offer.accepted_at='2026-11-16T12:00:00Z';
 assert.equal(await source(),'legacy');
 offer.revoked_at='2026-11-17T12:00:00Z';
 assert.equal(await source(),null);
 offer.revoked_at=null;
 const flow={id:'pdf',tenant_id:T,applicant_id:A,phase:'offer_sent'};
 fixture.gw_hr_pdf_flows=[flow];
 assert.equal(await source(),null,'PDF移行後は旧通知の承諾を引き継がない');
 flow.accepted_at=offer.accepted_at;flow.phase='terms_preparing';
 assert.equal(await source(),'pdf');
 for(const phase of ['declined','cancelled']){
   flow.phase=phase;
   assert.equal((await call()).body.candidates.length,0);
 }
 flow.phase='joined';
 assert.equal(await source(),null);
 assert.equal((await call()).body.candidates[0].workflow.completed,true);
} finally {
 if(oldFlag===undefined)delete process.env.HR_PDF_FLOW;else process.env.HR_PDF_FLOW=oldFlag;
}
console.log('PASS Office agreement sources and terminal states');

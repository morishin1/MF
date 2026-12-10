// Actual browser, local fixtures only: no real applicants, database or email.
import assert from 'node:assert/strict';
import {launch,BASE} from '../_browser.mjs';
import {OFFER_TYPES_PUBLIC} from '../../lib/hr-offer-types.js';
import fs from 'node:fs';
import {shotPath} from '../_shot.mjs';
const browser=await launch();
try {
 for(const width of [1440,1280,390]) {
  const page=await browser.newPage({viewport:{width,height:1000}}),errors=[],writes=[],detailReads=[];
  page.setDefaultTimeout(7000);
  page.on('pageerror',e=>{errors.push(String(e));console.error(String(e));});
  const a={id:'a1',name:'確認用 太郎',jobTitle:'生成AIを活用したITサービスの運営・顧客サポート',source:'Wantedly',stage:'offer',stageLabel:'内定',status:'offer_draft_pending',statusLabel:'合格通知作成待ち',decision:'hired',nextActionKey:'createOffer',nextActionCta:'合格通知PDFをアップロード',note:'メモの一行目\nメモの二行目\n詳しい内容はスクロールで確認',recruiterName:'採用 担当',docs:{},alerts:[{key:'overdue',label:'期限超過'}],overdue:true,decisionDueOn:'2026-10-20'};
  const rows=[a,{...a,id:'a2',name:'確認用 花子',stage:'ceo_interview',stageLabel:'社長面談',status:'interview_scheduled',statusLabel:'面談予定',decision:null,nextActionKey:'conduct',nextActionCta:'面談を実施済みにする'},{...a,id:'a3',name:'合意済み 次郎',status:'accepted',statusLabel:'承諾済み',pdfFlow:{phase:'terms_preparing',acceptedAt:'2026-11-14'}}];
  const me={userId:'pipeline-tester',email:'owner@example.test',isAdmin:true,appRole:'admin',access:{recruit:true,officeHr:true},gw:{tenantId:'tenant',isAdmin:true,roles:['owner'],employee:{id:'owner',display_name:'確認用'}}};
  await page.addInitScript(()=>localStorage.setItem('kp_session',JSON.stringify({access_token:'fake',email:'owner@example.test'})));
  await page.route('**/*',route=>{
   const req=route.request(),u=new URL(req.url());if(u.origin!==new URL(BASE).origin)return route.abort();
   if(!u.pathname.startsWith('/api/')){
    if(process.env.TEST_OFFLINE!=='1')return route.continue();
    try {const body=fs.readFileSync(new URL('../..'+u.pathname,import.meta.url));const ext=u.pathname.split('.').pop();return route.fulfill({body,contentType:({html:'text/html',js:'application/javascript',css:'text/css',svg:'image/svg+xml'}[ext]||'application/octet-stream')});}catch{return route.fulfill({status:404,body:''});}
   }
   const send=body=>route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(body)});
   if(req.method()!=='GET')writes.push({path:u.pathname,body:req.postDataJSON()});
   if(u.pathname==='/api/me')return send(me);
   if(u.pathname==='/api/hr/applicants/detail'){detailReads.push(u.searchParams.get('id'));const id=u.searchParams.get('id');return send({applicant:rows.find(a=>a.id===id)||a,interviews:[],offers:[],timeline:[],offerTypes:OFFER_TYPES_PUBLIC,offerTypeReady:true,salaryVisible:true});}
   if(u.pathname==='/api/hr/applicants')return send({applicants:rows,employees:[],statuses:[],sources:{counts:[]}});
   if(u.pathname==='/api/hr/documents')return send({documents:[],limits:{}});
   if(u.pathname==='/api/notifications')return send({notifications:[],unread:0});
   return send({});
  });
  await page.goto(`${BASE}/hr/applicants.html?scope=all`);await page.locator('[data-applicant="a1"]').waitFor();
  // Hovering over identity and empty row space must never navigate, load details or mark read.
  const initialUrl=page.url();
  for(const target of ['[data-applicant="a1"] .hr-nm','[data-applicant="a2"] .hr-registered']){
   await page.locator(target).hover();await page.waitForTimeout(650);
   assert.equal(await page.locator('.hr-detail,.hr-work-modal').count(),0,'hover never opens applicant details');
   assert.equal(page.url(),initialUrl,'hover never changes the URL');
  }
  assert.deepEqual(detailReads,[],'hover never fetches applicant details');
  assert.deepEqual(writes,[],'hover never marks read or writes state');
  assert.equal(await page.locator('#rows [data-current-state]').count(),3);
  assert.equal(await page.getByRole('columnheader',{name:'警告',exact:true}).count(),0);
  assert.equal(await page.locator('#rows select:not(.hr-next-choice)').count(),0,'no duplicate editable status in the row');
  assert.equal(await page.locator('#rows select').count(),0,'no tiny dropdowns in the row');assert.equal(await page.locator('#rows .hr-next-phase-trigger').count(),2,'editable stages use explicit dialog buttons');
  assert.equal(await page.locator('#stage-tabs button').count(),8);
  assert.match(await page.locator('[data-applicant="a3"] button.hr-list-cta').getAttribute('onclick'),/runListNext/);
  if(width>=1280){const wrap=await page.locator('body > .wrap').boundingBox();assert.ok(Math.abs(wrap.width-1200)<2,'uses the same 1200px shell as Office');const row=await page.locator('[data-applicant="a1"]').boundingBox();assert.ok(row.height<=74,'readable name, category and job fit a compact row');}
  if(process.env.TEST_SHOTS==='1')await page.screenshot({path:shotPath(`pipeline-${width}.png`),fullPage:true});
  rows[1].status='ceo_decision_pending';rows[1].statusLabel='社長判断待ち';rows[1].nextActionKey='decide';rows[1].nextActionCta='採用判断をする';
  await page.evaluate(()=>load());await page.waitForFunction(()=>document.getElementById('hr-new-count').textContent==='1');
  await page.getByRole('button',{name:/^未読の更新 1$/}).click();assert.equal(await page.locator('#rows tr.click').count(),1);
  await page.reload();await page.waitForFunction(()=>document.getElementById('hr-new-count').textContent==='1');
  // 行・氏名のクリックは応募者詳細。対応モーダルは「次の対応」ボタンで開く。
  await page.locator('[data-applicant="a2"] .hr-nm').click();
  await page.locator('.hr-detail #hr-detail-tab').waitFor();
  assert.equal(await page.locator('.hr-work-modal').count(),0,'名前クリックでは対応モーダルを重ねない');
  assert.equal(await page.locator('#hr-detail-next').count(),0,'詳細にはNEXTを重複表示しない');
  assert.equal(await page.locator('#hr-new-count').textContent(),'0','更新済み応募者を開くと新着が消える');
  await page.evaluate(()=>{closeModal();});
  await page.locator('[data-applicant="a2"] .hr-nm').hover();await page.waitForTimeout(650);
  assert.equal(await page.locator('.hr-detail,.hr-work-modal').count(),0,'closing the dialog while the pointer remains on a row does not reopen it');
  await page.locator('[data-applicant="a2"]').focus();await page.locator('[data-applicant="a2"]').press('Enter');
  await page.locator('.hr-detail #hr-detail-tab').waitFor();
  await page.evaluate(()=>closeModal());
  await page.locator('[data-applicant="a2"] .hr-list-cta').click();
  await page.locator('.hr-work-modal .hr-work-task').waitFor();
  await page.getByRole('button',{name:'応募者情報',exact:true}).click();
  await page.locator('.hr-detail #hr-detail-tab').waitFor();
  await page.evaluate(()=>{closeModal();});
  // 内定通知は自動生成ではなく、契約と分離した原本PDFアップロードを主操作にする。
  await page.locator('[data-applicant="a1"] button.hr-list-cta').click();
  await page.locator('.hr-pdf-work-modal [data-action="upload"]').waitFor();
  assert.equal(await page.locator('.hr-pdf-work-modal [data-action="upload"]').isDisabled(),true,'PDF未選択ならアップロード不可');
  assert.equal(await page.locator('.hr-pdf-work-modal [data-action="publish"]').count(),0,'確認せず本人公開しない');
  const reads=writes.filter(w=>w.path==='/api/hr/applicant-state'&&w.body?.action==='read');
  assert.ok(reads.length>=2,'opening applicant details records read state');
  assert.ok(reads.every(w=>rows.some(a=>a.id===w.body.id)),'read state belongs to displayed applicants');
  assert.deepEqual(writes.filter(w=>!reads.includes(w)),[],'no mail or applicant changes on navigation');
  assert.deepEqual(errors,[]);
  await page.close();console.log(`HR pipeline browser ${width}px PASS`);
 }
} finally {await browser.close();}

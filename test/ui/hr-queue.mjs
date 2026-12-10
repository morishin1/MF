// Local fixtures only. Never use a real applicant, session, or messaging provider.
import assert from 'node:assert/strict';
import {launch,BASE,jstToday} from '../_browser.mjs';
import {openHrSection} from '../_hr-section.mjs';
import {shotPath} from '../_shot.mjs';

const browser=await launch();
const employees=[{id:'e1',display_name:'山本 美紀'},{id:'e2',display_name:'佐々木 翔'}];
const base={createdAt:'2026-11-16T02:54:00Z',updatedAt:'2026-11-16T02:54:00Z',
  stage:'casual_interview',jobTitle:'企業と人をつなぐマッチングカスタマーサクセス',source:'Wantedly',
  status:'eval_pending',statusLabel:'評価入力待ち',nextActionKey:'evaluate',recruiterId:'e1',recruiterName:'山本 美紀',
  docs:{resume:true,workHistory:true},note:'最終面談を検討中。\n候補日を確認する。'};
try {
  for(const width of [1440,1101,768,390,320]){
    const people=[
      {...base,id:'a',name:'佐藤 花',decisionDueOn:jstToday(-1),overdue:true,nextInterviewAt:'2026-12-11T15:30:00Z'},
      {...base,id:'b',name:'高橋 健太',offerType:'executive_employee',status:'ceo_recommend_pending',stage:'ceo_recommend',statusLabel:'社長推薦待ち',nextActionKey:'recommend',recruiterName:'佐々木 翔',recruiterId:'e2',jobTitle:'法人営業',decisionDueOn:jstToday(),note:'推薦理由をまとめる'},
      {...base,id:'c',name:'田中 葵',offerType:'part_time',status:'interview_scheduled',statusLabel:'代表面談',stage:'ceo_interview',nextActionKey:'conduct',nextInterviewAt:'2026-12-14T05:30:00Z',nextInterviewId:'iv1',jobTitle:'採用アシスタント',note:'勤務時間を相談'},
      {...base,id:'d',name:'清水 海斗',stage:'applied',offerType:'trial_2weeks',status:'todo',jobTitle:'システム開発',note:'7日目の評価を確認'},
      {...base,id:'e',name:'中村 結衣',stage:'offer',decision:'hired',agreementSource:'legacy',status:'accepted',statusLabel:'承諾済み',offerType:'executive_employee',jobTitle:'インフラエンジニア',note:'入社予定日を確認'},
      {...base,id:'f',name:'終了済み',status:'declined'},
      {...base,id:'g',name:'不採用決定済み',decision:'rejected'},
    ];
    const writes=[],errors=[],requests=[];
    const page=await browser.newPage({viewport:{width,height:920},timezoneId:'UTC'});
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>errors.push(e.message));
    await page.addInitScript(()=>localStorage.setItem('kp_session',JSON.stringify({access_token:'fixture',email:'test@example.test'})));
    await page.route('**/*',route=>{
      const req=route.request(),url=new URL(req.url()),p=url.pathname;
      if(url.origin!==new URL(BASE).origin)return route.abort();
      if(!p.startsWith('/api/'))return route.continue();
      const send=json=>route.fulfill({json});
      const b=req.method()==='GET'?null:req.postDataJSON();
      if(b)writes.push({p,b});
      if(p==='/api/me')return send({userId:'hr-test',isAdmin:true,email:'test@example.test',access:{recruit:true,officeHr:width!==320},gw:{tenantId:'t',roles:['owner'],employee:employees[0]}});
      if(p==='/api/hr/progress'){
        if(b.dryRun)return send({token:'check-'+b.id,warnings:[]});
        assert.equal(b.token,'check-'+b.id);
        const person=people.find(x=>x.id===b.id);
        person.manualProgress={phase:b.to};
        if(b.to==='office'){
          person.officeRequestSource='manual';
          requests.push({id:b.id,name:person.name,plannedCategory:'正社員',preliminary:true,availableKinds:[],
            nextAction:'HRに条件と開始日を確認する',request:{key:'r'+b.id,isNew:true,source:'manual',message:b.officeMessage}});
        }
        return send({ok:true});
      }
      if(p==='/api/office/hiring-documents'&&b){
        const item=requests.find(x=>x.id===b.id&&x.request.key===b.requestKey);
        assert.equal(b.action,'receive');item.request.isNew=false;
        return send({ok:true});
      }
      if(p==='/api/office/hiring-documents')return send({ready:true,canManageDocuments:false,candidates:[...requests,
        {id:'x',name:'書類 準備中',plannedCategory:'パート',primaryKind:'employment_contract',availableKinds:['employment_contract']},
        {id:'e',name:'中村 結衣',plannedCategory:'正社員',primaryKind:'employment_contract',availableKinds:['employment_contract'],agreementSource:'legacy'},
        {id:'p',name:'田口 一郎',plannedCategory:'正社員',primaryKind:'employment_contract',availableKinds:['employment_contract'],agreementSource:'pdf'},
      ]});
      if(p==='/api/hr/applicants')return send({applicants:people,employees});
      if(p==='/api/hr/applicant-state')return send({states:[{id:'d',currentTrial:{status:'active'}}]});
      if(p==='/api/hr/learning')return send({items:[{id:'d',participation:'on',courses:[{title:'ネットワーク入門',progressPercent:40}],plan:{startOn:'2026-12-01',endOn:'2026-12-14',goals:[{label:'演習',current:1,target:2}]},goalPercent:50}]});
      if(p==='/api/hr/applicants/detail'){
        const a=people.find(x=>x.id===(b?.id||url.searchParams.get('id')));
        if(b?.action==='classifyRecruitment'){assert.equal(b.expectedUpdatedAt,a.updatedAt);a.offerType=b.offerType;}
        if(b?.recruiterId){a.recruiterId=b.recruiterId;a.recruiterName=employees.find(e=>e.id===a.recruiterId).display_name;}
        if(b?.action==='saveNote'){assert.equal(b.expectedNote,a.note);a.note=b.note;a.updatedAt='2026-12-10T00:00:00Z';}
        if(b?.action==='setStatus'){
          if(b.dryRun)return send({from:a.status,to:b.status,warnings:[]});
          a.status=b.status;
        }
        return send({applicant:a,interviews:[],timeline:[],offers:[],statusOptions:['scheduling','declined','passed'].map(key=>({key}))});
      }
      if(p==='/api/hr/applicants/bulk'&&b.action==='delete'){
        for(const id of b.ids) people.splice(people.findIndex(x=>x.id===id),1);
        return send({deleted:b.ids.length});
      }
      return send({});
    });
    await page.goto(BASE+'/hr/applicants.html');
    const row=id=>page.locator('#rows [data-applicant="'+id+'"]');
    const choose=async value=>page.locator('#hr-row-menu [data-value="'+value+'"]').click();
    await page.locator('[data-stage=new][aria-pressed=true]').waitFor();
    assert.deepEqual(await page.locator('#stage-tabs button').evaluateAll(list=>list.map(b=>b.dataset.stage)),['new','screening','interview','final','trial','offer','office','all']);
    await page.getByText('すべての応募者を見る').click();
    await row('a').waitFor();
    await page.waitForFunction(()=>document.querySelector('[data-stage=trial] .n').textContent==='1');
    assert.equal(await page.locator('#rows .hr-list-cta').count(),5);
    assert.equal(await page.locator('#rows .hr-next-controls button').count(),5);
    assert.equal(await row('a').locator('.hr-registered').innerText(),'2026/11/16');
    assert.match(await row('a').locator('.hr-dates').innerText(),/12\/12 00:30/);
    assert.match(await row('a').locator('.over').innerText(),/超過/);
    assert.equal(await row('b').locator('.hr-dates time').count(),1);
    assert.equal(await row('d').locator('.hr-dates').innerText(),'—','未定を本日と表示しない');
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no page overflow '+width);
    if(process.env.TEST_SHOTS==='1'){
      const head=await page.locator('.hr-list-head').boundingBox();
      const card=await page.locator('.hr-list-card').boundingBox();
      const margin=Math.min(20,card.x);
      await page.screenshot({path:shotPath('hr-queue-'+width+'.png'),fullPage:true,
        clip:{x:card.x-margin,y:head.y-margin,width:card.width+margin*2,height:card.y+card.height-head.y+margin*2}});
    }
    if(width>1100){
      for(const id of ['a','b','c','d','e'])assert.ok((await row(id).boundingBox()).height<=74,'compact row '+id+' at '+width);
    }
    await page.locator('[data-stage=office]').click();
    assert.equal(await page.locator('#rows tr.click').count(),1);
    await row('e').waitFor();
    if(width===320){
      await row('e').locator('.hr-list-cta').click();
      await page.locator('#hr-panel-office').waitFor();
      assert.equal(await page.locator('#hr-panel-office a').count(),0);
      await page.locator('.hr-detail-close').click();
    }
    await page.locator('[data-stage=all]').click();
    await row('d').locator('.hr-list-cta').click();
    await page.getByText(/達成率 50%/).waitFor();
    await openHrSection(page,'learning');
    await page.getByText(/ネットワーク入門.*40%/).waitFor();
    assert.equal(await page.locator('.hr-applicant-section[open]').count(),1);
    await page.locator('.hr-detail-close').click();
    await row('a').locator('input[type=checkbox]').check();
    await page.locator('#q').fill('佐々木翔');
    assert.equal(await page.locator('#rows tr.click').count(),1);
    assert.equal(await page.locator('#bulkbar button').count(),0);
    await page.locator('#q').fill('');
    await row('a').locator('textarea').fill('勤務時間を確認');
    await row('a').locator('textarea').blur();
    await page.waitForFunction(()=>document.querySelector('#list-note-state-a').textContent==='保存済み');
    await row('a').locator('.hr-category-chip').click();await choose('part_time');
    await row('a').locator('.hr-category-chip').filter({hasText:'パート'}).waitFor();
    await row('a').locator('.hr-recruiter-choice').click();await choose('e2');
    await row('a').locator('.hr-recruiter-choice').filter({hasText:'佐々木'}).waitFor();
    await row('a').locator('[data-current-state]').click();
    await page.locator('#hr-next-phase-fine').click();
    await page.selectOption('#hr-next-phase','status:scheduling');
    await page.getByText('変更を確認',{exact:true}).click();
    await page.locator('#list-edit-save').click();
    await page.locator('#list-edit-save').waitFor({state:'hidden'});
    assert.equal(people[0].status,'scheduling');
    await row('b').locator('input').check();
    await row('a').locator('.hr-row-more').click();await choose('delete');
    await page.locator('#hr-modal-root').getByText('キャンセル').click();
    assert.equal(writes.some(w=>w.b.action==='delete'),false);
    await row('a').locator('.hr-row-more').click();await choose('delete');
    await page.getByRole('button',{name:'削除する',exact:true}).filter({visible:true}).click();
    await row('a').waitFor({state:'detached'});
    assert.deepEqual(writes.find(w=>w.b.action==='delete').b.ids,['a']);
    assert.ok(await row('b').locator('input').isChecked());
    await row('c').locator('.hr-row-more').click();await choose('declined');
    await page.locator('#list-edit-save').click();
    await row('c').waitFor({state:'detached'});
    await page.locator('#filter-toggle').click();
    await page.selectOption('#category-scope','closed');
    await row('c').waitFor();
    assert.equal(await page.locator('#rows tr.click').count(),3);
    assert.equal(await row('g').locator('[data-current-state]').innerText(),'不採用');
    if(width===1440||width===390){
      await page.selectOption('#category-scope','active');
      await page.locator('[data-stage=final]').click();
      await row('b').locator('input').check();
      await page.locator('.hr-bulkbar button',{hasText:'ステータス変更'}).click();
      assert.deepEqual((await page.locator('#bs-status option').allTextContents()).slice(1),['事前選考','面談','代表面談','トライアル','内定・合意','OFFICE']);
      await page.selectOption('#bs-status','office');
      await page.locator('#bs-status-message').fill('契約開始日の確認をお願いします');
      assert.equal(requests.length,0);
      if(process.env.TEST_SHOTS==='1')await page.screenshot({path:shotPath('hr-pass-'+width+'.png')});
      await page.locator('#bs-submit').click();
      await page.locator('[data-stage=office][aria-pressed=true]').waitFor();
      await row('b').locator('[data-current-state]').filter({hasText:'OFFICE'}).waitFor();
      assert.equal((await page.locator('[data-stage=office] .n').innerText()).trim(),'2');
      assert.equal(requests.length,1);
      await row('b').locator('.hr-list-cta').click();
      await page.locator('#office-receive').waitFor();
      assert.match(await page.locator('#office-request').innerText(),/契約開始日の確認/);
      assert.equal(await page.locator('#office-hiring-docs [data-kind]').count(),0);
      assert.equal(await page.locator('#office-new').innerText(),'新着 1');
      await page.goto(BASE+'/office/index.html');
      await page.locator('#office-inbox a').first().waitFor();
      assert.match(await page.locator('#office-inbox').innerText(),/HRからの新着 1件/);
      assert.match(await page.locator('#office-inbox').innerText(),/契約開始日の確認/);
      await page.locator('#office-inbox a').first().click();
      await page.locator('#office-receive').waitFor();
      assert.equal(requests[0].request.isNew,true);
      assert.equal(await page.locator('.o-person').count(),1);
      if(process.env.TEST_SHOTS==='1')await page.screenshot({path:shotPath('office-pass-'+width+'.png')});
      await page.locator('#office-receive').click();
      await page.locator('#office-request').getByText(/受取済み/).waitFor();
      assert.equal(await page.locator('#office-new').innerText(),'新着 0');
      assert.match(await page.locator('#office-request').innerText(),/開始日を確認/);
      await page.goto(BASE+'/hr/applicants.html');
      await page.locator('[data-stage=office]').click();
      await row('e').locator('.hr-list-cta').click();
      await page.locator('[data-candidate=e][aria-selected=true]').waitFor();
      assert.equal(await page.locator('#office-hiring-next a').getAttribute('href'),'/office/onboarding-checklist.html?applicantId=e');
      await page.locator('#office-agreed').click();
      assert.equal(await page.locator('.o-person').count(),2);
      await page.locator('#office-hiring-search').fill('田口一郎');
      assert.equal(await page.locator('.o-person').count(),1);
      assert.equal(await page.locator('#office-hiring-next a').count(),0);
      await page.locator('.o-person').click();
      assert.match(await page.locator('#office-hiring-next a').getAttribute('href'),/pdf-flow.*applicantId=p&scope=office/);
      await page.goto(BASE+'/office/hiring-documents.html?applicantId=missing');
      await page.getByText(/指定された方は対象一覧にいません/).waitFor();
      assert.equal(await page.locator('.o-person[aria-selected=true]').count(),0);
    }
    assert.deepEqual(errors,[]);
    assert.ok(writes.every(w=>['/api/hr/applicants/detail','/api/hr/applicants/bulk','/api/hr/applicant-state','/api/hr/progress','/api/office/hiring-documents','/api/devices/me'].includes(w.p)));
    await page.close();
    console.log('HR queue '+width+'px PASS');
  }
}finally{await browser.close();}

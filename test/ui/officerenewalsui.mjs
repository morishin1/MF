import assert from 'node:assert/strict';
import {launch,BASE} from '../_browser.mjs';
const br=await launch();
const id="11111111-1111-4111-8111-111111111111";
const fixture=[
 {employeeId:id,name:'架空 甲',contractType:'契約社員',group:'overdue',daysLeft:1,periodTo:'2026-12-01',reviewOn:'2026-11-01',nextAction:'更新状況を確認'},
 {employeeId:id,name:'架空 乙',contractType:'業務委託',group:'missing',daysLeft:null,nextAction:'現契約書を照合'},
 {employeeId:id,name:'架空 丙',contractType:'契約社員',group:'recorded',daysLeft:0,periodTo:'2026-11-30',decision:'renew',nextAction:'新契約書の締結状況を確認'},
 {employeeId:id,name:'架空 丁',contractType:'契約社員',group:'later',daysLeft:70,nextAction:'面談を調整'},
];
try{
 for(const width of [1200,390]){
  const ctx=await br.newContext({viewport:{width,height:900}});
  await ctx.addInitScript(()=>localStorage.setItem('kp_session',JSON.stringify({access_token:'synthetic',email:'office@example.test'})));
  let allowed=true,fail=false,queries=0;
  const page=await ctx.newPage();
  await ctx.route('**/*',async route=>{
    const u=new URL(route.request().url());
    const send=(value,status=200)=>route.fulfill({status,contentType:'application/json',body:JSON.stringify(value)});
    if(u.origin!==new URL(BASE).origin)return route.abort();
    if(u.pathname==='/api/me')return send({email:'office@example.test',isAdmin:allowed,appRole:allowed?'admin':'member',
      gw:{tenantId:'tenant-test',roles:allowed?['owner']:[],employee:{id,status:'active',display_name:'架空Office担当'}},
      access:{officeHr:allowed,officeFinance:!allowed}});
    if(u.pathname==='/api/contracts'&&u.searchParams.get('view')==='renewals'){
      queries++;
      return fail?send({error:'renewals_unavailable',hint:'契約台帳を確認できませんでした。'},503):send({today:'2026-11-30',rows:fixture});
    }
    if(u.pathname==='/api/contracts'&&u.searchParams.get('employeeId')===id)return send({employee:{id,display_name:'架空 甲'},contracts:[],milestones:[]});
    if(u.pathname.startsWith('/api/'))return send({});
    return route.continue();
  });
  await page.goto(BASE+'/office/');
  const entry=page.locator('#office-renewals-entry a');
  await entry.waitFor({state:'visible'});await entry.click();
  await page.locator('#ren-rows tr').first().waitFor();assert.equal(await page.locator('#ren-rows tr').count(),3);
  await page.locator('#ren-search').fill('架空乙');assert.equal(await page.locator('#ren-rows tr').count(),1);
  await page.locator('#ren-search').clear();await page.locator('#ren-filter').selectOption('recorded');
  assert.match(await page.locator('#ren-rows').innerText(),/更新する/);
  await page.locator('#ren-filter').selectOption('all');assert.equal(await page.locator('#ren-rows tr').count(),4);
  assert.equal(await page.locator('#ren-rows a').first().getAttribute('href'),'/admin-contracts.html?employeeId='+id);
  assert.equal(await page.locator('#ren-table').evaluate(e=>e.scrollWidth<=e.clientWidth+2),true,'no horizontal clipping');
  fail=true;await page.locator('#ren-reload').click();
  await page.getByText('契約台帳を確認できませんでした。').waitFor();
  assert.equal(await page.locator('#ren-rows tr').count(),0,'do not retain misleading stale data');
  fail=false; await page.locator('#ren-reload').click();
  await page.locator('#ren-rows a').first().click();
  await page.locator('#d-name').getByText('架空 甲').waitFor();
  // Remove the authenticated HR cache by creating a fresh tab context for negative access.
  await ctx.close();
  const restricted=await br.newContext();
  await restricted.addInitScript(()=>localStorage.setItem('kp_session',JSON.stringify({access_token:'synthetic',email:'finance@example.test'})));
  const restrictedPage=await restricted.newPage();let deniedCalls=0;
  await restricted.route('**/api/**',route=>{
    const u=new URL(route.request().url());
    if(u.searchParams.get('view')==='renewals')deniedCalls++;
    return route.fulfill({contentType:'application/json',body:JSON.stringify(u.pathname==='/api/me'?{
      email:'finance@example.test',isAdmin:false,appRole:'member',
      gw:{tenantId:'tenant-test',roles:['finance'],employee:{id,status:'active'}},
      access:{officeHr:false,officeFinance:true,office:true}}:{})});
  });
  await restrictedPage.goto(BASE+'/office/');
  assert.equal(await restrictedPage.locator('#office-renewals-entry').isVisible(),false);
  await restrictedPage.goto(BASE+'/office/renewals.html');
  await restrictedPage.waitForFunction(()=>!location.pathname.endsWith('/renewals.html'));
  assert.equal(deniedCalls,0);
  await restricted.close();
  assert.equal(queries,3);
 }
 console.log('OK: Office entry, responsive table, filters, retry, and role gating');
}finally{await br.close();}

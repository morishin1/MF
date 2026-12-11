// Use the real shared header, with synthetic account and Marketing responses only.
import assert from 'node:assert/strict';
import {launch, BASE} from '../_browser.mjs';
import {channels, shift} from '../../js/marketing-channels-model.mjs';

const fixture = `
  window.calls = [];
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.report=text;}}});
  window.API = {
    isLoggedIn:()=>true, rememberedMe:()=>null, rememberMe(){}, perfMark(){}, swr:async()=>({}),
    me: async()=>({appRole:'owner',gw:{employee:{display_name:'確認用'}},access:{marketing:true}}),
    config:async()=>({}),
    api:async(path, options={})=>{
      window.calls.push([path,options.method||'GET']);
      if(path==='/api/marketing/channels' && options.method==='POST'){
        const {week,channel,metrics}=options.body;
        return {row:{week_start:week,channel,metrics,version:2}};
      }
      if(options.method && options.method!=='GET')throw Error('unexpected write');
      if(path.startsWith('/api/marketing/channels?week=')){
        if(window.channelError)throw Error('temporarily unavailable');
        const week_start=path.split('=')[1];
        return {rows:[{week_start,channel:'member',version:1,metrics:{received:8,plan:'会員向けの案内'}},
          {week_start,channel:'consult',version:1,metrics:{received:3,plan:'相談のフォロー'}}]};
      }
      if(path==='/api/marketing/pr-drafts')return {ready:true,items:[]};
      if(path==='/api/marketing?view=work')return {items:[],sources:[
        {key:'a',biz:'mugen',label:'無料カウンセリング・お問い合わせ',state:'ok',count:0},
        {key:'b',biz:'space',label:'問い合わせ・予約',state:'forbidden'}],readsReady:true,openCount:0};
      if(path==='/api/marketing/intake')return {items:[],sources:[{state:'ok'}]};
      return {sources:[],items:[],employees:[],videoSites:[]};
    }
  };
`;
const browser=await launch();
try {
  for(const width of [1280,390,320]){
    const context=await browser.newContext({viewport:{width,height:900},timezoneId:'Asia/Tokyo'});
    await context.route('**/js/api-client.js*',r=>r.fulfill({contentType:'application/javascript',body:fixture}));
    await context.route(/^https:\/\/fonts\./,r=>r.fulfill({contentType:'text/css',body:''}));
    const page=await context.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto(BASE+'/marketing/channels.html');
    const tab=page.getByRole('tab',{name:'会員・問い合わせ'});
    const rows=page.locator('#ch-rows tr');
    await rows.first().waitFor();
    assert.equal(new URL(page.url()).searchParams.get('step'),'channels');
    assert.equal(await tab.getAttribute('aria-selected'),'true');
    assert.equal(await page.locator('.topbar').count(),1);
    assert.ok((await page.locator('.topbar .kp-logo').boundingBox()).width<=24);
    assert.equal(await page.locator('.kp-bell-panel:visible').count(),0);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.ok(await page.locator('.ch-week').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    assert.equal(await rows.count(),channels.length);
    assert.match(await page.locator('#ch-live').innerText(),/権限なし/);
    assert.deepEqual(await page.locator('#ch-cards b').allTextContents(),['0件','0件','0件','0件']);
    for(const path of ['/api/marketing?view=work','/api/marketing/intake'])
      assert.equal(await page.evaluate(p=>window.calls.filter(([s])=>p===s).length,path),1);
    const filter=name=>page.locator('#ch-filters').getByRole('button',{name,exact:true}).click();
    await filter('会員');
    assert.equal(await rows.count(),1);
    assert.match(await rows.innerText(),/認証済み会員登録/);
    assert.doesNotMatch(await page.locator('#ch-tasks').innerText(),/相談のフォロー/);
    assert.equal(await page.locator('#ch-inquiries').isVisible(),false);
    await page.locator('#ch-copy').click();
    assert.match(await page.evaluate(()=>window.report),/会員向けの案内/);
    assert.doesNotMatch(await page.evaluate(()=>window.report),/相談のフォロー/);
    const week=await page.locator('#ch-week').inputValue();
    await page.locator('#ch-prev').click();
    await rows.first().waitFor();
    await page.locator('#mkt-tab-analytics').click();
    await page.goBack();
    await rows.first().waitFor();
    assert.equal(await page.locator('#ch-week').inputValue(),shift(week,-7));
    assert.equal(await rows.count(),1);
    await filter('問い合わせ');
    assert.equal(await rows.count(),channels.length-1);
    assert.doesNotMatch(await page.locator('#ch-rows').innerText(),/認証済み会員登録/);
    assert.equal(await page.locator('#ch-inquiries').isVisible(),true);
    assert.ok(await page.evaluate(()=>window.calls.every(([,method])=>method==='GET')));
    await filter('すべて');
    await page.getByRole('button',{name:/認証済み会員登録を編集/}).click();
    assert.ok(await page.locator('#ch-editor').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await page.locator('#ch-inputs [name=received]').fill('10');
    await page.getByRole('button',{name:'共有保存',exact:true}).click();
    await page.locator('#ch-editor').waitFor({state:'hidden'});
    assert.match(await page.locator('#ch-msg').innerText(),/保存しました/);
    await page.locator('#mkt-tab-list').click();
    await tab.click();
    await page.getByRole('button',{name:/認証済み会員登録を編集/}).click();
    await page.locator('#ch-inputs [name=received]').fill('11');
    page.once('dialog',dialog=>dialog.dismiss());
    await page.goBack();
    assert.equal(await page.locator('#ch-inputs [name=received]').inputValue(),'11');
    assert.equal(await tab.getAttribute('aria-selected'),'true');
    page.once('dialog',dialog=>dialog.accept());
    await page.goBack();
    await page.locator('#mkt-panel-list').waitFor();
    assert.equal(await page.locator('#ch-editor').isVisible(),false);
    await tab.click();
    await page.evaluate(()=>{window.channelError=true;});
    await page.locator('#ch-refresh').click();
    await page.locator('#ch-msg').filter({hasText:'週次実績を取得できません'}).waitFor();
    await filter('会員');
    assert.equal(await rows.count(),0);
    assert.ok(await page.locator('#ch-copy').isDisabled());
    assert.deepEqual(errors,[]);
    await context.close();
    console.log('Marketing channels OK',width);
  }
} finally {await browser.close();}

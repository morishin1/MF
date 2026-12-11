import assert from 'node:assert/strict';
import {launch,BASE,jstToday} from '../_browser.mjs';
const fixture=`
  window.records=[];window.posts=0;
  Object.defineProperty(navigator,'clipboard',{value:{writeText:async text=>{window.report=text;}}});
  window.API={
    isLoggedIn:()=>true,rememberedMe:()=>null,rememberMe(){},perfMark(){},swr:async()=>({}),
    me:async()=>({appRole:'owner',gw:{employee:{display_name:'確認用'}},access:{marketing:true}}),
    config:async()=>({}),
    api:async(path,options={})=>{
      if(path==='/api/marketing/channels'&&options.method==='POST'){
        window.posts++;
        if(window.conflict)throw Object.assign(Error(),{status:409});
        const {week,channel,metrics,version}=options.body;
        const row={week_start:week,channel,metrics,version:version+1};
        window.records=window.records.filter(r=>r.week_start!==week||r.channel!==channel).concat(row);
        return {row};
      }
      if(options.method&&options.method!=='GET')throw Error('unexpected write');
      if(path.startsWith('/api/marketing/channels?day=')){
        if(window.failed)throw Error();
        return {rows:structuredClone(window.records)};
      }
      if(path==='/api/marketing/growth')return {days:{'${jstToday(-1)}':{personal:2,business:1,dojo:5,space:2}}};
      if(path==='/api/marketing/growth?traffic=1')return {states:{d:'unconfigured',s:'unconfigured',e:'measured'},
        from:'2026-12-04',to:'2026-12-10',ready:true,
        rows:[{site:'e',source:'linkedin',campaign:'skills',content:'post_1',sessions:2,visits:1,signups:1}]};
      if(path==='/api/marketing/pr-drafts')return {ready:true,items:[]};
      return {sources:[],items:[],employees:[],videoSites:[]};
    }
  };`;
const browser=await launch();
try{
  for(const width of [1280,390,320]){
    const context=await browser.newContext({viewport:{width,height:960},timezoneId:'Asia/Tokyo'});
    await context.route('**/js/api-client.js*',r=>r.fulfill({contentType:'application/javascript',body:fixture}));
    await context.route(/^https:\/\/fonts\./,r=>r.fulfill({contentType:'text/css',body:''}));
    const page=await context.newPage(),errors=[];
    page.setDefaultTimeout(5000);
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message);});
    const el=id=>page.locator('#gr-'+id);
    const input=name=>page.locator('#gr-daily [name='+name+']');
    await page.goto(BASE+'/marketing/?step=growth');
    await el('kpis').locator('strong').first().waitFor();
    assert.equal(await page.locator('#mkt-tab-growth').getAttribute('aria-selected'),'true');
    assert.equal(await el('checks').locator('input').count(),7);
    assert.equal(await el('topics').locator('article').count(),3);
    assert.equal(await el('day').inputValue(),jstToday());
    assert.match(await el('yesterday').innerText(),/新規 10人・社/);
    assert.equal(await page.evaluate(()=>window.posts),0);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await el('guide').click();
    assert.match(await page.evaluate(()=>window.report),/150人・社/);
    await el('checks').locator('input').first().check();
    assert.match(await el('progress').innerText(),/1 \/ 7/);
    for(const [k,v] of Object.entries({dojo:4,paid:8,business:2,personal:3,space:1,attendees:20,d_column:1,s_column:0,e_column:0}))
      await input(k).fill(String(v));
    await input('memo').fill('確認用 <b>安全なテキスト</b>');
    await page.locator('#mkt-tab-list').click();
    await page.locator('#mkt-tab-growth').click();
    assert.equal(await input('space').inputValue(),'1');
    page.once('dialog',d=>d.dismiss());
    await el('prev').click();
    assert.equal(await el('day').inputValue(),jstToday());
    await el('quick').locator('button').click();
    await el('daily-msg').filter({hasText:'共有保存しました'}).waitFor();
    assert.equal(await el('kpis').locator('strong').first().innerText(),jstToday().endsWith('-01')?'10':'20');
    assert.equal(await el('kpis').locator('strong').nth(1).innerText(),'1');
    await el('copy').click();
    assert.match(await page.evaluate(()=>window.report),/新規 10人・社.*コラム 1本/);
    await el('weekly').locator('[name=plan]').fill('申込手順を追加');
    await el('weekly').locator('button[type=submit]').click();
    await el('copy-week').click();
    assert.match(await page.evaluate(()=>window.report),/申込手順を追加/);
    await el('prev').click();
    await el('trend').locator('button').first().waitFor();
    assert.equal(await input('dojo').inputValue(),'5');assert.equal(await input('dojo').isEditable(),false);
    await el('today').click();
    await el('trend').locator('button').first().waitFor();
    assert.equal(await input('dojo').inputValue(),'4');
    assert.match(await el('progress').innerText(),/1 \/ 7/);
    assert.equal(await el('weekly').locator('[name=plan]').inputValue(),'申込手順を追加');
    await el('measure').locator('summary').click();
    const linkField=name=>el('link').locator('[name='+name+']');
    await linkField('site').selectOption('e');await linkField('source').selectOption('linkedin');
    await linkField('campaign').fill('skills');await linkField('content').fill('post_1');
    await el('link').locator('button').click();
    assert.match(await el('url').inputValue(),/utm_source=linkedin.*utm_content=post_1/);
    await el('traffic').click();await el('sources').locator('table').waitFor();
    assert.match(await el('sources').innerText(),/LinkedIn.*skills.*post_1/);
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.evaluate(()=>{window.conflict=true;});
    await input('dojo').fill('22');await el('daily').locator('button[type=submit]').click();
    assert.match(await el('daily-msg').innerText(),/他のメンバー/);assert.equal(await input('dojo').inputValue(),'22');
    await page.evaluate(()=>{window.failed=true;});
    page.once('dialog',d=>d.accept());await el('refresh').click();
    await el('status').filter({hasText:'共有記録を取得できません'}).waitFor();
    assert(await input('dojo').isDisabled());assert.equal(await el('kpis').locator('strong').count(),0);
    assert.deepEqual(errors,[]);await context.close();
    console.log('Growth OK',width);
  }
}finally{await browser.close();}

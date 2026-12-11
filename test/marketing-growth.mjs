import assert from 'node:assert/strict';
import {mock} from 'node:test';
import {createMemDb} from './_memdb.mjs';
import {dayKeys,reviewKey,counts,validRecord,dayStats,fromReport,summarize,trackingLink,
  today,reportRanges,weekOf,weekday,combineTraffic,tasks} from '../js/marketing-growth-model.mjs';
import {shift} from '../js/marketing-channels-model.mjs';

assert.equal(today(Date.parse('2026-12-31T15:00:00Z')),'2027-01-01');
assert.deepEqual(reportRanges('2028-03-31').lastMonth,['2028-02-01','2028-02-29']);
assert.deepEqual(reportRanges('2027-01-01').lastWeek,['2026-12-21','2026-12-27']);
assert.equal(tasks.reduce((n,t)=>n+t[1],0),165);
const base={...Object.fromEntries(counts.map(k=>[k,null])),owner:'担当',memo:'',done:tasks.map(()=>false)};
const daily={...base,dojo:0,paid:29,space:2,attendees:50,personal:1,business:1,d_sns:1,e_sns:2,s_sns:0};
const review={owner:'担当',due:'2026-12-13',goal:'5件',findings:'',plan:'紹介'};
assert(validRecord(base,false));assert(validRecord(review,true));
for(const bad of [{dojo:-1},{space:1.1},{done:[false]},{memo:'文'.repeat(481)},{tenant_id:'x'},{e_sns:undefined}])
  assert(!validRecord({...base,...bad},false));
assert(!validRecord({...review,due:'2026-02-30'},true));
assert.equal(dayStats(daily).total,4);
assert.equal(dayStats(daily).sns,3);
assert.equal(dayStats(daily).column,null);
assert.equal(dayStats(base).total,null);
assert.equal(dayStats({...daily,personal:null}).total,null);
assert.equal(fromReport({e_ok:2,e_biz:3,s_ok:10,d_ok:0}),null);
const auto=fromReport({e_ok:7,e_biz:2,s_ok:0,d_ok:3});
assert.equal(auto.personal,5);
assert.equal(dayStats(daily,auto).total,10);
assert.deepEqual(summarize([dayStats(daily),dayStats(base),dayStats(daily,auto)]).total,{n:2,value:14});
const link=new URL(trackingLink('e','https://enger.jp/?utm_source=old&id=12#info','linkedin','demo','post_1'));
assert.equal(link.searchParams.get('utm_source'),'linkedin');assert.equal(link.hash,'#info');
assert.equal(link.searchParams.get('id'),'12');
for(const url of ['https://enger.jp.evil.test','https://x@enger.jp/','https://enger.jp/login','https://enger.jp/?token=bad','http://enger.jp/'])
  assert.throws(()=>trackingLink('e',url,'x','q','abc'));
assert.throws(()=>trackingLink('d','https://mugendojo.jp/','x','q','mail@test.jp'));
const tag={site:'e',source:'linkedin',campaign:'on',content:'post_a'};
const ranking=[{...tag,code:'7',visits:12,conversions:1},{...tag,code:'7',visits:1,conversions:1},
  {...tag,code:'m',visits:60,conversions:3}];
assert.deepEqual(combineTraffic(ranking,[{...tag,sessions:11}]),[{...tag,visits:13,signups:2,sessions:11}]);
assert.equal(combineTraffic([],[{...tag,sessions:10}])[0].signups,null);

const table='gw_marketing_channel_weeks';
let allowed=true,rls=true,tenantId='tenant',user='alice';
const db=createMemDb({schema:{[table]:{unique:[['tenant_id','week_start','channel']]}},rls:()=>rls});
const mod=(name,namedExports)=>mock.module(new URL('../lib/'+name+'.js',import.meta.url).href,{namedExports});
mod('auth',{requireUser:async(req,res)=>{if(!user){res.statusCode=401;res.end('{}');return null;}return {id:user};}});
mod('gw',{gwContext:async()=>({tenantId}),canAccessMarketing:()=>allowed});
mod('supabase',{admin:()=>db.admin(),userClient:()=>db.userClient(user)});
mod('gdrive',{hasCredentials:()=>true,getAccessToken:async()=>'mock'});
const {default:channels}=await import('../api/marketing/channels.js');
const {default:growth}=await import('../api/marketing/growth.js');
async function call(fn,query='',body){
  const res={setHeader(){},end(raw){this.data=JSON.parse(raw);}};
  await fn({url:'/api/marketing?'+query,body,method:body?'POST':'GET'},res);return res;
}
const day='2026-01-01',week=weekOf(day),channel=dayKeys[weekday(day)];
const payload={week,day,channel,metrics:daily,version:0};
const save=body=>call(channels,'',body).then(r=>r.statusCode);
user=null;assert.equal(await save(payload),401);user='alice';
allowed=false;assert.equal(await save(payload),403);assert.equal((await call(growth)).statusCode,403);
allowed=true;
for(const bad of [{day:'2026-02-30'},{week:'2026-01-05'},{channel:'growth_mon'},{channel:'member'},{metrics:{...daily,owner:0}},{version:-1}]){
  assert.equal(await save({...payload,...bad}),400);
}
assert.equal(await save(payload),200);
assert.equal(await save(payload),409);
assert.equal(await save({...payload,version:1}),200);
assert.equal(await save({...payload,version:1}),409);
assert.equal(await save({...payload,channel:reviewKey,metrics:review}),200);
assert.equal((await call(channels,'week='+week)).data.rows.length,0);
assert.equal((await call(channels,'day='+day)).data.rows.length,2);
tenantId='other';assert.equal((await call(channels,'day='+day)).data.rows.length,0);
assert.equal(await save({...payload,version:2}),409);tenantId='tenant';

const yesterday=shift(today(),-1);
db.rows.gw_marketing_acquisition=[{tenant_id:tenantId,report:{days:[{day:yesterday,e_ok:7,e_biz:2,s_ok:0,d_ok:3}],ranking}}];
db.rows.gw_web_projects=[{tenant_id:tenantId,domain:'enger.jp',enabled:true,ga4_property_id:'123'},
  {tenant_id:'other',domain:'8sp.jp',enabled:true,ga4_property_id:'999'}];
assert.deepEqual((await call(growth)).data.days[yesterday],auto);
let gaCalls=0,timeZone='Asia/Tokyo';
globalThis.fetch=async(target,opts)=>{
  assert.equal(target,'https://analyticsdata.googleapis.com/v1beta/properties/123:runReport');
  const query=JSON.parse(opts.body);
  assert.equal(query.dateRanges[0].endDate,yesterday);
  assert.equal(query.dimensionFilter.andGroup.expressions[0].filter.stringFilter.value,'enger.jp');
  gaCalls++;
  return Response.json({metadata:{timeZone},rows:[{dimensionValues:['enger.jp','linkedin','on','post_a'].map(value=>({value})),metricValues:[{value:'11'}]}]});
};
assert.equal(gaCalls,0);
const traffic=async()=>(await call(growth,'traffic=1')).data;
assert.deepEqual((await traffic()).rows,[{...tag,sessions:11,signups:2,visits:13}]);
assert.equal(gaCalls,1);
timeZone='UTC';assert.equal((await traffic()).rows[0].sessions,null);timeZone='Asia/Tokyo';
db.rows.gw_marketing_acquisition[0].report.days[0].day=shift(yesterday,-1);
assert.equal((await traffic()).rows[0].signups,null);
rls=false;assert.deepEqual((await traffic()).rows,[]);
assert.deepEqual((await call(growth)).data.days,{});
db.state.missing='gw_marketing_acquisition';assert.deepEqual((await call(growth)).data.days,{});
console.log('Marketing growth: daily/weekly records, metrics, attribution, access and conflicts OK');

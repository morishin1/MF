import {monday,shift} from './marketing-channels-model.mjs';
import {sites} from './marketing-lp-sites.js';

export const brands = [
  {key:'d',name:'無限道場',host:sites.mugen.origin,media:['x','instagram','youtube'],
    audience:'AI・ITを学びたい方',action:'無料会員登録・相談・講座申込',
    topics:['最新AIニュース','AI活用テクニック','講座・資格紹介','AI導入・実践事例','学習成果・講師紹介','ショート動画','週間まとめ'],
    members:[['dojo','無料会員（認証）'],['paid','有料受講者']]},
  {key:'e',name:'エンジャー',host:sites.enger.origin,media:['x','linkedin'],
    audience:'IT人材・採用担当者',action:'人材登録・企業登録・商談申込',
    topics:['最新案件情報','人材・スキル紹介','キャリア・単価','企業・営業事例','新機能・サービス紹介','IT業界ニュース','週間案件まとめ'],
    members:[['personal','個人会員'],['business','企業会員']]},
  {key:'s',name:'エイトスペース',host:sites.space.origin,media:['instagram','x','tiktok'],
    audience:'イベント参加者・主催者',action:'会員登録・イベント参加・開催相談',
    topics:['イベント情報','地域・お店紹介','イベント企画','過去の開催事例','参加者の声','イベント動画','翌週のイベント'],
    members:[['space','新規会員'],['attendees','イベント参加者'],['consults','開催相談']]}
];
export const mediaNames={x:'X',instagram:'Instagram',youtube:'YouTube Shorts',linkedin:'LinkedIn',tiktok:'TikTok'};
export const tasks=[
  ['昨日の登録数と投稿の反応を確認',15],
  ['今日の読者・テーマ・誘導先を決める',10],
  ['AIで下書きし、事例を加えて事実確認',40],
  ['コラムを公開し、登録リンクを確認',20],
  ['記事を短くまとめ、媒体別にSNSへ投稿',30],
  ['要点をショート動画にして公開',35],
  ['コメント・問い合わせに返信し、実績を記録',15]
];
export const goals={total:['新規会員',150,'人・社'],column:['コラム',20,'本'],sns:['SNS投稿',90,'件'],video:['ショート動画',20,'本']};
export const formats=['column','sns','video'];
export const counts=brands.flatMap(b=>[...formats.map(k=>b.key+'_'+k),...b.members.map(([k])=>k)]);
export const notes={owner:60,memo:480};
export const reviewNotes={owner:60,due:10,goal:120,findings:480,plan:480};
export const dayKeys=['mon','tue','wed','thu','fri','sat','sun'].map(k=>'growth_'+k);
export const reviewKey='growth_review';
export const today=(ms=Date.now())=>new Date(ms+32400000).toISOString().slice(0,10);
export const isDay=d=>typeof d==='string' && /^20\d\d-\d\d-\d\d$/.test(d) && Number.isFinite(Date.parse(d)) && shift(d,0)===d;
export const weekOf=d=>monday(Date.parse(d));
export const weekday=d=>(new Date(d).getUTCDay()+6)%7;
export const monthStart=d=>d.slice(0,8)+'01';
export const previousStart=d=>monthStart(shift(monthStart(d),-1));
export const dates=(from,to)=>Array.from({length:1+(Date.parse(to)-Date.parse(from))/86400000},(_,i)=>shift(from,i));
const integer=v=>Number.isSafeInteger(v)&&v>=0;
export function validRecord(m,weekly){
  if(!m||typeof m!=='object'||Array.isArray(m))return false;
  const limits=weekly?reviewNotes:notes;
  if(!Object.entries(limits).every(([key,max])=>typeof m[key]==='string'&&m[key].length<=max))return false;
  if(weekly)return Object.keys(m).length===Object.keys(limits).length && (!m.due||isDay(m.due));
  return Object.keys(m).length===counts.length+Object.keys(limits).length+1 &&
    Array.isArray(m.done)&&m.done.length===tasks.length&&m.done.every(v=>typeof v==='boolean')&&
    counts.every(k=>m[k]===null||(integer(m[k])&&m[k]<=10000000));
}

// Only verified daily figures override manual entries. Paid courses and event participation
// are subsequent outcomes, never additional signups.
export function fromReport(r){
  if(!r||![r.d_ok,r.s_ok,r.e_ok,r.e_biz].every(integer)||r.e_biz>r.e_ok)return null;
  return {dojo:r.d_ok,space:r.s_ok,personal:r.e_ok-r.e_biz,business:r.e_biz};
}
const completeSum=values=>values.every(integer)?values.reduce((n,v)=>n+v,0):null;
export function dayStats(manual,automatic){
  const m={...manual,...automatic};
  const d=m.dojo??null,e=completeSum([m.personal,m.business]),s=m.space??null;
  const result={d,e,s,total:completeSum([d,e,s]),auto:!!automatic};
  for(const k of formats)result[k]=completeSum(brands.map(b=>m[b.key+'_'+k]));
  return result;
}
export function summarize(rows){
  const summary={days:rows.length};
  for(const key of [...Object.keys(goals),'d','e','s']){
    const values=rows.map(row=>row[key]).filter(integer);
    summary[key]={n:values.length,value:values.length?completeSum(values):null};
  }
  return summary;
}
export function reportRanges(day){
  const start=weekOf(day),end=shift(monthStart(day),-1);
  const prev=shift(previousStart(day),Number(day.slice(-2))-1);
  return {month:[monthStart(day),day],lastMonth:[previousStart(day),prev<end?prev:end],
    lastWeek:[shift(start,-7),shift(start,-1)],weekBefore:[shift(start,-14),shift(start,-8)]};
}
export const validTag=v=>typeof v==='string' && /^[a-z0-9_-]{1,64}$/.test(v);
export function trackingLink(site,destination,source,campaign,content){
  const brand=brands.find(b=>b.key===site);
  let url;
  try{url=new URL(destination);}catch{}
  if(!url||!brand||url.origin!==brand.host||url.username||url.password||url.href.length>2048||
    /\/(?:api|auth|admin|member|reset-password|login|dashboard|settings)(?:[./]|$)/i.test(url.pathname)||
    [...url.searchParams.keys()].some(k=>!/^(utm_\w+|jobNo|slug|id|category|page)$/i.test(k))||/[=?]/.test(url.hash))
    throw Error('選択したサービスの公開ページを指定してください。ログイン用や個人用のURLは使えません。');
  if(!brand.media.includes(source)||![campaign,content].every(validTag))
    throw Error('媒体を選び、施策IDと投稿IDを半角英小文字・数字・ハイフン・下線で64文字以内にしてください。');
  const medium=['youtube','tiktok'].includes(source)?'video':'social';
  for(const key of [...url.searchParams.keys()])if(/^utm_/i.test(key))url.searchParams.delete(key);
  for(const [k,v] of Object.entries({source,medium,campaign,content}))url.searchParams.set('utm_'+k,v);
  return url.href;
}
export function combineTraffic(ranking,ga){
  const results=new Map();
  function add(r,isGa){
    if(!brands.some(b=>b.key===r.site&&b.media.includes(r.source))||!validTag(r.campaign)||!validTag(r.content))return;
    const key=[r.site,r.source,r.campaign,r.content].join('/');
    const item=results.get(key)??{site:r.site,source:r.source,campaign:r.campaign,content:r.content,sessions:null,visits:null,signups:null};
    if(isGa&&integer(r.sessions))item.sessions=(item.sessions??0)+r.sessions;
    else if(!isGa&&r.code==='7'&&integer(r.visits)&&integer(r.conversions)&&r.conversions<=r.visits){
      item.visits=(item.visits??0)+r.visits;
      item.signups=(item.signups??0)+r.conversions;
    }else return;
    results.set(key,item);
  }
  ranking.forEach(r=>add(r,false));
  ga.forEach(r=>add(r,true));
  return [...results.values()].sort((a,b)=>b.signups-a.signups||b.sessions-a.sessions||b.visits-a.visits);
}

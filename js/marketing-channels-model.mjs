// Shared by the weekly editor and its authenticated API.
export const channels = [
  ['career','ENGER Career','正式応募','面接実施','https://career.enger.jp/jobs.html'],
  ['consult','ENGER Career','キャリア相談','面談実施','https://career.enger.jp/contact.html'],
  ['ses','ENGER SES','案件相談','面談実施','https://ses.enger.jp/'],
  ['business','ENGER 法人','人材相談','商談実施','https://enger.jp/business/'],
  ['platform','ENGER 導入','デモ・導入相談','商談実施','https://enger.jp/#contact'],
  ['member','無限道場','認証済み会員登録','体験開始','https://mugendojo.jp/register'],
  ['counsel','無限道場','相談予約','相談実施','https://mugendojo.jp/counseling'],
  ['course','無限道場','講座申込','有料受講','https://mugendojo.jp/'],
  ['company','無限道場 法人','採用・研修相談','商談実施','https://mugendojo.jp/lp/company#contact'],
  ['space','エイトスペース','利用相談','予約確定','https://8sp.jp/'],
  ['ec','8EC','商品相談','受注','https://8ec.jp/'],
  ['town','AIまち','自治体相談','商談実施','https://ai-machi.jp/'],
  ['site','エイト総合','その他の相談','商談実施','https://8grp.co.jp/contact/']
];
export const counts = ['visits','starts','success','received','valid','outcome','unanswered','missed'];
export const notes = ['source','owner','due','plan','result'];
export function validMetrics(m){
  if(!m || typeof m!=='object' || Array.isArray(m) ||
    Object.keys(m).some(k=>![...counts,...notes].includes(k))) return false;
  if(!counts.every(k=>m[k]===null || (Number.isInteger(m[k]) && m[k]>=0 && m[k]<=1e9))) return false;
  if(!notes.every(k=>typeof m[k]==='string' && m[k].length<=({owner:60,source:160,due:10}[k]||480))) return false;
  if(m.due && !isDate(m.due)) return false;
  return [['visits','starts','success'],['received','valid','outcome'],['received','unanswered'],['received','missed']].every(keys=>{
    const a=keys.map(k=>m[k]).filter(n=>n!==null);
    return a.every((n,i)=>!i || n<=a[i-1]);
  });
}
export const shift=(s,n)=>new Date(Date.parse(s+'T00:00:00Z')+86400000*n).toISOString().slice(0,10);
const isDate=s=>typeof s==='string' && /^20\d\d-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && shift(s,0)===s;
export const validWeek=s=>isDate(s) && new Date(s).getUTCDay()===1;
export function monday(ms=Date.now()){
  const d=new Date(ms+9*3600000);
  return shift(d.toISOString().slice(0,10),-((d.getUTCDay()+6)%7));
}
export const rate=(a,b)=>Number.isInteger(a)&&b>0?(100*a/b).toFixed(1)+'%':'—';
export const delta=(a,b)=>Number.isInteger(a)&&Number.isInteger(b)?(a>b?'+':'')+(a-b):'—';
export function liveRows(work,week) {
  return work.sources.map(s=>{
    if(s.state!=='ok') return [s.label,s.state==='forbidden'?'権限なし':s.state==='on_hold'?'保留中':'未取得','—','—','—'];
    const items=work.items.filter(x=>x.source===s.key);
    const n=d=>items.filter(x=>{const t=Date.parse(x.receivedAt)+32400000;
      return t>=Date.parse(d)&&t<Date.parse(shift(d,7))}).length;
    return [s.label,s.capped?'一部のみ':'取得済み',items.filter(x=>x.status.open).length,n(week),n(shift(week,-7))];
  });
}

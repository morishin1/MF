import {createSign} from 'node:crypto';
import {check} from './ai-staff.js';

export const japanDay=(time=Date.now())=>new Date(time+32400000).toISOString().slice(0,10);
function amount(x){
  if(x==null||['','未入力','要確認','未設定'].includes(x))return null;
  const value=Number(String(x).replace(/[,円]/g,''));
  check(Number.isSafeInteger(value)&&value>=0,'KPIの金額にエラーがあります。');
  return value;
}
export function parseKpi(daily,progress,today=japanDay()){
  const month=today.slice(0,7);
  check(daily[0]?.[1]===month && progress[0]?.[1]===month,'KPIの対象月を当月に合わせてください。');
  check(!today.endsWith('-01'),'月初のため当月の集計対象日がありません。');
  const columns=[3,4,5,6,7,10];
  const names=['紹介・SES','SaaS','スペース','無限道場','EC売上（円）','受託売上（円）'];
  check(columns.every((n,i)=>daily[5]?.[n]===names[i])&&daily[5]?.[11]==='EC確定売上','日次表の項目を確認してください。');
  const totals=columns.map(()=>null);
  const dates=new Set();
  for(const row of daily.slice(6)){
    if(!row[0])continue;
    const m=String(row[0]).match(/^(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})$/);
    check(m,'日付の形式を確認してください。');
    if((m[1]&&m[1]!==month.slice(0,4))||Number(m[2])!==Number(month.slice(5))||Number(m[3])>=Number(today.slice(8)))continue;
    check(!dates.has(+m[3]),'日付が重複しています。');
    dates.add(+m[3]);
    columns.forEach((n,i)=>{
      const x=n===7?amount(row[11])??amount(row[n]):amount(row[n]);
      if(x!==null)totals[i]=(totals[i]??0)+x;
    });
  }
  check(dates.size===Number(today.slice(8))-1,'前日までの日付行が不足しています。');
  const targets=[12,18,28,21,53,67].map((n,i)=>{
    const row=progress[n-1];
    check(row?.[0]===names[i].split('売上')[0] && String(row[1]).includes('売上'),'進捗表の売上行を確認してください。');
    return amount(row[4]);
  });
  const combine=a=>[a[0]===null&&a[1]===null?null:(a[0]??0)+(a[1]??0),...a.slice(2)];
  const actual=combine(totals);
  return {rows:combine(targets).map((target,i)=>({target,actual:actual[i]})),
    source:'毎日入力・進捗 '+month+'-'+String(+today.slice(8)-1).padStart(2,'0')+'まで（未入力項目は除外）'};
}
export async function readKpi(){
  const sheet=process.env.AI_STAFF_KPI_SHEET;
  check(sheet && process.env.GOOGLE_SERVICE_ACCOUNT_JSON,'Google連携が未設定です。',503);
  const account=JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_JSON);
  const encode=o=>Buffer.from(JSON.stringify(o)).toString('base64url');
  const iat=Math.floor(Date.now()/1000),aud='https://oauth2.googleapis.com/token';
  const head=encode({alg:'RS256',typ:'JWT'})+'.'+encode({iss:account.client_email,aud,iat,exp:iat+600,scope:'https://www.googleapis.com/auth/spreadsheets.readonly'});
  const assertion=head+'.'+createSign('RSA-SHA256').update(head).sign(account.private_key,'base64url');
  const auth=await fetch(aud,{method:'POST',signal:AbortSignal.timeout(8000),body:new URLSearchParams({assertion,grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer'})});
  const {access_token}=await auth.json();
  check(auth.ok&&access_token,'Google認証を確認してください。',503);
  const url=new URL('https://sheets.googleapis.com/v4/spreadsheets/'+encodeURIComponent(sheet)+'/values:batchGet');
  for(const r of ['毎日入力!A1:L37','進捗!A1:E67'])url.searchParams.append('ranges',r);
  const result=await fetch(url,{headers:{Authorization:'Bearer '+access_token},signal:AbortSignal.timeout(10000)});
  check(result.ok,'KPI表の閲覧権限とSheets APIを確認してください。',503);
  const [daily,progress]=(await result.json()).valueRanges;
  return parseKpi(daily.values,progress.values);
}

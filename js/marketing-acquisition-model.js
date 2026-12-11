export const services={e:"エンジャー",d:"無限道場",s:"エイトスペース"};
export const fields={
 e_ok:"エンジャー 認証完了",e_reg:"エンジャー 登録",e_biz:"うち企業向け認証",e_pending:"エンジャー 未認証",
 d_ok:"無限道場 認証完了",d_reg:"無限道場 登録",d_pending:"無限道場 未認証",
 s_ok:"エイトスペース 登録",s_inv:"うち招待者あり",s_web:"うち予約フォーム記録あり",
 e_view:"エンジャー コラム閲覧",e_cta:"応募・相談クリック",e_x:"Xリンクアクセス",
 d_start:"無限道場 診断開始",d_finish:"診断完了",d_utm:"流入元付き診断開始",s_posts:"スペース SNS投稿",
 applications:"案件応募",interviews:"面談日確定",contracts:"稼働中・予定の契約登録",
 courses:"有料受講決済",course_yen:"受講決済額（円）",bookings:"確定・利用済み予約",paid:"入金済み請求",space_yen:"スペース入金額（円）",
 e_exit:"エンジャー 退会完了",d_exit:"無限道場 退会完了",other_reg:"登録元未特定（スペースを除く）"
};
const changeDay=(day,n)=>new Date(Date.parse(day)+n*86400000).toISOString().slice(0,10);
const ids=Object.keys(services);
export const span=a=>a[0].day.slice(5).replace("-","/")+"〜"+a.at(-1).day.slice(5).replace("-","/");
export function weekly(days) {
  return Array.from({length:12},(_,i)=>{
    const a=days.slice(7*i,7*i+7);
    return {day:a[6].day,values:ids.map(id=>a.reduce((n,r)=>n+r[id+"_ok"],0))};
  });
}
export function compare({days,stock,traffic},period){
  if(!["7","30","m"].includes(period)||days?.length!==84||!stock?.length||!Array.isArray(traffic)) throw Error("incomplete");
  for(const [i,r] of days.entries()){
    if(changeDay(days[0].day,i)!==r.day||!Object.keys(fields).every(k=>Number.isFinite(r[k]))) throw Error("incomplete");
  }
  const latest=stock.at(-1);
  if(latest.day!==changeDay(days.at(-1).day,1)||!ids.every(k=>Number.isInteger(latest[k])))throw Error("stock");
  const n=period==="m"?Number(days.at(-1).day.slice(-2)):Number(period);
  const a=days.slice(-n);
  const b=period==="m"?days.filter(r=>r.day.slice(0,7)===days.at(-n-1).day.slice(0,7)).slice(0,n):days.slice(-n*2,-n);
  function totals(range){
    const result=Object.fromEntries(Object.keys(fields).map(k=>[k,range.reduce((sum,r)=>sum+r[k],0)]));
    for(const site of ids){
      const rows=traffic.filter(t=>t.site===site&&t.day>=range[0].day&&t.day<=range.at(-1).day);
      for(const [label,key] of [["visits","visits"],["cv","conversions"],["articles","article_visits"]]){
        result[site+"_"+label]=rows.length?rows.reduce((sum,r)=>sum+r[key],0):null;
      }
    }
    return result;
  }
  const close=day=>stock.find(s=>s.day===day&&Math.abs(Date.parse(s.measured)-Date.parse(day+"T23:59:59+09:00"))<120000);
  const start=close(changeDay(a[0].day,-1)),end=close(a.at(-1).day);
  const net=Object.fromEntries(ids.map(k=>[k,start&&end?end[k]-start[k]:null]));
  return {a,b,latest,current:totals(a),previous:totals(b),net};
}
export function buildLink(destination,source,campaign,post) {
  const url=new URL(destination);
  if(!["https://enger.jp","https://8sp.jp","https://mugendojo.jp"].includes(url.origin)||url.username||url.password||
    /\/(?:api|auth|admin|member|reset-password|login|dashboard|settings)(?:[./]|$)/i.test(url.pathname)||
    [...url.searchParams.keys()].some(k=>!/^(utm_\w+|jobNo|slug|id|category|page)$/i.test(k))||/[=?]/.test(url.hash))
    throw Error("3サービスの公開ページのURLを指定してください。");
  if(![campaign,post].every(s=>/^[a-z0-9_-]{1,64}$/.test(s)))throw Error("施策IDと投稿IDは半角英小文字・数字・ハイフン・下線で64文字以内です。");
  const media={x:"social",instagram:"social",facebook:"social",line:"social",youtube:"video",prtimes:"pr",blastmail:"email",website:"owned",qr:"qr"};
  if(!Object.hasOwn(media,source))throw Error("媒体を選択してください。");
  for(const [k,v] of Object.entries({source,medium:media[source],campaign,content:post}))url.searchParams.set("utm_"+k,v);
  return url.href;
}

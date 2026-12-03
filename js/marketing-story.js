// Shared pure model: story inputs -> factual Word draft and LP fields.
(function(root){
"use strict";
const groups=[
 ["リード文",[["person","主人公・登場人物"],["theme","伝えたいテーマ"]]],
 ["起｜背景・社会課題",[["product","商品・サービス・活動"],["reason","きっかけ・背景"],["market","社会状況・市場環境"]]],
 ["承｜取り組みの始まり",[["start","どのように始まったか"],["early","当初の思い出・エピソード"]]],
 ["転｜工夫・思い",[["challenge","苦労・うまくいかなかったこと"],["episode","印象的なエピソード"],["message","伝えたい思い"]]],
 ["結｜成果・今後",[["result","結果・実績"],["current","現在の状況"],["future","得た経験・今後の展開"]]]
];
const keys=groups.flatMap(g=>g[1].map(q=>q[0]));
const labels=Object.fromEntries(groups.flatMap(g=>g[1]));
const blank=()=>Object.fromEntries(keys.map(k=>[k,""]));
const validText=(v,n)=>typeof v==="string"&&v.length<=n;
const join=(...v)=>v.filter(x=>typeof x==="string"&&x.trim()).map(x=>x.trim()).join("\n\n");
function answers(raw){
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||Object.keys(raw).some(k=>!keys.includes(k)))return null;
 const clean=blank();
 for(const k of keys){if(raw[k]!==undefined){if(!validText(raw[k],600))return null;clean[k]=raw[k];}}
 return clean;
}
function sanitizeStory(raw){
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||!validText(raw.word??"",10000)||typeof (raw.stale??false)!=="boolean")return null;
 const a=answers(raw.answers);if(!a)return null;
 return {answers:a,word:raw.word||"",stale:raw.stale===true,mode:raw.mode==="ai"?"ai":"template"};
}
function sanitizeGenerated(raw){
 if(!raw||typeof raw!=="object"||Array.isArray(raw))return null;
 for(const [k,n] of Object.entries({word:10000,summary:600,background:6000,future:5000}))if(!validText(raw[k],n))return null;
 if(!raw.word.trim()||!raw.summary.trim()||!Array.isArray(raw.features)||raw.features.length>3||raw.features.some(f=>!f||!validText(f.title,120)||!validText(f.body,3000)))return null;
 return {word:raw.word,summary:raw.summary,background:raw.background,future:raw.future,features:raw.features.map(f=>({title:f.title,body:f.body}))};
}
function template(raw){
 const a=answers(raw);if(!a||!Object.values(a).some(x=>x.trim()))return null;
 const lead=join(a.theme,a.person,a.product);
 const word=groups.map(([heading,qs],i)=>{
   const body=join(...qs.map(([key])=>a[key]));
   return body?(i?"■ "+heading+"\n":"")+body:"";
 }).filter(Boolean).join("\n\n");
 const features=[["商品・サービス",a.product],["取り組み",join(a.start,a.early,a.episode)],["結果・実績",join(a.result,a.current)]].filter(([,body])=>body).map(([title,body])=>({title,body}));
 const summary=(lead||join(...keys.map(k=>a[k]))).slice(0,600);
 return sanitizeGenerated({word,summary,background:join(a.reason,a.market,a.challenge,a.message),future:join(a.current,a.future),features});
}
function wordText(d){
 const word=d?.story?.word;
 if(!word)return "";
 const details=[
  ["日程",[d.event_on||d.event_date,d.event_end_on].filter(Boolean).join("～")],["時間",[d.event_start,d.event_end].filter(Boolean).join("～")],
  ["会場",[d.venue_name,d.venue_address].filter(Boolean).join(" ")],["対象",d.target],
  ["料金",d.fee_type==="free"?"無料":d.fee_type==="paid"&&d.fee_amount?d.fee_amount+"円"+(d.fee_tax==="excl"?"（税別）":"（税込）"):""],
  ["詳細URL",d.url],["提携先",d.partner]
 ].filter(([,v])=>v).map(([k,v])=>k+"："+v).join("\n");
 const company=[["会社・団体名",d.company],["代表者",d.representative],["所在地",d.location],["設立",d.founded],["事業内容",d.business],["会社URL",d.company_url]].filter(([,v])=>v).map(([k,v])=>k+"："+v).join("\n");
 const contact=[["部署",d.contact_dept],["担当",d.contact_name],["電話",d.contact_tel],["メール",d.contact_email],["受付時間",d.contact_hours]].filter(([,v])=>v).map(([k,v])=>k+"："+v).join("\n");
 return join(d.title,d.subtitle,word,details&&"■ 開催・提供情報\n"+details,company&&"■ 会社概要\n"+company,contact&&"■ お問い合わせ先\n"+contact);
}
root.MarketingStory=Object.freeze({groups,keys,labels,blank,answers,sanitizeStory,sanitizeGenerated,template,wordText});
})(typeof window==="undefined"?globalThis:window);

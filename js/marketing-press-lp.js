// Read-only PR source; local template preview and export. No publishing or data writes.
(function(root){
"use strict";
const themes={
 event:{label:"EVENT / NEWS",accent:"#ba4d32",dark:"#263b33",light:"#f6f3e9",features:"3つのポイント",details:"開催・企画概要"},
 service:{label:"SERVICE / NEWS",accent:"#176c73",dark:"#183444",light:"#f0f7f6",features:"サービスの特徴",details:"サービス詳細"},
 career:{label:"CAREER / LEARNING",accent:"#6353a3",dark:"#302d48",light:"#f5f3fc",features:"学び・参加のポイント",details:"募集・講座概要"}
};
const str=x=>typeof x==="string"?x.trim():"";
const esc=x=>str(x).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
function safeUrl(value){
 try{const u=new URL(str(value));return u.protocol==="https:"&&!u.username&&!u.password&&u.href.length<=2048?u.href:"";}catch{return "";}
}
function fromDraft(d){
 d=d||{};
 const kind=["event","campaign","partnership"].includes(d.kind)?"event":"service";
 const date=[d.event_on||d.event_date,d.event_end_on].filter(Boolean).join(" ～ ");
 const time=[d.event_start,d.event_end].filter(Boolean).join(" ～ ");
 const place=[d.venue_name,d.venue_address].filter(Boolean).join(" ");
 const info=[date&&"日程："+date,time&&"時間："+time,place&&"会場："+place,d.target&&"対象："+d.target,d.fee_type==="free"?"参加費：無料":d.fee_type==="paid"&&d.fee_amount?"料金："+d.fee_amount+"円"+(d.fee_tax==="excl"?"（税別）":"（税込）"):"",d.background,d.future,...(Array.isArray(d.sections)?d.sections.map(s=>[s.title,s.body].filter(Boolean).join("\n")):[])].filter(Boolean).join("\n\n");
 return {theme:kind,title:str(d.title),summary:[d.subtitle,d.summary].filter(Boolean).join("\n").slice(0,1200),features:Array.from({length:3},(_,i)=>({title:str(d.features?.[i]?.title),body:str(d.features?.[i]?.body)})),body:info.slice(0,12000),cta:d.kind==="event"?"イベント詳細・お申し込み":"詳細・お問い合わせ",url:safeUrl(d.url),company:str(d.company),photo:""};
}
function renderLP(d,preview=false){
 const t=Object.hasOwn(themes,d.theme)?themes[d.theme]:themes.service;
 const title=esc(d.title)||"プレスリリースのタイトル";
 const summary=esc(d.summary);
 const company=esc(d.company);
 const url=safeUrl(d.url);
 const photo=/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(d.photo||"")?d.photo:"";
 const cards=(Array.isArray(d.features)?d.features:[]).slice(0,3).filter(f=>str(f.title)||str(f.body)).map((f,i)=>'<article><span class="number">0'+(i+1)+'</span><h3>'+esc(f.title)+'</h3><p>'+esc(f.body)+'</p></article>').join("");
 const cta=url&&str(d.cta)?preview?'<span class="cta">'+esc(d.cta)+'</span>':'<a class="cta" href="'+esc(url)+'" rel="noopener noreferrer">'+esc(d.cta)+'</a>':"";
 return '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="default-src &#39;none&#39;; style-src &#39;unsafe-inline&#39;; img-src data:; base-uri &#39;none&#39;; form-action &#39;none&#39;"><meta name="description" content="'+esc(str(d.summary).slice(0,160))+'"><title>'+title+'</title><style>'+
 ':root{--accent:'+t.accent+';--dark:'+t.dark+';--light:'+t.light+'}*{box-sizing:border-box}body{margin:0;color:var(--dark);background:#fff;font-family:"Hiragino Sans","Yu Gothic",Meiryo,sans-serif;line-height:1.9;overflow-wrap:anywhere}header{padding:20px 6%;border-bottom:1px solid #e5e7e3;font-weight:800;font-size:14px;letter-spacing:.09em}.hero{padding:clamp(40px,7vw,96px) 6%;background:var(--light);display:grid;grid-template-columns:'+ (photo?'1fr 1fr':'1fr') +';gap:36px;align-items:center}.hero img{width:100%;max-height:560px;object-fit:cover;border-radius:20px}.eyebrow{color:var(--accent);font-size:12px;font-weight:800;letter-spacing:.17em}h1{font-size:clamp(30px,5vw,64px);line-height:1.3;margin:12px 0 24px;letter-spacing:-.035em}p{white-space:pre-wrap;margin:0 0 20px}.hero p{font-size:clamp(15px,2vw,20px)}.cta{display:inline-block;background:var(--accent);color:white!important;text-decoration:none;border-radius:8px;padding:15px 30px;font-weight:800;line-height:1.5;text-align:center}.section{padding:clamp(40px,6vw,82px) 6%;max-width:1200px;margin:auto}h2{font-size:clamp(23px,3.5vw,38px);margin:0 0 24px;line-height:1.35}.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(190px,100%),1fr));gap:14px}.cards article{background:var(--light);border-radius:16px;padding:24px;min-width:0}.number{font-weight:900;color:var(--accent);font-size:26px}h3{font-size:19px;line-height:1.5;margin:8px 0}.details{padding:28px;background:var(--light);border-radius:14px;white-space:pre-wrap}.contact{text-align:center;background:var(--dark);color:#fff;padding:48px 6%}footer{text-align:center;padding:20px;font-size:12px}@media(max-width:640px){.hero{grid-template-columns:1fr;gap:18px}.hero img{max-height:330px}.cta{width:100%}.cards{grid-template-columns:1fr}}'+
 '</style></head><body><header>'+ (company||"PRESS RELEASE") +'</header><main><section class="hero"><div><span class="eyebrow">'+t.label+'</span><h1>'+title+'</h1><p>'+summary+'</p>'+cta+'</div>'+(photo?'<img alt="メインビジュアル" src="'+photo+'">':"")+'</section>'+
 (cards?'<section class="section"><h2>'+t.features+'</h2><div class="cards">'+cards+'</div></section>':"")+
 (str(d.body)?'<section class="section"><h2>'+t.details+'</h2><div class="details">'+esc(d.body)+'</div></section>':"")+
 (cta?'<section class="contact"><h2>'+esc(d.cta)+'</h2>'+cta+'</section>':"")+'</main><footer>'+company+'</footer></body></html>';
}
root.MarketingPressLP={safeUrl,fromDraft,renderLP};
if(typeof document==="undefined")return;
const $=id=>document.getElementById("lp-"+id);
if(!$("workspace"))return;
let items=[],selected=null,photo="",revision=0,dirty=false;
const ids=["theme","title","summary","body","cta","url","company"];
const featureFields=[];
for(let i=0;i<3;i++){
 const lab=document.createElement("label");lab.textContent="特徴 "+(i+1)+"：見出し";lab.htmlFor="lp-feature-title-"+i;
 const title=document.createElement("input");title.id=lab.htmlFor;title.maxLength=120;
 const bodyLab=document.createElement("label");bodyLab.textContent="説明";bodyLab.htmlFor="lp-feature-body-"+i;
 const body=document.createElement("textarea");body.id=bodyLab.htmlFor;body.rows=3;body.maxLength=3000;
 $("features").append(lab,title,bodyLab,body);featureFields.push({title,body});
}
function read(){return Object.fromEntries([...ids.map(id=>[id,$(id).value]),["features",featureFields.map(f=>({title:f.title.value,body:f.body.value}))],["photo",photo]]);}
function render(){if(!selected){$("frame").srcdoc="";$("download").disabled=true;return;}const d=read();$("frame").srcdoc=renderLP(d,true);$("download").disabled=!$("approved").checked||!str(d.title)||!str(d.summary)||!str(d.cta)||!safeUrl(d.url);}
function edited(){dirty=true;$("approved").checked=false;$("error").textContent="";render();}
function choose(item){
 revision++;selected=item;photo="";dirty=false;$("photo").value="";$("approved").checked=false;$("error").textContent="";
 $("fields").disabled=!item;$("approved").disabled=!item;
 if(!item){$("source-note").textContent="原稿を選択してください。";render();return;}
 const d=fromDraft(item.payload.draft);
 for(const id of ids)$(id).value=d[id];
 featureFields.forEach((f,i)=>{f.title.value=d.features[i].title;f.body.value=d.features[i].body;});
 $("source-note").textContent=(item.status==="registered"?"社内本登録済み":"下書き")+"／原稿とLPの公開は別です。公開用として内容を確認してください。";
 render();
}
$("source").addEventListener("change",()=>{
 const item=items.find(i=>i.id===$("source").value)||null;
 if(dirty&&!window.confirm("編集中のLPは保存されません。原稿を切り替えますか？")){$("source").value=selected?.id||"";return;}choose(item);
});
for(const id of ids)$(id).addEventListener("input",edited);
for(const f of featureFields)for(const el of Object.values(f))el.addEventListener("input",edited);
$("approved").addEventListener("change",render);
$("photo").addEventListener("change",async()=>{
 const seq=++revision,file=$("photo").files?.[0];if(!file)return;
 if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>6*1024*1024){$("error").textContent="JPEG・PNG・WebP（6MB以下）を選択してください。";$("photo").value="";return;}
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();image.src=url;await image.decode();
  if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>40000000)throw Error("image");
  const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
  const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  const ctx=canvas.getContext("2d");ctx.fillStyle="#ffffff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
  const data=canvas.toDataURL("image/jpeg",.86);if(seq!==revision)return;photo=data;edited();
 }catch{if(seq===revision){$("error").textContent="写真を読み込めませんでした。別の画像を選択してください。";$("photo").value="";}}
 finally{URL.revokeObjectURL(url);}
});
$("remove-photo").onclick=()=>{revision++;photo="";$("photo").value="";edited();};
for(const mode of ["desktop","mobile"])$(mode).onclick=()=>{$("preview").classList.toggle("mobile",mode==="mobile");$("desktop").setAttribute("aria-pressed",String(mode==="desktop"));$("mobile").setAttribute("aria-pressed",String(mode==="mobile"));};
$("download").onclick=()=>{
 const d=read();if(!selected||!$("approved").checked||!str(d.title)||!str(d.summary)||!str(d.cta)||!safeUrl(d.url)){render();return;}
 const blob=new Blob([renderLP(d,false)],{type:"text/html;charset=utf-8"});
 const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="press-"+selected.id+".html";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 $("error").textContent="HTMLを出力しました。公開・公開URL登録は別途必要です。";
};
window.addEventListener("beforeunload",e=>{if(dirty){e.preventDefault();e.returnValue="";}});
async function init(){
 try{
  const got=await root.MarketingLayout.init();if(!got){$("status").textContent="マーケティングの権限が必要です。";return;}
  const data=await API.api("/api/marketing/pr-drafts");
  if(!data?.ready||!Array.isArray(data.items))throw Error("unready");
  items=data.items.filter(i=>i?.id&&i.payload?.draft);
  const id=new URLSearchParams(location.search).get("pr");
  if(id&&!items.some(i=>i.id===id)&&/^[0-9a-f-]{36}$/i.test(id)){
   try{const one=await API.api("/api/marketing/pr-drafts?id="+encodeURIComponent(id));if(one.item?.payload?.draft)items.unshift(one.item);}catch{}
  }
  for(const i of items){const option=document.createElement("option");option.value=i.id;option.textContent=(i.payload.draft.title||"無題")+"（"+(i.status==="registered"?"社内本登録済み":"下書き")+"）";$("source").append(option);}
  $("workspace").hidden=false;$("status").textContent=items.length?"PR原稿を選ぶとLPのひな型が作成されます。":"保存済みPR原稿がありません。「PRを作る」から原稿を保存してください。";
  const found=items.find(i=>i.id===id);if(found){$("source").value=found.id;choose(found);}
 }catch{$("status").textContent="PR原稿を取得できません。ログイン・権限・接続状態を確認してください。";}
}
init();
})(globalThis);

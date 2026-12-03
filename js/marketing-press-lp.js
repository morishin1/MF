import {safeUrl,fromDraft,renderLP} from "./marketing-lp-template.js?v=20261203md1";
import {sites,plannedUrl,validSlug} from "./marketing-lp-sites.js?v=20261203md1";
import {states} from "./marketing-lp-list.js?v=20261203md1";
(function(root){
"use strict";
const str=x=>typeof x==="string"?x.trim():"";
if(typeof document==="undefined")return;
const $=id=>document.getElementById("lp-"+id);
if(!$("workspace"))return;
let items=[],selected=null,photo="",revision=0,dirty=false,lpState=null,busy=false,photoBusy=false;
let additional=false,requestId=null;
let pvRequest=0;
for(const [key,brand] of Object.entries(sites))$("site").add(new Option(brand.name,key));
const ids=["theme","title","subtitle","summary","body","cta","url","company","alt","seoTitle","description"];
const featureFields=[];
for(let i=0;i<3;i++){
 const lab=document.createElement("label");lab.textContent="特徴 "+(i+1)+"：見出し";lab.htmlFor="lp-feature-title-"+i;
 const title=document.createElement("input");title.id=lab.htmlFor;title.maxLength=120;
 const bodyLab=document.createElement("label");bodyLab.textContent="説明";bodyLab.htmlFor="lp-feature-body-"+i;
 const body=document.createElement("textarea");body.id=bodyLab.htmlFor;body.rows=3;body.maxLength=3000;
 $("features").append(lab,title,bodyLab,body);featureFields.push({title,body});
}
function read(){return Object.fromEntries([...ids.map(id=>[id,$(id).value]),["features",featureFields.map(f=>({title:f.title.value,body:f.body.value}))],["photo",photo]]);}
function render(){
 const row=lpState?.item;
 const d=selected?read():null;
 const valid=!!(d&&str(d.title)&&str(d.summary)&&str(d.company)&&str(d.cta)&&safeUrl(d.url)&&(!d.photo||str(d.alt))&&!d.title.includes("公開不可"));
 const locked=busy||photoBusy;
 $("fields").disabled=!selected||busy;
 $("source").disabled=locked;
 $("approved").disabled=!selected||locked;
 $("download").disabled=locked||!valid||!$("approved").checked;
 $("save").disabled=locked||!selected||!lpState?.canSave||!validSlug($("slug").value);
 $("publish").disabled=locked||!row||dirty||!valid||!$("approved").checked||!lpState?.canPublish;
 $("unpublish").disabled=locked||!row?.publishedAt||!lpState?.canUnpublish;
 $("reload").hidden=!selected;$("reload").disabled=locked;
 $("frame").srcdoc=d?renderLP(d,true):"";
 $("state").textContent=!selected?"原稿を選択してください。":busy?"処理中…":row?((states[row.state]||"状態未確認")+(row.hasChanges?"（下書き更新あり）":""))+(dirty?"／未保存の変更あり":""):"未保存";
 $("reason").textContent=selected?(lpState?.reason||(!lpState?"LP保存先を確認できません。HTML出力のみ利用できます。":"")):"";
 $("planned").textContent="予定URL："+(plannedUrl($("site").value,$("slug").value)||"ページ名を確認してください");
 $("archive").hidden=!lpState?.canSave||!["draft","review","stopped"].includes(row?.state);$("archive").disabled=locked||dirty;
 $("additional").hidden=!row;$("additional").disabled=locked;
 $("review").disabled=locked||!lpState?.canSave||dirty||row?.state!=="draft";
 $("verify").hidden=!lpState?.canUnpublish||!["failed","stop_failed","verifying","stopping"].includes(row?.state);$("verify").disabled=locked||dirty;
 $("site").disabled=locked||!!(row&& !["draft","review"].includes(row.state));$("slug").disabled=$("site").disabled;
 const link=safeUrl(row?.url);
 $("public-link").hidden=!link;$("copy-url").hidden=!link;
 $("share-link").hidden=!link;
 $("pv").hidden=!link||!lpState.canUnpublish;
 if($("pv").hidden||$("pv-result").dataset.lp!==row?.id){
  pvRequest++;$("pv").disabled=false;$("pv-result").hidden=true;$("pv-result").textContent="";
 }
 if(link){$("public-link").href=link;const next=new URL("/marketing/",location.origin);next.searchParams.set("step","distribution");next.searchParams.set("lpId",row.id);next.searchParams.set("pr",selected.id);$("share-link").href=next.pathname+next.search;}else{$("public-link").removeAttribute("href");$("share-link").removeAttribute("href");}
}
function edited(){dirty=true;$("approved").checked=false;$("error").textContent="";render();}
function setForm(d){
 photo=d.photo||"";$("photo").value="";
 for(const id of ids)$(id).value=d[id]??"";
 featureFields.forEach((f,i)=>{f.title.value=d.features?.[i]?.title||"";f.body.value=d.features?.[i]?.body||"";});
}
async function choose(item,id=null,extra=false){
 additional=extra;requestId=crypto.randomUUID();
 revision++;selected=item;photo="";dirty=false;lpState=null;photoBusy=false;
 $("photo").value="";$("approved").checked=false;$("error").textContent="";
 if(!item){$("source-note").textContent="原稿を選択してください。";render();return;}
 const settings=item.payload.production||{};
 $("site").value=settings.site_id||"corp";$("slug").value=extra?"":settings.slug||"lp-"+item.id;
 setForm(fromDraft(item.payload.draft,settings));
 $("source-note").textContent=(item.status==="registered"?"社内本登録済み":"下書き")+"／原稿とLPの公開は別です。公開用として内容を確認してください。";
 busy=true;render();
 try{
  lpState=await API.api("/api/marketing/lps?"+new URLSearchParams({pr:item.id,site:$("site").value,...(id?{id}:{}),...(extra?{new:"1"}:{})}));
  if(lpState.item?.uploaded){location.replace("/marketing/uploaded-lp.html?"+new URLSearchParams({pr:item.id,id:lpState.item.id}));return;}
  if(lpState?.item?.draft){setForm(lpState.item.draft);$("site").value=lpState.item.site;$("slug").value=lpState.item.slug;}
 }catch(e){lpState=null;$("error").textContent="LP保存先を取得できません。HTML出力は利用できます。";}
 finally{busy=false;render();}
}
async function write(action){
 if(!selected||busy||photoBusy)return;
 if(action==="save"&&!lpState?.canSave)return;
 if(action==="publish"&&(!lpState?.canPublish||dirty||!$("approved").checked||$("publish").disabled))return;
 if(action==="unpublish"&&(!lpState?.canUnpublish||!lpState?.item?.publishedAt||!window.confirm("公開を停止しますか？ 公開URLから閲覧できなくなります。")))return;
 if(action==="publish"&&!window.confirm("この保存版を "+plannedUrl($("site").value,$("slug").value)+" で一般公開しますか？"))return;
 const body={action,pr:selected.id,id:lpState?.item?.id,...(!lpState?.item?{requestId}:{}),additional,site:$("site").value,slug:$("slug").value,version:lpState?.item?.version??null};
 if(action==="save")body.draft=read();else body.confirmed=true;
 busy=true;$("error").textContent="";render();
 try{
  lpState=await API.api("/api/marketing/lps",{method:"POST",body});
  if(action==="archive"){dirty=false;location.assign("/marketing/?step=lp");return;}
  if(action==="save"){dirty=false;if(lpState?.item?.draft)setForm(lpState.item.draft);}
  $("approved").checked=false;
  $("error").textContent=action==="save"?"下書きを保存しました。":(states[lpState?.item?.state]||"結果未確認");
 }catch(e){$("error").textContent=e?.body?.hint||"結果を確認できません。保存内容を再読込してください。";}
 finally{busy=false;render();}
}
$("site").onchange=edited;$("slug").oninput=edited;
$("archive").onclick=()=>{if(confirm("このLPを一覧からアーカイブしますか？"))write("archive");};
$("review").onclick=()=>write("review");$("verify").onclick=()=>write("verify");
$("additional").onclick=()=>{if(!busy&&(!dirty||confirm("未保存の編集を破棄しますか？")))choose(selected,null,true);};
$("diff").ontoggle=()=>{
 if(!$("diff").open||!selected)return;
 const source=fromDraft(selected.payload.draft,selected.payload.production||{}),current=read();
 $("diffs").replaceChildren();
 for(const key of ["title","subtitle","summary","features","body","url","company","cta"]){
  if(JSON.stringify(source[key])===JSON.stringify(current[key]))continue;
  const lab=document.createElement("label"),box=document.createElement("input");
  box.type="checkbox";box.value=key;const show=v=>Array.isArray(v)?v.map(f=>f.title+" "+f.body).join("／"):v;
  lab.append(box,document.createTextNode("現在："+show(current[key])+" → 原稿："+show(source[key])));$("diffs").append(lab);
 }
 if(!$("diffs").children.length)$("diffs").textContent="共通原稿と一致しています。";
};
$("apply-diffs").onclick=()=>{
 const source=fromDraft(selected.payload.draft,selected.payload.production||{}),current=read();
 for(const box of $("diffs").querySelectorAll("input:checked"))current[box.value]=source[box.value];
 setForm(current);$("diff").open=false;edited();
};
$("save").onclick=()=>write("save");
$("publish").onclick=()=>write("publish");
$("unpublish").onclick=()=>write("unpublish");
$("reload").onclick=()=>{if(!dirty||window.confirm("未保存の編集を破棄し、保存内容を読み込みますか？"))choose(selected,lpState?.item?.id,additional);};
$("pv").onclick=async()=>{
 const row=lpState?.item;
 if(!row?.url||!lpState.canUnpublish)return;
 const token=++pvRequest, result=$("pv-result");
 result.dataset.lp=row.id;result.hidden=false;result.textContent="GA4に照会中…";$("pv").disabled=true;
 try{
  const data=await API.api("/api/marketing/lps?"+new URLSearchParams({metric:"pageviews",pr:selected.id,id:row.id}));
  if(token!==pvRequest)return;
  const messages={unconfigured:"この公開先のGA4は未接続です。",unmeasured:"このURLのPVは未計測です。",unavailable:"GA4から取得できません。閲覧権限と接続を確認してください。"};
  result.textContent=data.state==="measured"&&Number.isSafeInteger(data.pageviews)
   ?"このURLの直近30日間のPV（GA4）　"+data.pageviews.toLocaleString("ja-JP")+"件"
   :messages[data.state]||"計測結果を確認できません。";
 }catch{if(token===pvRequest)result.textContent="計測結果を取得できません。";}
 finally{if(token===pvRequest)$("pv").disabled=false;}
};
$("copy-url").onclick=async()=>{const url=safeUrl(lpState?.item?.url);if(!url)return;try{await navigator.clipboard.writeText(url);$("error").textContent="公開URLをコピーしました。";}catch{$("error").textContent="公開LPを開いてアドレスをコピーしてください。";}};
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
 photoBusy=true;$("approved").checked=false;render();
 const url=URL.createObjectURL(file);
 try{
  const image=new Image();image.src=url;await image.decode();
  if(!image.naturalWidth||!image.naturalHeight||image.naturalWidth*image.naturalHeight>40000000)throw Error("image");
  const scale=Math.min(1,1600/Math.max(image.naturalWidth,image.naturalHeight));
  const canvas=document.createElement("canvas");canvas.width=Math.max(1,Math.round(image.naturalWidth*scale));canvas.height=Math.max(1,Math.round(image.naturalHeight*scale));
  const ctx=canvas.getContext("2d");ctx.fillStyle="#ffffff";ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(image,0,0,canvas.width,canvas.height);
  let data=canvas.toDataURL("image/jpeg",.82);if(data.length>900000)data=canvas.toDataURL("image/jpeg",.60);if(data.length>900000)throw Error("image too large");if(seq!==revision)return;photo=data;edited();
 }catch{if(seq===revision){$("error").textContent="写真を読み込めませんでした。別の画像を選択してください。";$("photo").value="";}}
 finally{URL.revokeObjectURL(url);if(seq===revision){photoBusy=false;render();}}
});
$("remove-photo").onclick=()=>{revision++;photoBusy=false;photo="";$("photo").value="";edited();};
for(const mode of ["desktop","mobile"])$(mode).onclick=()=>{$("preview").classList.toggle("mobile",mode==="mobile");$("desktop").setAttribute("aria-pressed",String(mode==="desktop"));$("mobile").setAttribute("aria-pressed",String(mode==="mobile"));};
$("download").onclick=()=>{
 const d=read();if(busy||photoBusy||!selected||!$("approved").checked||!str(d.title)||!str(d.summary)||!str(d.cta)||!safeUrl(d.url)){render();return;}
 const blob=new Blob([renderLP(d,false)],{type:"text/html;charset=utf-8"});
 const url=URL.createObjectURL(blob);const a=document.createElement("a");a.href=url;a.download="press-"+selected.id+".html";document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),30000);
 $("error").textContent="HTMLを出力しました。HTML出力はGW上の公開とは別です。";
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
  const found=items.find(i=>i.id===id);if(found){$("source").value=found.id;choose(found,new URLSearchParams(location.search).get("id"));}
 }catch{$("status").textContent="PR原稿を取得できません。ログイン・権限・接続状態を確認してください。";}
}
init();
})(globalThis);

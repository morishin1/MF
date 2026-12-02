import {safeUrl,fromDraft,renderLP} from "./marketing-lp-template.js?v=20261202lp2";
(function(root){
"use strict";
const str=x=>typeof x==="string"?x.trim():"";
if(typeof document==="undefined")return;
const $=id=>document.getElementById("lp-"+id);
if(!$("workspace"))return;
let items=[],selected=null,photo="",revision=0,dirty=false,lpState=null,busy=false,photoBusy=false;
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
function render(){
 const row=lpState?.item;
 const d=selected?read():null;
 const valid=!!(d&&str(d.title)&&str(d.summary)&&str(d.company)&&str(d.cta)&&safeUrl(d.url));
 const locked=busy||photoBusy;
 $("fields").disabled=!selected||busy;
 $("source").disabled=locked;
 $("approved").disabled=!selected||locked;
 $("download").disabled=locked||!valid||!$("approved").checked;
 $("save").disabled=locked||!selected||!lpState?.canSave;
 $("publish").disabled=locked||!row||dirty||!valid||!$("approved").checked||!lpState?.canPublish;
 $("unpublish").disabled=locked||!row?.publishedAt||!lpState?.canUnpublish;
 $("reload").hidden=!selected;$("reload").disabled=locked;
 $("frame").srcdoc=d?renderLP(d,true):"";
 $("state").textContent=!selected?"原稿を選択してください。":busy?"処理中…":row?(row.publishedAt?"公開済み"+(row.publishedVersion!==row.version?"（保存した編集は未反映）":""):"下書き保存済み")+(dirty?"／未保存の変更あり":""):"未保存";
 $("reason").textContent=selected?(lpState?.reason||(!lpState?"LP保存先を確認できません。HTML出力のみ利用できます。":"")):"";
 const link=safeUrl(row?.url);
 $("public-link").hidden=!link;$("copy-url").hidden=!link;
 $("share-link").hidden=!link;
 if(link){$("public-link").href=link;const next=new URL("/marketing/",location.origin);next.searchParams.set("step","distribution");next.searchParams.set("lp",link);$("share-link").href=next.pathname+next.search;}else{$("public-link").removeAttribute("href");$("share-link").removeAttribute("href");}
}
function edited(){dirty=true;$("approved").checked=false;$("error").textContent="";render();}
function setForm(d){
 photo=d.photo||"";$("photo").value="";
 for(const id of ids)$(id).value=d[id]??"";
 featureFields.forEach((f,i)=>{f.title.value=d.features?.[i]?.title||"";f.body.value=d.features?.[i]?.body||"";});
}
async function choose(item){
 revision++;selected=item;photo="";dirty=false;lpState=null;photoBusy=false;
 $("photo").value="";$("approved").checked=false;$("error").textContent="";
 if(!item){$("source-note").textContent="原稿を選択してください。";render();return;}
 setForm(fromDraft(item.payload.draft));
 $("source-note").textContent=(item.status==="registered"?"社内本登録済み":"下書き")+"／原稿とLPの公開は別です。公開用として内容を確認してください。";
 busy=true;render();
 try{
  lpState=await API.api("/api/marketing/lps?pr="+encodeURIComponent(item.id));
  if(lpState?.item?.draft)setForm(lpState.item.draft);
 }catch(e){lpState=null;$("error").textContent="LP保存先を取得できません。HTML出力は利用できます。";}
 finally{busy=false;render();}
}
async function write(action){
 if(!selected||busy||photoBusy)return;
 if(action==="save"&&!lpState?.canSave)return;
 if(action==="publish"&&(!lpState?.canPublish||dirty||!$("approved").checked||$("publish").disabled))return;
 if(action==="unpublish"&&(!lpState?.canUnpublish||!lpState?.item?.publishedAt||!window.confirm("公開を停止しますか？ 公開URLから閲覧できなくなります。")))return;
 const body={action,pr:selected.id,version:lpState?.item?.version??null};
 if(action==="save")body.draft=read();else body.confirmed=true;
 busy=true;$("error").textContent="";render();
 try{
  lpState=await API.api("/api/marketing/lps",{method:"POST",body});
  if(action==="save"){dirty=false;if(lpState?.item?.draft)setForm(lpState.item.draft);}
  $("approved").checked=false;
  $("error").textContent=action==="save"?"下書きを保存しました。":action==="publish"?"公開しました。公開URLから表示を確認してください。":"公開を停止しました。";
 }catch(e){$("error").textContent="処理結果を確認できません。保存内容を再読込してから操作してください。";lpState=null;}
 finally{busy=false;render();}
}
$("save").onclick=()=>write("save");
$("publish").onclick=()=>write("publish");
$("unpublish").onclick=()=>write("unpublish");
$("reload").onclick=()=>{if(!dirty||window.confirm("未保存の編集を破棄し、保存内容を読み込みますか？"))choose(selected);};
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
  const found=items.find(i=>i.id===id);if(found){$("source").value=found.id;choose(found);}
 }catch{$("status").textContent="PR原稿を取得できません。ログイン・権限・接続状態を確認してください。";}
}
init();
})(globalThis);

(function(){
"use strict";
const H=window.MarketingHTMLUpload;
const el=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e;};
const error=e=>e?.body?.hint||e?.message||"処理できませんでした。";
const post=(path,body)=>API.api(path,{method:"POST",body});
const files=body=>post("/api/marketing/files",body);
function label(name,node){const l=el("label",name);l.append(node);return l;}
function button(name,fn,primary=false){const b=el("button",name,primary?"of-btn":"of-btn sec");b.type="button";b.onclick=fn;return b;}
async function signedUpload(pr,kind,file){
 const body={pr,kind,name:file.name,size:file.size};
 const ticket=await files({...body,action:"prepare"});
 const put=await fetch(ticket.uploadUrl,{method:"PUT",headers:{"Content-Type":"application/octet-stream","x-upsert":"false"},body:file,credentials:"omit"});
 if(!put.ok)throw Error("ファイルの転送に失敗しました。");
 return {...body,uploadId:ticket.uploadId,action:"attach"};
}
async function getAsset(pr,kind,lp){
 return API.api("/api/marketing/files?"+new URLSearchParams({pr,kind,...(lp?{lp}:{})}));
}
async function downloadWord(item){
 const a=el("a"),r=await getAsset(item.id,"word");
 const response=await fetch(r.url,{credentials:"omit",cache:"no-store"});
 if(!response.ok)throw Error("Wordを取得できません。");
 const url=URL.createObjectURL(await response.blob());a.href=url;a.download=r.file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function open({item=null,links=[],prefillTitle="",onSaved=()=>{}}={}){
 if(document.querySelector(".mf-file-dialog"))return;
 const dialog=el("dialog",undefined,"mf-file-dialog"),box=el("div",undefined,"mf-file-body");
 const head=el("div",undefined,"mf-file-head"),h=el("h2",item?"ファイル管理":"ファイルをアップロード");
 let busy=false,record=item,requestId=crypto.randomUUID(),uploadedLP=null,htmlDone=false,wordDone=false,changed=false,pendingHtml=null,pendingWord=null;
 const close=()=>{if(busy)return;dialog.close();};
 head.append(h,button("閉じる ×",close));
 const title=el("input");title.maxLength=120;title.value=item?.payload?.draft?.title||String(prefillTitle||"").slice(0,120);title.placeholder="企画・PRタイトル";title.readOnly=!!item;
 const html=el("input");html.type="file";html.accept=".html,.htm,text/html";
 const word=el("input");word.type="file";word.accept=".docx";
 const slug=el("input");slug.maxLength=80;slug.placeholder="lp-...（英小文字・数字・ハイフン）";
 const replace=el("select");replace.append(new Option("新しいLPとして登録",""));
 for(const lp of links.filter(x=>x.uploaded))replace.append(new Option(lp.title||lp.slug,lp.id));
 const date=el("input");date.type="date";date.value=item?.payload?.press_record?.date||"";
 const prUrl=el("input");prUrl.type="url";prUrl.value=item?.payload?.press_record?.url||"";prUrl.placeholder="https://prtimes.jp/main/html/rd/p/...";
 const detail=el("p","","mf-file-note"),status=el("p","","mf-file-note");status.setAttribute("role","status");
 const frame=el("iframe");frame.hidden=true;frame.title="アップロードHTMLの安全なプレビュー";frame.setAttribute("sandbox","allow-scripts");
 const selectedLP=()=>links.find(x=>x.id===replace.value);
 const setSlug=()=>{const lp=selectedLP();slug.value=lp?.slug||"lp-"+requestId;slug.readOnly=!!lp;};
 setSlug();replace.onchange=setSlug;
 html.onchange=async()=>{htmlDone=false;pendingHtml=null;uploadedLP=null;frame.hidden=true;detail.textContent="";const f=html.files[0];if(!f)return;if(f.size>H.MAX_BYTES){detail.textContent="10MB以内のHTMLを選んでください。";return;}const text=await f.text();if(!item&&!title.value)title.value=H.titleFromHtml(text,f.name);const issues=H.warnings(text);detail.textContent=f.name+"（"+(f.size/1000000).toFixed(2)+"MB）"+(issues.length?"／"+issues.join(" "):"");H.frameHtml(frame,text);frame.hidden=false;};
 word.onchange=()=>{wordDone=false;pendingWord=null;if(!item&&!title.value&&word.files[0])title.value=word.files[0].name.replace(/\.docx$/i,"").slice(0,120);};
 const save=button("登録する",async()=>{
  if(busy)return;
  const hf=html.files[0],wf=word.files[0],recordPress=!!date.value||!!prUrl.value;
  if(!title.value.trim()||(!hf&&!wf&&!recordPress)){status.textContent="タイトルとファイル、または配信情報を入力してください。";return;}
  if(recordPress&&(!date.value||!/^https:\/\/prtimes\.jp\/main\/html\/rd\/p\/[^?#\s]+$/.test(prUrl.value))){status.textContent="配信日とPR TIMESのURLを両方入力してください。";return;}
  if([hf,wf].some(f=>f&&(f.size<1||f.size>H.MAX_BYTES))){status.textContent="ファイルは10MB以内にしてください。";return;}
  if(hf&&(!/\.html?$/i.test(hf.name)||!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.value)||slug.value.length<3||slug.value.length>80)){status.textContent="HTMLとURL用ページ名を確認してください。";return;}
  if(wf&&!/\.docx$/i.test(wf.name)){status.textContent="Wordは.docxを選んでください。";return;}
  if(recordPress&&(!record?.payload?.press_record||record.payload.press_record.date!==date.value||record.payload.press_record.url!==prUrl.value)&&!window.confirm("入力した配信日とURLを実際のPR配信記録として保存しますか？"))return;
  busy=true;save.disabled=true;for(const input of [html,word,title,slug,replace,date,prUrl])input.disabled=true;
  status.textContent="保存中…";
  try{
   if(!record){const r=await post("/api/marketing/pr-drafts",{action:"save",requestId,payload:{draft:{kind:"service",title:title.value.trim(),company:"株式会社エイト",features:[],images:[]},body_override:"",media:{},production:{outputs:"both",site_id:"corp",slug:"",template:"service",cta:""}}});record=r.item;changed=true;title.readOnly=true;}
   if(hf&&!htmlDone){const prepared=pendingHtml||(pendingHtml=await signedUpload(record.id,"html",hf)),lp=selectedLP();const r=await files({...prepared,title:title.value.trim(),slug:slug.value,...(lp?{lp:lp.id,lpVersion:lp.version}:{})});uploadedLP=r.lp;htmlDone=true;changed=true;}
   if(wf&&!wordDone){const prepared=pendingWord||(pendingWord=await signedUpload(record.id,"word",wf));const r=await files({...prepared,version:record.version});record=r.item;wordDone=true;changed=true;}
   if(recordPress&&(record.payload?.press_record?.date!==date.value||record.payload?.press_record?.url!==prUrl.value)){const r=await files({action:"record_press",pr:record.id,version:record.version,date:date.value,url:prUrl.value,confirmed:true});record=r.item;changed=true;}
   status.textContent="登録しました。HTMLは下書きとして保存され、一般公開は行っていません。";
   if(uploadedLP){const a=el("a","LPを確認");a.href="/marketing/uploaded-lp.html?"+new URLSearchParams({pr:record.id,id:uploadedLP.id});status.append("　",a);}
   save.hidden=true;
  }catch(e){status.textContent=error(e)+"　保存できた項目は保持しました。再試行できます。";}
  finally{busy=false;save.disabled=false;for(const input of [html,word,title,slug,replace,date,prUrl])input.disabled=false;if(htmlDone){html.disabled=true;replace.disabled=true;slug.disabled=true;}if(wordDone)word.disabled=true;}
 },true);
 box.append(head,el("p","ローカルで作ったHTML・Wordをそのまま保存します。どちらか一方でも登録できます。","mf-file-note"),label("企画タイトル",title),label("LP（HTML）",html),label("LP登録先",replace),label("公開時のページ名（任意で変更）",slug),detail,frame,label("Word原稿（.docx）",word),label("PR配信日（任意）",date),label("PR TIMES URL（任意）",prUrl),status,save);
 if(item?.payload?.file_assets?.word)box.insertBefore(button("登録済みWordをダウンロード",()=>downloadWord(item).catch(e=>status.textContent=error(e))),date.parentElement);
 dialog.append(box);document.body.append(dialog);
 dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});
 dialog.addEventListener("close",()=>{dialog.remove();if(changed)onSaved();},{once:true});dialog.showModal();
}
window.MarketingFileManager={open,downloadWord,getAsset};
})();

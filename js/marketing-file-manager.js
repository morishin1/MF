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
async function getAsset(pr,kind,lp){return API.api("/api/marketing/files?"+new URLSearchParams({pr,kind,...(lp?{lp}:{})}));}
async function downloadWord(item){
 const a=el("a"),r=await getAsset(item.id,"word"),response=await fetch(r.url,{credentials:"omit",cache:"no-store"});
 if(!response.ok)throw Error("Wordを取得できません。");
 const url=URL.createObjectURL(await response.blob());a.href=url;a.download=r.file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
const kindOf=f=>/\.html?$/i.test(f.name)?"html":/\.docx$/i.test(f.name)?"word":/\.pdf$/i.test(f.name)?"pdf":null;
function open({item=null,links=[],prefillTitle="",onSaved=()=>{}}={}){
 if(document.querySelector(".mf-file-dialog"))return;
 const dialog=el("dialog",undefined,"mf-file-dialog"),box=el("div",undefined,"mf-file-body");
 const head=el("div",undefined,"mf-file-head"),h=el("h2",item?"ファイル追加・差し替え":"ファイルをアップロード");
 let busy=false,record=item,requestId=crypto.randomUUID(),changed=false,completed=new Set(),pending={},selected={},sequence=0,drivePending=false;
 const close=()=>{if(!busy)dialog.close();};head.append(h,button("閉じる ×",close));
 const title=el("input");title.maxLength=120;title.value=item?.payload?.list_meta?.display_title||item?.payload?.draft?.title||String(prefillTitle||"").slice(0,120);title.placeholder="ファイル名から自動入力";title.readOnly=!!item;
 const picker=el("input");picker.type="file";picker.multiple=true;picker.accept=".docx,.pdf,.html,.htm,application/pdf,text/html";picker.setAttribute("aria-label","Word・PDF・HTMLファイル");
 const drop=el("div",undefined,"mf-dropzone"),picked=el("div",undefined,"mf-picked");
 drop.append(el("strong","Word・PDF・HTMLを選択"),el("p","ドラッグ＆ドロップもできます。各10MB以内・同じPRのファイルは同時に登録可能。","mf-file-note"),picker,picked);
 const slug=el("input");slug.maxLength=80;slug.value="lp-"+requestId;slug.placeholder="lp-...";
 const replace=el("select");replace.append(new Option("新しいLPとして登録",""));for(const lp of links.filter(x=>x.uploaded))replace.append(new Option(lp.title||lp.slug,lp.id));
 const selectedLP=()=>links.find(x=>x.id===replace.value);
 replace.onchange=()=>{const lp=selectedLP();slug.value=lp?.slug||"lp-"+requestId;slug.readOnly=!!lp;};
 const advanced=el("details");advanced.hidden=true;advanced.append(el("summary","LPの設定（任意）"),label("LP登録先",replace),label("URL用ページ名",slug));
 const driveStatus=el("p","Google Driveの保存先を確認中…","mf-file-note");
 const status=el("p","","mf-file-note");status.setAttribute("role","status");
 const frame=el("iframe");frame.hidden=true;frame.title="アップロードHTMLの安全なプレビュー";
 function drawFiles(){picked.replaceChildren();for(const [kind,file] of Object.entries(selected)){const row=el("div",undefined,"mf-picked-row");row.append(el("span",file.name),button(completed.has(kind)?"登録済み":"外す",()=>{if(busy||completed.has(kind))return;delete selected[kind];delete pending[kind];drawFiles();}));row.lastChild.disabled=busy||completed.has(kind);picked.append(row);}advanced.hidden=!selected.html;if(!selected.html)frame.hidden=true;}
 async function addFiles(list){
  if(busy)return;const entries=Array.from(list);if(!entries.length)return;
  const seen=new Set();
  for(const file of entries){const kind=kindOf(file);if(!kind||file.size<1||file.size>H.MAX_BYTES||file.name.length>200){status.textContent="Word（.docx）・PDF・HTMLの10MB以内のファイルを選んでください。";return;}if(seen.has(kind)){status.textContent="同じ形式のファイルは1件ずつ登録してください。";return;}seen.add(kind);}
  const seq=++sequence;
  for(const file of entries){const kind=kindOf(file);if(completed.has(kind))continue;selected[kind]=file;delete pending[kind];}
  status.textContent="";drawFiles();
  if(!title.value&&!item){const primary=selected.word||selected.pdf||selected.html;title.value=primary.name.replace(/\.(docx|pdf|html?)$/i,"").slice(0,120);}
  if(selected.html){try{const text=await selected.html.text();if(seq!==sequence||!selected.html||!dialog.open)return;H.frameHtml(frame,text);frame.hidden=false;const issues=H.warnings(text);if(issues.length)status.textContent=issues.join(" ");}catch{status.textContent="HTMLをプレビューできません。";}}
 }
 picker.onchange=()=>{addFiles(picker.files);picker.value="";};
 drop.ondragover=e=>{e.preventDefault();drop.classList.add("dragging");};drop.ondragleave=()=>drop.classList.remove("dragging");drop.ondrop=e=>{e.preventDefault();drop.classList.remove("dragging");addFiles(e.dataTransfer.files);};
 const save=button("登録する",async()=>{
  if(busy)return;
  if(!title.value.trim()||!Object.keys(selected).length){status.textContent="タイトルとファイルを選択してください。";return;}
  if(selected.html&&(!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug.value)||slug.value.length<3||slug.value.length>80)){status.textContent="URL用ページ名を確認してください。";return;}
  busy=true;save.disabled=true;for(const e of [picker,title,slug,replace])e.disabled=true;drawFiles();status.textContent="アップロード中…";
  let success=false;
  try{
   if(!record){const r=await post("/api/marketing/pr-drafts",{action:"save",requestId,payload:{draft:{kind:"service",title:title.value.trim(),company:"株式会社エイト",features:[],images:[]},body_override:"",media:{},production:{outputs:"both",site_id:"corp",slug:"",template:"service",cta:""}}});record=r.item;changed=true;title.readOnly=true;}
   for(const [kind,file] of Object.entries(selected)){
    if(completed.has(kind))continue;
    const prepared=pending[kind]||(pending[kind]=await signedUpload(record.id,kind,file));
    if(kind==="html"){const lp=selectedLP();const r=await files({...prepared,title:title.value.trim(),slug:slug.value,...(lp?{lp:lp.id,lpVersion:lp.version}:{})});if(!r.lp)throw Error("LP登録結果を確認できません。");if(r.file?.drive_pending)drivePending=true;}
    else{const r=await files({...prepared,version:record.version});if(!r.item)throw Error("原稿登録結果を確認できません。");record=r.item;if(record.payload?.file_assets?.[kind]?.drive_pending)drivePending=true;}
    completed.add(kind);changed=true;
   }
   success=true;
  }catch(e){status.textContent=error(e)+"　登録できたファイルは保持しました。再試行できます。";}
  finally{busy=false;save.disabled=false;for(const e of [picker,title,slug,replace])e.disabled=false;drawFiles();}
  if(success){dialog.close();showRegistrationNotice(drivePending); }
 },true);
 box.append(head,label("企画タイトル",title),drop,driveStatus,advanced,frame,status,save);dialog.append(box);document.body.append(dialog);
 dialog.addEventListener("cancel",e=>{if(busy)e.preventDefault();});dialog.addEventListener("close",()=>{dialog.remove();if(changed)onSaved();},{once:true});dialog.showModal();
 API.api("/api/marketing/files?driveStatus=1").then(r=>{driveStatus.textContent=r?.configured?(r.ready?"Google Drive連携済み：アップロード時に原本も保存します。":"Google Driveに接続できません。GWに登録し、Drive未保存として表示します。"):"Google Drive未接続：現在はGW内のみ保存します。";}).catch(()=>{driveStatus.textContent="Google Driveの接続状態を確認できません。";});
}
function showRegistrationNotice(pending){
 document.getElementById("marketing-upload-notice")?.remove();
 const n=el("div",pending?"GWに登録しました。Drive未保存の原稿は詳細から再連携できます。":"ファイルを登録しました。","mf-registration-notice");
 n.id="marketing-upload-notice";n.setAttribute("role","status");
 n.append(button("×",()=>n.remove()));document.body.append(n);
 setTimeout(()=>n.remove(),12000);
}
window.MarketingFileManager={open,downloadWord,getAsset,kindOf,showRegistrationNotice};
})();

// Dashboard metadata and read-only previews. No HTML injection into the GW origin.
(function(){
"use strict";
const h=(tag,txt,cls)=>{const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e;};
const button=(txt,fn,primary=false)=>{const e=h("button",txt,primary?"of-btn":"of-btn sec");e.type="button";e.onclick=fn;return e;};
const link=(txt,href)=>{const e=h("a",txt,"of-btn sec");e.href=href;e.target="_blank";e.rel="noopener noreferrer";return e;};
const label=(txt,input)=>{const e=h("label",txt);e.append(input);return e;};
const target=r=>r.item||{team:true,id:r.key,version:r.version};
function shell(title){
 if(document.querySelector(".spr-detail-dialog"))return null;
 const d=h("dialog",undefined,"spr-detail-dialog"),head=h("header",undefined,"spr-detail-head"),body=h("div",undefined,"spr-detail-body");
 const close=button("×",()=>d.close());close.setAttribute("aria-label","詳細を閉じる");head.append(h("h2",title),close);d.append(head,body);document.body.append(d);
 let busy=false;const urls=[];
 const setBusy=v=>{busy=v;for(const e of d.querySelectorAll("input,select,button"))e.disabled=v;};
 d.addEventListener("cancel",e=>{if(busy)e.preventDefault();});d.addEventListener("close",()=>{for(const u of urls)URL.revokeObjectURL(u);d.remove();},{once:true});
 return {d,body,urls,setBusy};
}
function open({row,view="word",links=[],actions,canEdit,onSaved}){
 const s=shell(row.title);if(!s)return;const {d,body}=s,p=row.item?.payload||{},fields=h("div",undefined,"spr-detail-fields");
 const title=h("input");title.value=row.title;title.maxLength=120;title.setAttribute("aria-label","PRタイトル");
 const planned=h("input");planned.type="date";planned.value=row.planned||"";planned.setAttribute("aria-label","配信予定日");
 const actual=h("input");actual.type="date";actual.value=row.date||"";actual.max=new Date(Date.now()+9*3600000).toISOString().slice(0,10);actual.setAttribute("aria-label","実際の配信日");
 const url=h("input");url.type="url";url.value=row.pressUrl||p.press_record?.url||"";url.placeholder="https://prtimes.jp/main/html/rd/p/…";url.setAttribute("aria-label","PR TIMES掲載URL");
 const lp=h("input");lp.type="url";lp.value=row.lpUrl||p.list_meta?.lp_url||links.find(x=>x.url)?.url||"";lp.placeholder="https://…（公開LP）";lp.setAttribute("aria-label","公開LP URL");
 fields.append(label("一覧タイトル",title),label("配信予定日",planned),label("実際の配信日",actual),label("PR TIMES掲載URL",url),label("公開LP URL",lp));
 body.append(h("p",row.status+(row.team?" ／ 他の担当者の一覧情報のみ":""),"mk-note"),fields);
 const status=h("p","","mk-note");status.setAttribute("role","status");
 const controls=h("div",undefined,"spr-detail-actions");
 const driveLinks=h("div",undefined,"spr-detail-actions");
 const pending=[];
 const saved=(label,kind,asset,lp)=>{
  const id=asset?.drive_backup?.id;if(typeof id==="string"&&/^[A-Za-z0-9_-]{10,200}$/.test(id))driveLinks.append(link(label+"のDrive原本","https://drive.google.com/file/d/"+id+"/view"));
  if(asset?.drive_pending===true)pending.push({label,kind,assetId:asset.id,...(lp?{lp}:{})});
 };
 saved("Word","word",p.file_assets?.word);saved("PDF","pdf",p.file_assets?.pdf);for(const lp of links)saved("LP","html",lp.upload||lp.draft?.upload,lp.id);
 if(pending.length){
  driveLinks.append(h("span","Drive未保存（GW登録済み）","spr-drive-pending"));
  if(canEdit)driveLinks.append(button("Driveへ再保存",async()=>{
   s.setBusy(true);let completed=0;
   try{
    for(const {label,...asset} of pending){await API.api("/api/marketing/files",{method:"POST",body:{action:"sync_drive",pr:row.item.id,...asset}});completed++;}
    d.close();onSaved?.();actions.reload();window.MarketingFileManager?.showRegistrationNotice(false);
   }catch(e){status.textContent=(e?.body?.hint||e?.message||"Driveに保存できませんでした。")+(completed?"　一部保存済み。詳細を開き直してください。":"");if(completed){actions.reload();}}
   finally{s.setBusy(false);}
  }));
 }else if(row.team&&row.drivePending)driveLinks.append(h("span","Drive未保存（作成者が再保存できます）","spr-drive-pending"));
 if(row.drive)driveLinks.append(link("Drive原本を開く",row.drive.url));
 if(driveLinks.children.length)body.append(driveLinks);
 const submit=async(mode)=>{
  if(!title.value.trim()){status.textContent="タイトルを入力してください。";return;}
  const patch={display_title:title.value.trim(),planned_on:planned.value||null};
  if((actual.value||null)!==(row.date||null)){if(!confirm("実際のPR配信日を変更しますか？（外部配信は行いません）"))return;patch.press_date=actual.value||null;}
  if(url.value.trim()!==(row.pressUrl||p.press_record?.url||""))patch.press_url=url.value.trim();
  if(lp.value.trim()!==(row.lpUrl||p.list_meta?.lp_url||""))patch.lp_url=lp.value.trim();
  if(mode==="analysis"){
   if(!actual.value||actual.value>actual.max||!url.value.trim()||!lp.value.trim()){status.textContent="実際の配信日・PR TIMES掲載URL・公開LP URLを入力してください。";return;}
   if(!confirm("配信済みPRを効果分析へ移動しますか？（外部への配信や公開は行いません）"))return;
   patch.analysis=true;
  }else if(mode==="return"){if(!confirm("このPRをダッシュボードに戻しますか？"))return;patch.analysis=false;}
  s.setBusy(true);
  try{const r=await actions.update([target(row)],patch);if(r.ok===1){d.close();onSaved?.();if(mode==="analysis")actions.navigate?.("analytics");else if(mode==="return")actions.navigate?.("list");}else status.textContent=r.reason||"保存できませんでした。再読込して確認してください。";}
  catch{status.textContent="保存できませんでした。";}
  finally{s.setBusy(false);}
 };
 if(canEdit){controls.append(button("保存する",()=>submit("save")),button(row.analysis?"ダッシュボードに戻す":"配信済みとして効果分析へ",()=>submit(row.analysis?"return":"analysis"),true));if(row.item)controls.append(button("ファイル追加・差し替え",()=>{d.close();actions.upload(row.item,links);}));}
 else for(const input of [title,planned,actual,url,lp])input.disabled=true;
 body.append(controls,status);
 if(row.item){
  const previews=h("div",undefined,"spr-detail-preview"),tabs=h("div",undefined,"spr-detail-actions"),content=h("section",undefined,"spr-preview-content");let request=0;
  const show=async(kind)=>{
   const seq=++request;content.replaceChildren(h("p","読み込み中…","mk-note"));
   const current=()=>d.open&&seq===request;
   try{
    if(kind==="distribution"){content.replaceChildren(h("p","配信日と公開URLを登録すると、効果分析タブで管理できます。","mk-note"));if(row.pressUrl)content.append(link("PR TIMESを開く",row.pressUrl));if(row.lpUrl)content.append(link("公開LPを開く",row.lpUrl));return;}
    if(kind==="lp"){
     content.replaceChildren();
     if(row.lpUrl)content.append(link("公開LPを開く",row.lpUrl));
     if(!links.length){if(!row.lpUrl)content.append(h("p","LPはまだ登録されていません。","mk-note"));return;}
     for(const lp of links){
      const href=(lp.uploaded?"/marketing/uploaded-lp.html?":"/marketing/lp.html?")+new URLSearchParams({pr:row.item.id,id:lp.id});
      content.append(link((lp.title||lp.slug||"LP")+"を開く",href));
     }
     if(links[0].uploaded){
      const a=await window.MarketingFileManager.getAsset(row.item.id,"html",links[0].id),res=await fetch(a.url,{credentials:"omit",cache:"no-store"});if(!res.ok)throw Error();
      const text=await res.text();if(!current())return;
      const frame=h("iframe");frame.title="LPプレビュー";window.MarketingHTMLUpload.frameHtml(frame,text);content.append(frame);
     }
     return;
    }
    if(kind==="pdf"&&p.file_assets?.pdf){
     const a=await window.MarketingFileManager.getAsset(row.item.id,"pdf"),r=await fetch(a.url,{credentials:"omit",cache:"no-store"});if(!r.ok)throw Error();
     const blob=new Blob([await r.arrayBuffer()],{type:"application/pdf"});if(!current())return;
     const u=URL.createObjectURL(blob);s.urls.push(u);const frame=h("iframe");frame.title="PDFプレビュー";frame.setAttribute("sandbox","");frame.src=u;content.replaceChildren(link("PDFを別タブで開く",u),frame);return;
    }
    if(p.file_assets?.word){
     const a=await window.MarketingFileManager.getAsset(row.item.id,"word"),r=await fetch(a.url,{credentials:"omit",cache:"no-store"});if(!r.ok)throw Error();
     const file=new File([await r.arrayBuffer()],a.file.name);if(!current())return;
     content.replaceChildren(button("元Wordをダウンロード",()=>actions.word(row.item)));
     try{const result=await window.MarketingWordImport.parseFile(file);if(current())content.append(h("pre",result.raw,"spr-preview-text"),h("p","本文の簡易プレビューです。画像・書式は元Wordで確認してください。","mk-note"));}
     catch{if(current())content.append(h("p","本文を表示できません。元Wordをダウンロードしてください。","mk-note"));}
     return;
    }
    if(row.drive){
     const frame=h("iframe");frame.title="Drive原稿プレビュー";frame.referrerPolicy="no-referrer";frame.src=row.drive.url.replace(/\/edit$/,"/preview");
     content.replaceChildren(link("Drive原本を開く",row.drive.url),h("p","表示できない場合はDrive原本を開いてください。元のGoogle閲覧権限が必要です。","mk-note"),frame);return;
    }
    if(p.file_assets?.pdf){return show("pdf");}
    const text=p.body_override||p.draft?.summary||p.draft?.story?.word||p.draft?.features?.some(x=>x.title||x.body)?actions.format(row.item):"";
    content.replaceChildren(h("pre",text||"原稿ファイルはまだ登録されていません。","spr-preview-text"));
   }catch{if(current())content.replaceChildren(h("p","プレビューを取得できませんでした。再試行してください。","mk-note"),...(row.drive?[link("原本を開く",row.drive.url)]:[]));}
  };
  tabs.append(button("Word・原稿",()=>show("word")),button("PDF",()=>show("pdf")),button("LP",()=>show("lp")));
  if(!p.file_assets?.pdf)tabs.children[1].hidden=true;
  if(canEdit)tabs.append(button("従来の原稿編集",()=>{d.close();actions.open(row.item);}));
  previews.append(tabs,content);body.append(previews);
  d.showModal();show(view);return;
 }
 d.showModal();
}
function bulk({rows,actions,onSaved}){
 const s=shell("一括更新");if(!s)return;
 const {d,body}=s;const kind=h("select");kind.setAttribute("aria-label","更新項目");
 kind.append(new Option("配信予定日","planned_on"),new Option("実際の配信日","press_date"));
 const date=h("input");date.type="date";date.setAttribute("aria-label","一括更新日");
 const clear=h("input");clear.type="checkbox";clear.onchange=()=>date.disabled=clear.checked;
 const status=h("p","","mk-note");status.setAttribute("role","status");
 body.append(h("p",rows.length+"件を更新します。原本・公開状態は変更しません。","mk-note"),label("更新項目",kind),label("指定日",date),label("日付を解除する",clear),button("一括更新する",async()=>{
  if(!clear.checked&&!date.value){status.textContent="日付を指定してください。";return;}
  if(kind.value==="press_date"&&!confirm("選択した項目の実際の配信記録を変更しますか？"))return;
  s.setBusy(true);
  try{const r=await actions.update(rows.map(target),{[kind.value]:clear.checked?null:date.value});if(!r.failed){d.close();onSaved?.();}else{status.textContent="更新 "+r.ok+"件、失敗 "+r.failed+"件。閉じて再読込してください。";}}
  catch{status.textContent="更新できませんでした。";}
  finally{s.setBusy(false);}
 },true),status);d.showModal();
}
window.MarketingPRDetails={open,bulk};
})();

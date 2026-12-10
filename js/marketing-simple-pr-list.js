// Compact PR overview. Do not confuse PR TIMES date, site date and registration date.
(function(){
"use strict";
const h=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=String(txt);return e;};
const dateOk=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const safeUrl=x=>{try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password?u.href:null;}catch{return null;}};
const prDate=item=>dateOk(item.payload?.press_record?.date)?item.payload.press_record.date:null;
const titleOf=item=>item.payload?.list_meta?.display_title||item.payload?.draft?.title||"無題";
// Drive entries are references, not imported text or proof of PR distribution.
function driveSource(item){
 const d=item?.payload?.drive_source;
 if(!d||typeof d.id!=="string"||!/^[A-Za-z0-9_-]{10,200}$/.test(d.id))return null;
 const type=d.mime==="application/vnd.google-apps.presentation"?"slides":d.mime==="application/vnd.google-apps.document"?"docs":d.mime==="application/vnd.openxmlformats-officedocument.wordprocessingml.document"?"word":null;
 if(!type)return null;
 try{
  const u=new URL(d.url);
  const kind=type==="slides"?"presentation":"document";
  if(u.origin!=="https://docs.google.com"||u.username||u.password||u.pathname!=="/"+kind+"/d/"+d.id+"/edit")return null;
  return {url:u.origin+u.pathname,type,label:type==="slides"?"Googleスライド":type==="docs"?"Googleドキュメント":"Word"};
 }catch{return null;}
}
function publicPress(value){
 const u=safeUrl(value);if(!u)return null;
 const parsed=new URL(u);return parsed.origin==="https://prtimes.jp"&&/^\/main\/html\/rd\/p\/[^/?#\s]+$/.test(parsed.pathname)?parsed.origin+parsed.pathname:null;
}
function analysisFields(date,press,lp){
 const pressUrl=publicPress(press),lpUrl=safeUrl(lp);
 return {pressUrl,lpUrl,analysis:dateOk(date)&&date<=new Date(Date.now()+9*3600000).toISOString().slice(0,10)};
}
function rows(model,archived,search,mode="all"){
 const own=(model.ready?model.items:[]).filter(i=>i.payload?.draft&&(model.fileFirst||i.payload.production?.outputs!=="lp")&&(i.payload?.list_meta?.archived===true)===archived).map(item=>{
  const date=prDate(item),planned=dateOk(item.payload?.list_meta?.planned_on)?item.payload.list_meta.planned_on:null;
  const drive=driveSource(item);
  return {key:item.id,item,drive,...analysisFields(date,item.payload.press_record?.url,item.payload.list_meta?.lp_url),title:titleOf(item),date,planned,status:date&&date<=new Date(Date.now()+9*3600000).toISOString().slice(0,10)?"配信済":planned?"配信予定":drive?(drive.type==="slides"?"参考資料":"Drive原稿"):"下書き",registered:item.status==="registered",updated:item.updatedAt||""};
 });
 const ready=new Set((model.production?.sources||[]).filter(x=>x.state==="ok").map(x=>x.key));
 const source=archived||model.fileFirst?[]:(model.production?.items||[]).filter(x=>ready.has(x.origin)&&x.sourceKind==="プレスリリース"&&(!model.site||model.site===x.biz)).map(x=>({key:x.key,title:x.title||"無題",date:null,planned:null,status:x.state?.key==="published"?"サイト公開済":x.state?.label||"未確認",source:x,updated:x.updatedAt||""}));
 const team=model.ready&&model.fileFirst&&model.teamScope==="owner"?(model.teamItems||[]).filter(i=>!!i.id&&i.archived===archived).map(i=>({key:i.id,team:true,version:i.version,drivePending:i.drivePending===true,...analysisFields(i.date,i.pressUrl,i.lpUrl),driveReference:i.driveReference===true,title:i.title||"無題",date:dateOk(i.date)?i.date:null,planned:dateOk(i.planned)?i.planned:null,status:dateOk(i.date)&&i.date<=new Date(Date.now()+9*3600000).toISOString().slice(0,10)?"配信済":dateOk(i.planned)?"配信予定":i.driveReference?"Drive資料":"下書き",registered:i.status==="registered",updated:i.updatedAt||""})):[];
 const term=String(search||"").normalize("NFKC").toLowerCase().trim();
 return [...own,...team,...source].filter(r=>archived||mode==="all"||(mode==="analysis"?r.analysis===true:r.analysis!==true)).filter(r=>r.title.normalize("NFKC").toLowerCase().includes(term)).sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))||String(b.planned||"").localeCompare(String(a.planned||""))||String(b.updated).localeCompare(String(a.updated))||a.title.localeCompare(b.title,"ja"));
}
function drivePending(r,model){return r.drivePending===true||Object.values(r.item?.payload?.file_assets||{}).some(x=>x?.drive_pending===true)||!!r.item&&lpFor(r.item,model.lpItems||[]).some(x=>(x.upload||x.draft?.upload)?.drive_pending===true);}
function lpFor(item,items){
 return items.filter(lp=>lp.pr===item.id).sort((a,b)=>Number(Boolean(b.url))-Number(Boolean(a.url))||String(b.updatedAt||"").localeCompare(String(a.updatedAt||"")));
}
const xmlEscape=s=>String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g,"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"}[c]));
// OOXML ZIP (stored entries, CRC32); generates Word from saved text, no upload.
function docx(title,body){
 const lines=String(body||"").split(/\r?\n/);if(lines[0]?.trim()===String(title).trim())lines.shift();
 const paras=[title,...lines].map(t=>'<w:p><w:r><w:t xml:space="preserve">'+xmlEscape(t)+'</w:t></w:r></w:p>').join("");
 const files=[
 ["[Content_Types].xml",'<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>'],
 ["_rels/.rels",'<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>'],
 ["word/document.xml",'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+paras+'<w:sectPr/></w:body></w:document>']
 ];
 const enc=new TextEncoder(),parts=[],central=[];let offset=0;
 const crc32=bytes=>{let c=0xffffffff;for(const b of bytes){c^=b;for(let j=0;j<8;j++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;};
 for(const [name,content] of files){
  const n=enc.encode(name),b=enc.encode(content),crc=crc32(b);
  const local=new Uint8Array(30+n.length),v=new DataView(local.buffer);v.setUint32(0,0x04034b50,true);v.setUint16(4,20,true);v.setUint16(12,33,true);v.setUint32(14,crc,true);v.setUint32(18,b.length,true);v.setUint32(22,b.length,true);v.setUint16(26,n.length,true);local.set(n,30);
  const c=new Uint8Array(46+n.length),cv=new DataView(c.buffer);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(14,33,true);cv.setUint32(16,crc,true);cv.setUint32(20,b.length,true);cv.setUint32(24,b.length,true);cv.setUint16(28,n.length,true);cv.setUint32(42,offset,true);c.set(n,46);
  parts.push(local,b);central.push(c);offset+=local.length+b.length;
 }
 const end=new Uint8Array(22),v=new DataView(end.buffer);v.setUint32(0,0x06054b50,true);v.setUint16(8,files.length,true);v.setUint16(10,files.length,true);v.setUint32(12,central.reduce((n,x)=>n+x.length,0),true);v.setUint32(16,offset,true);
 return new Blob([...parts,...central,end],{type:"application/vnd.openxmlformats-officedocument.wordprocessingml.document"});
}
function download(item,format){
 const url=URL.createObjectURL(docx(titleOf(item),format(item))),a=h("a");a.href=url;a.download=titleOf(item).replace(/[\\/:*?"<>|]/g,"_").slice(0,100)+".docx";a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function mount(root,actions){
 let model={},query="",archived=false,page=1,selected=new Set(),message="",pending=false;
 const render=m=>{model=m;draw();};
 const button=(label,fn,disabled=false,cls="of-btn sec")=>{const b=h("button",cls,label);b.type="button";b.disabled=disabled;b.onclick=fn;return b;};
 const icon=(label,text,href,click,disabled=false,word=false)=>{
  const e=h(href?"a":click?"button":"span","spr-icon"+(word?" spr-word":"")+(disabled?" unavailable":""),text);e.title=label;e.setAttribute("aria-label",label);
  if(href){e.href=href;e.target="_blank";e.rel="noopener noreferrer";}
  else if(click){e.type="button";e.onclick=click;e.disabled=disabled;}
  if(!word)e.classList.add("material-symbols-outlined");return e;
 };
 const target=r=>r.item||{team:true,id:r.key,version:r.version};
 const details=(r,view)=>window.MarketingPRDetails?.open({row:r,view,links:r.item?lpFor(r.item,model.lpItems||[]):[],actions,canEdit:!model.readOnly&&!model.busy&&!model.dirty&&!pending&&!archived,canSync:!model.readOnly&&!model.busy&&!model.dirty&&!pending,onSaved:()=>{selected.clear();draw();}});
 function draw(){
  const focused=document.activeElement?.id==="simple-pr-search";
  root.replaceChildren();
  const bar=h("div","spr-toolbar"),search=h("input","spr-search");search.id="simple-pr-search";search.type="search";search.placeholder="PRタイトルで検索";search.setAttribute("aria-label","PRタイトルで検索");search.value=query;
  search.oninput=()=>{query=search.value;page=1;selected.clear();draw();};
  bar.append(search,button(archived?"PR一覧へ戻る":"非表示のPR（"+rows(model,true,"").length+"件）",()=>{archived=!archived;page=1;selected.clear();message="";draw();}),button("再読込",()=>actions.reload(),pending||model.busy));root.append(bar);
  const rr=rows(model,archived,query,"dashboard"),pages=Math.max(1,Math.ceil(rr.length/20));page=Math.min(page,pages);
  const visible=rr.slice((page-1)*20,page*20), selectable=r=>!!r.item||(r.team&&Number.isSafeInteger(r.version)&&r.version>0&&model.teamScope==="owner"), available=rr.filter(selectable);
  const validIds=new Set(available.map(r=>r.key));for(const id of selected)if(!validIds.has(id))selected.delete(id);
  const disabled=pending||model.busy||model.dirty||model.readOnly||!model.ready;
  if(model.teamScope==="failed")root.append(h("p","mk-note","社内の他の原稿を取得できませんでした。再読込してください。"));
  if(model.teamMore)root.append(h("p","mk-note",model.teamScope==="shared"?"最新500件まで表示しています。全件ではありません。":"他の作成者の最新200件を表示しています。"));
  root.append(h("p","mk-note",(!model.checked?"社内PR原稿を取得中":!model.ready?"社内PR原稿は取得できません":rr.length+"件（取得範囲内）")+"　"+(model.lpStatus==="failed"?"LP取得失敗：未登録とは限りません。":model.lpStatus==="loading"?"関連LPを確認中。":"")));
  if(!archived){const count=rows(model,false,"","analysis").length;if(count){const go=button("効果分析へ（"+count+"件）",()=>actions.navigate?.("analytics"));root.append(go);}}
  if(!model.fileFirst&&!archived&&(model.productionError||!model.production||!(model.production.sources||[]).some(x=>x.key==="site_news"&&x.state==="ok")))root.append(h("p","mk-note","サイト原本は未取得または閲覧権限外です。"));
  if(model.dirty)root.append(h("p","mk-note","編集中の原稿を保存すると別のPRを開いたり一括変更できます。"));
  if(model.readOnly)root.append(h("p","mk-note","プレビューは読み取り専用です。"));
  root.classList.toggle("spr-has-selection",selected.size>0);
  if(selected.size){
   const tools=h("div","spr-selection-bar");tools.setAttribute("role","region");tools.setAttribute("aria-label","選択項目の一括操作");
   const chosen=available.filter(r=>selected.has(r.key));
   const change=async()=>{
    if(!chosen.length||disabled)return;
    if(!window.confirm(archived?"選択した項目を一覧に戻しますか？":"選択した項目を非表示へ移動します。元ファイルは残り、復元できます。"))return;
    pending=true;draw();
    try{const result=await actions.change(chosen.map(target),{archived:!archived});message="更新 "+result.ok+"件"+(result.failed?"／失敗 "+result.failed+"件（"+(result.reason||"再読込して確認")+"）":"");selected.clear();}
    catch{message="更新できませんでした。再読込してください。";}
    finally{pending=false;draw();}
   };
   tools.append(h("strong","spr-selection-count",selected.size+"件選択"));
   if(!archived)tools.append(button("編集",()=>details(chosen[0]),disabled||chosen.length!==1,"of-btn sec"),button("一括更新",()=>window.MarketingPRDetails?.bulk({rows:chosen,actions,onSaved:()=>{selected.clear();draw();}}),disabled,"of-btn sec"));
   tools.append(button(archived?"一覧に戻す":"非表示へ移動",change,disabled,"of-btn sec"),button("選択解除",()=>{selected.clear();draw();},pending||model.busy,"of-btn sec"));root.append(tools);
  }
  if(message){const m=h("p","mk-note",message);m.setAttribute("role","status");root.append(m);}
  if(!visible.length)root.append(h("p","mk-state",model.checked&&model.ready?"条件に一致する取得済みPRはありません。":"PRの取得状態を確認してください。"));
  else{
   const wrap=h("div","spr-scroll"),table=h("table","spr-table"),thead=h("thead"),tr=h("tr"),selectAll=h("input");selectAll.type="checkbox";selectAll.setAttribute("aria-label","このページのPRをすべて選択");
   const pageOwn=visible.filter(selectable);selectAll.disabled=!pageOwn.length||disabled;selectAll.checked=pageOwn.length>0&&pageOwn.every(r=>selected.has(r.key));selectAll.indeterminate=pageOwn.some(r=>selected.has(r.key))&&!selectAll.checked;
   selectAll.onchange=()=>{for(const r of pageOwn)selectAll.checked?selected.add(r.key):selected.delete(r.key);draw();};
   const first=h("th","spr-check");first.scope="col";first.append(selectAll);tr.append(first);
   for(const label of ["PRタイトル","PR配信日","LP","原稿","状態"]){const th=h("th","",label);th.scope="col";tr.append(th);}
   thead.append(tr);table.append(thead);const tbody=h("tbody");
   for(const r of visible){
    const row=h("tr"),c=h("td","spr-check"),t=h("td","spr-title"),d=h("td","spr-date"),l=h("td","spr-center"),w=h("td","spr-center"),st=h("td","spr-status");
    if(selected.has(r.key))row.classList.add("spr-selected");
    if(selectable(r)){
     const cb=h("input");cb.type="checkbox";cb.checked=selected.has(r.key);cb.disabled=disabled;cb.setAttribute("aria-label",r.title+"を選択");cb.onchange=()=>{cb.checked?selected.add(r.key):selected.delete(r.key);draw();};c.append(cb);
    }
    if(r.item||r.team){
     const title=button(r.title,()=>details(r),false,"spr-title-button");title.title=r.title;t.append(title);
     if(r.team)t.append(h("small","spr-muted","他の作成者・一覧管理のみ"));
     const dateText=r.date?r.date.replaceAll("-","/"):r.planned?r.planned.replaceAll("-","/")+"（予定）":r.drive||r.driveReference?"未確認":"未設定";
     const dateButton=button(dateText+" ▾",()=>details(r),false,"spr-date-button");dateButton.title="配信日を確認・編集";d.append(dateButton);
     if(r.item){
      const links=lpFor(r.item,model.lpItems||[]);
      l.append(icon(r.lpUrl?"公開LPを開く":links.length?"LPプレビュー":"LPを追加",r.lpUrl||links.length?"language":"add",r.lpUrl||null,r.lpUrl?null:()=>links.length?details(r,"lp"):actions.upload(r.item,links),!r.lpUrl&&!links.length&&disabled));
      const p=r.item.payload,draft=p.draft,hasWord=!!(p.file_assets?.word||r.drive&&r.drive.type!=="slides"||draft.story?.word||p.body_override||draft.summary||draft.features?.some(f=>f.title||f.body));
      const hasPDF=!!p.file_assets?.pdf;
      if(hasWord)w.append(icon("Word・原稿プレビュー","W",null,()=>details(r,"word"),false,true));
      if(hasPDF){const pdf=icon("PDFプレビュー","PDF",null,()=>details(r,"pdf"),false,true);pdf.classList.add("spr-pdf");w.append(pdf);}
      if(r.drive?.type==="slides"&&!hasWord&&!hasPDF)w.append(icon("参考資料を開く","slideshow",null,()=>details(r,"word")));
      if(!hasWord&&!hasPDF&&r.drive?.type!=="slides")w.append(icon("原稿を追加","add",null,()=>actions.upload(r.item,links),disabled));
      if(!archived)row.onclick=e=>{if(!e.target.closest("button,a,input,select,textarea,summary,label"))details(r);};
     }else{
      l.append(icon("関連LPは作成者が確認できます","language",null,null,true));w.append(icon("原稿は作成者が確認できます","W",null,null,true,true));
     }
    }else{
     const src=r.source;const href=typeof src.originalUrl==="string"&&src.originalUrl.startsWith("/admin-site-news.html")?src.originalUrl:safeUrl(src.publicUrl);
     if(href){const a=h("a","spr-title-button",r.title);a.href=href;a.target="_blank";a.rel="noopener noreferrer";t.append(a);}else t.append(h("span","",r.title));
     t.append(h("small","spr-muted","サイト原本"+(src.publishedOn&&src.state?.key==="published"?"／サイト掲載 "+String(src.publishedOn).slice(0,10):"")));
     d.textContent="配信日未確認";l.append(icon("関連LP未確認","language",null,null,true));w.append(icon("Word原稿未確認","W",null,null,true,true));
    }
    st.append(h("span","spr-state"+(r.status==="配信済"?" is-live":""),r.status));
    if(drivePending(r,model))st.append(button("Drive未保存",()=>details(r,"distribution"),false,"spr-drive-pending"));row.append(c,t,d,l,w,st);tbody.append(row);
   }
   table.append(tbody);wrap.append(table);root.append(wrap);
  }
  if(pages>1){const nav=h("nav","mkt-list-pagination");nav.append(button("前へ",()=>{page--;draw();},page===1),h("span","",page+" / "+pages+"ページ"),button("次へ",()=>{page++;draw();},page===pages));root.append(nav);}
  root.append(h("p","mk-note",model.fileFirst?(model.teamScope==="shared"?"社内PR共有一覧。マーケティング利用権限があるメンバーが編集できます。Drive原本は元の閲覧権限に従います。":model.teamScope==="owner"?"社内PR（本人の最新40件・他の作成者の最新200件）。他の作成者の原稿は一覧管理のみ。Drive原本は元の閲覧権限に従います。":"本人の最新40件。未配信は配信日を記録するまで表示を変えません。"):"社内PRは本人の取得範囲（最新40件）。サイト掲載日とPR TIMES配信日は別です。Wordは保存本文から生成します。"));
  if(focused)search.focus();
 }
 return {render,showHidden(){archived=true;page=1;query="";selected.clear();message="";draw();}};
}
const analysisState=new WeakMap();
function renderAnalysis(root,model,actions){
 if(!root)return;
 const st=analysisState.get(root)||{selected:new Set(),pending:false,message:""};analysisState.set(root,st);
 const rr=rows(model,false,"","analysis");
 const selectable=r=>!!r.item||(r.team&&Number.isSafeInteger(r.version)&&r.version>0&&model.teamScope==="owner");
 const available=rr.filter(selectable),validIds=new Set(available.map(r=>r.key));
 for(const id of st.selected)if(!validIds.has(id))st.selected.delete(id);
 const disabled=st.pending||model.busy||model.dirty||model.readOnly||!model.ready;
 const draw=()=>renderAnalysis(root,model,actions);
 const button=(label,fn,off=false,cls="of-btn sec")=>{const b=h("button",cls,label);b.type="button";b.onclick=fn;b.disabled=!!off;return b;};
 const open=r=>window.MarketingPRDetails?.open({row:r,view:"distribution",links:r.item?lpFor(r.item,model.lpItems||[]):[],actions,canEdit:!disabled,onSaved:()=>{st.selected.clear();}});
 root.replaceChildren();
 const heading=h("div","spr-analysis-head");
 heading.append(h("h3","","配信済みPR"),h("span","mk-note",model.ready?rr.length+"件":"取得中・未取得"),button("非表示のPR",()=>actions.showHidden?.()));root.append(heading);
 root.append(h("p","mk-note","実際の配信日を登録したPRは自動でこちらに表示します。PR TIMES・LPのURLは後から登録できます。数値は未計測です。"));
 if(!model.ready){root.append(h("p","mk-state",model.checked?"PRを取得できませんでした。":"読み込み中…"));return;}
 if(model.teamScope==="failed")root.append(h("p","mk-note","他の担当者のPRを取得できませんでした。"));
 if(model.teamMore)root.append(h("p","mk-note","取得済みの範囲を表示しています。全件ではありません。"));
 if(st.message){const msg=h("p","mk-note",st.message);msg.setAttribute("role","status");root.append(msg);}
 if(!rr.length){root.append(h("p","mk-state","配信済みPRはありません。実際の配信日を登録すると自動で移動します。"));return;}
 if(st.selected.size){
  const bar=h("div","spr-selection-bar");bar.setAttribute("role","region");bar.setAttribute("aria-label","配信済みPRの一括操作");
  const chosen=available.filter(r=>st.selected.has(r.key));
  const hide=async()=>{
   if(disabled||!chosen.length||!window.confirm("選択したPRを非表示へ移動しますか？原本・配信履歴は残ります。"))return;
   st.pending=true;draw();
   try{const result=await actions.change(chosen.map(r=>r.item||{team:true,id:r.key,version:r.version}),{archived:true});st.message="非表示 "+result.ok+"件"+(result.failed?"／失敗 "+result.failed+"件":"");}
   catch{st.message="更新できませんでした。再読込してください。";}
   finally{st.pending=false;st.selected.clear();actions.reload();}
  };
  bar.append(h("strong","spr-selection-count",st.selected.size+"件選択"),button("編集",()=>open(chosen[0]),disabled||chosen.length!==1),button("非表示へ移動",hide,disabled),button("選択解除",()=>{st.selected.clear();draw();},disabled));root.append(bar);
 }
 const wrap=h("div","spr-scroll"),table=h("table","spr-table spr-analysis-table"),head=h("thead"),hr=h("tr"),body=h("tbody");
 const selectAll=h("input");selectAll.type="checkbox";selectAll.setAttribute("aria-label","配信済みPRをすべて選択");selectAll.disabled=disabled||!available.length;selectAll.checked=available.length>0&&available.every(r=>st.selected.has(r.key));selectAll.indeterminate=available.some(r=>st.selected.has(r.key))&&!selectAll.checked;
 selectAll.onchange=()=>{for(const r of available)selectAll.checked?st.selected.add(r.key):st.selected.delete(r.key);draw();};
 const first=h("th","spr-check");first.scope="col";first.append(selectAll);hr.append(first);
 for(const label of ["PRタイトル","配信日","PR TIMES","LP","PV・反響"]){const th=h("th","",label);th.scope="col";hr.append(th);}head.append(hr);
 const a=(txt,url)=>{const link=h("a","of-btn sec",txt);link.href=url;link.target="_blank";link.rel="noopener noreferrer";return link;};
 for(const r of rr){
  const tr=h("tr"),c=h("td","spr-check"),t=h("td");
  if(st.selected.has(r.key))tr.classList.add("spr-selected");
  if(selectable(r)){const cb=h("input");cb.type="checkbox";cb.checked=st.selected.has(r.key);cb.disabled=disabled;cb.setAttribute("aria-label",r.title+"を選択");cb.onchange=()=>{cb.checked?st.selected.add(r.key):st.selected.delete(r.key);draw();};c.append(cb);}
  const btn=button(r.title,()=>open(r),false,"spr-title-button");btn.title=r.title;t.append(btn);
  const d=h("td","",r.date.replaceAll("-","/")),p=h("td"),l=h("td"),m=h("td","","未計測");
  if(drivePending(r,model))m.append(h("small","spr-drive-pending","Drive未保存"));
  p.append(r.pressUrl?a("PRを見る",r.pressUrl):button("URL未設定",()=>open(r),false,"spr-analysis-action"));
  l.append(r.lpUrl?a("LPを見る",r.lpUrl):button("URL未設定",()=>open(r),false,"spr-analysis-action"));
  tr.append(c,t,d,p,l,m);body.append(tr);
 }
 table.append(head,body);wrap.append(table);root.append(wrap);
}
window.MarketingSimplePRList={mount,rows,lpFor,docx,prDate,driveSource,renderAnalysis};
})();

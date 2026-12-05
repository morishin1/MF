// Compact PR overview. Do not confuse PR TIMES date, site date and registration date.
(function(){
"use strict";
const h=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=String(txt);return e;};
const dateOk=x=>typeof x==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(x)&&Number.isFinite(Date.parse(x))&&new Date(x).toISOString().slice(0,10)===x;
const safeUrl=x=>{try{const u=new URL(x);return u.protocol==="https:"&&!u.username&&!u.password?u.href:null;}catch{return null;}};
const prDate=item=>dateOk(item.payload?.press_record?.date)?item.payload.press_record.date:null;
const titleOf=item=>item.payload?.draft?.title||"無題";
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
function rows(model,archived,search){
 const own=(model.ready?model.items:[]).filter(i=>i.payload?.draft&&(model.fileFirst||i.payload.production?.outputs!=="lp")&&(i.payload?.list_meta?.archived===true)===archived).map(item=>{
  const date=prDate(item),planned=dateOk(item.payload?.list_meta?.planned_on)?item.payload.list_meta.planned_on:null;
  const drive=driveSource(item);
  return {key:item.id,item,drive,title:titleOf(item),date,planned,status:date?"配信済":planned?"配信予定":drive?(drive.type==="slides"?"参考資料":"Drive原稿"):"下書き",registered:item.status==="registered",updated:item.updatedAt||""};
 });
 const ready=new Set((model.production?.sources||[]).filter(x=>x.state==="ok").map(x=>x.key));
 const source=archived||model.fileFirst?[]:(model.production?.items||[]).filter(x=>ready.has(x.origin)&&x.sourceKind==="プレスリリース"&&(!model.site||model.site===x.biz)).map(x=>({key:x.key,title:x.title||"無題",date:null,planned:null,status:x.state?.key==="published"?"サイト公開済":x.state?.label||"未確認",source:x,updated:x.updatedAt||""}));
 const team=model.ready&&model.fileFirst&&model.teamScope==="owner"?(model.teamItems||[]).filter(i=>!!i.id&&i.archived===archived).map(i=>({key:i.id,team:true,version:i.version,driveReference:i.driveReference===true,title:i.title||"無題",date:dateOk(i.date)?i.date:null,planned:dateOk(i.planned)?i.planned:null,status:dateOk(i.date)?"配信済":dateOk(i.planned)?"配信予定":i.driveReference?"Drive資料":"下書き",registered:i.status==="registered",updated:i.updatedAt||""})):[];
 const term=String(search||"").normalize("NFKC").toLowerCase().trim();
 return [...own,...team,...source].filter(r=>r.title.normalize("NFKC").toLowerCase().includes(term)).sort((a,b)=>String(b.date||"").localeCompare(String(a.date||""))||String(b.planned||"").localeCompare(String(a.planned||""))||String(b.updated).localeCompare(String(a.updated))||a.title.localeCompare(b.title,"ja"));
}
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
 let model={},query="",archived=false,page=1,selected=new Set(),message="",pending=false,planDate="";
 const render=m=>{model=m;draw();};
 const button=(label,fn,disabled=false,cls="of-btn sec")=>{const b=h("button",cls,label);b.type="button";b.disabled=disabled;b.onclick=fn;return b;};
 const icon=(label,text,href,click,disabled=false,word=false)=>{
  const e=h(href?"a":click?"button":"span","spr-icon"+(word?" spr-word":"")+(disabled?" unavailable":""),text);e.title=label;e.setAttribute("aria-label",label);
  if(href){e.href=href;e.target="_blank";e.rel="noopener noreferrer";}
  else if(click){e.type="button";e.onclick=click;e.disabled=disabled;}
  if(!word)e.classList.add("material-symbols-outlined");return e;
 };
 function draw(){
  const focused=document.activeElement?.id==="simple-pr-search";
  root.replaceChildren();
  const bar=h("div","spr-toolbar"),search=h("input","spr-search");search.id="simple-pr-search";search.type="search";search.placeholder="PRタイトルで検索";search.setAttribute("aria-label","PRタイトルで検索");search.value=query;
  search.oninput=()=>{query=search.value;page=1;selected.clear();draw();};
  bar.append(search,button(archived?"PR一覧へ戻る":"非表示のPR",()=>{archived=!archived;page=1;selected.clear();message="";draw();}),button("再読込",()=>actions.reload(),pending||model.busy));root.append(bar);
  const rr=rows(model,archived,query),pages=Math.max(1,Math.ceil(rr.length/20));page=Math.min(page,pages);
  const visible=rr.slice((page-1)*20,page*20), selectable=r=>!!r.item||(r.team&&Number.isSafeInteger(r.version)&&r.version>0&&model.teamScope==="owner"), available=rr.filter(selectable);
  const validIds=new Set(available.map(r=>r.key));for(const id of selected)if(!validIds.has(id))selected.delete(id);
  const disabled=pending||model.busy||model.dirty||model.readOnly||!model.ready;
  if(model.teamScope==="failed")root.append(h("p","mk-note","社内の他の原稿を取得できませんでした。再読込してください。"));
  if(model.teamMore)root.append(h("p","mk-note","他の作成者の最新200件を表示しています。"));
  root.append(h("p","mk-note",(!model.checked?"社内PR原稿を取得中":!model.ready?"社内PR原稿は取得できません":rr.length+"件（取得範囲内）")+"　"+(model.lpStatus==="failed"?"LP取得失敗：未登録とは限りません。":model.lpStatus==="loading"?"関連LPを確認中。":"")));
  if(!model.fileFirst&&!archived&&(model.productionError||!model.production||!(model.production.sources||[]).some(x=>x.key==="site_news"&&x.state==="ok")))root.append(h("p","mk-note","サイト原本は未取得または閲覧権限外です。"));
  if(model.dirty)root.append(h("p","mk-note","編集中の原稿を保存すると別のPRを開いたり一括変更できます。"));
  if(model.readOnly)root.append(h("p","mk-note","プレビューは読み取り専用です。"));
  if(selected.size){
   const tools=h("div","spr-toolbar"),date=h("input");date.type="date";date.value=planDate;date.onchange=()=>planDate=date.value;date.setAttribute("aria-label","配信予定日");
   const change=async patch=>{
    const targets=available.filter(r=>selected.has(r.key)).map(r=>r.item||{team:true,id:r.key,version:r.version});
    if(!targets.length||disabled)return;
    if(Object.hasOwn(patch,"archived")&&!window.confirm(patch.archived?"選択した項目を一覧から削除（非表示）します。Drive原本・Word・LP・配信履歴は残り、非表示のPRから復元できます。よろしいですか？":"選択したPRを一覧に戻しますか？"))return;
    pending=true;draw();
    try{const result=await actions.change(targets,patch);message="更新 "+result.ok+"件"+(result.failed?"／失敗 "+result.failed+"件（再読込して確認）":"");selected.clear();}
    catch{message="更新できませんでした。再読込してください。";}
    finally{pending=false;draw();}
   };
   tools.append(h("strong","",selected.size+"件選択"));
   const hasTeam=available.some(r=>r.team&&selected.has(r.key));
   if(!archived&&!hasTeam)tools.append(date,button("配信予定日を更新",()=>{if(dateOk(date.value))change({planned_on:date.value});else{message="配信予定日を入力してください。";draw();}},disabled),button("予定日を解除",()=>change({planned_on:null}),disabled));
   tools.append(button(archived?"一覧に戻す":"選択した項目を削除",()=>change({archived:!archived}),disabled));root.append(tools);
  }
  if(message){const m=h("p","mk-note",message);m.setAttribute("role","status");root.append(m);}
  if(!visible.length)root.append(h("p","mk-state",model.checked&&model.ready?"条件に一致する取得済みPRはありません。":"PRの取得状態を確認してください。"));
  else{
   const wrap=h("div","spr-scroll"),table=h("table","spr-table"),thead=h("thead"),tr=h("tr"),selectAll=h("input");selectAll.type="checkbox";selectAll.setAttribute("aria-label","このページのPRをすべて選択");
   const pageOwn=visible.filter(selectable);selectAll.disabled=!pageOwn.length||disabled;selectAll.checked=pageOwn.length>0&&pageOwn.every(r=>selected.has(r.key));selectAll.indeterminate=pageOwn.some(r=>selected.has(r.key))&&!selectAll.checked;
   selectAll.onchange=()=>{for(const r of pageOwn)selectAll.checked?selected.add(r.key):selected.delete(r.key);draw();};
   const first=h("th","spr-check");first.scope="col";first.append(selectAll);tr.append(first);
   for(const label of ["PRタイトル","PR配信日","LP","Word","状態"]){const th=h("th","",label);th.scope="col";tr.append(th);}
   thead.append(tr);table.append(thead);const tbody=h("tbody");
   for(const r of visible){
    const row=h("tr"),c=h("td","spr-check"),t=h("td","spr-title"),d=h("td","spr-date"),l=h("td","spr-center"),w=h("td","spr-center"),st=h("td","spr-status");
    if(selectable(r)){
     const cb=h("input");cb.type="checkbox";cb.checked=selected.has(r.key);cb.disabled=disabled;cb.setAttribute("aria-label",r.title+"を選択");cb.onchange=()=>{cb.checked?selected.add(r.key):selected.delete(r.key);draw();};c.append(cb);
    }
    if(r.item){
     if(r.drive){const a=h("a","spr-title-button",r.title);a.href=r.drive.url;a.target="_blank";a.rel="noopener noreferrer";t.append(a,h("small","spr-muted",r.drive.label+"・Drive原本"));}
     else t.append(button(r.title,()=>actions.open(r.item),model.dirty||model.busy||pending,"spr-title-button"));
     if(r.registered&&!r.date&&!r.planned)t.append(h("small","spr-muted","社内本登録済"));
     const press=safeUrl(r.item.payload.press_record?.url);
     if(r.date&&press){const a=h("a","",r.date.replaceAll("-","/"));a.href=press;a.target="_blank";a.rel="noopener noreferrer";a.title="PR TIMESの配信ページを開く";d.append(a);}
     else d.textContent=r.date?r.date.replaceAll("-","/"):r.planned?r.planned.replaceAll("-","/")+"（予定）":r.drive?(r.drive.type==="slides"?"—":"未確認"):"未配信";
     const links=lpFor(r.item,model.lpItems||[]);
     if(links.length){
      const first=links[0],href=(first.uploaded?"/marketing/uploaded-lp.html?":"/marketing/lp.html?")+new URLSearchParams({pr:r.item.id,id:first.id});
      l.append(icon(first.url?"公開LPの管理・確認":"LP下書きを開く","language",href,null));
      if(links.length>1){const more=h("details","spr-lp-more");more.append(h("summary","",links.length+"件"));for(const lp of links){const a=h("a","",lp.title||lp.slug||"LP");a.href=safeUrl(lp.url)||(lp.uploaded?"/marketing/uploaded-lp.html?":"/marketing/lp.html?")+new URLSearchParams({pr:r.item.id,id:lp.id});a.target="_blank";a.rel="noopener noreferrer";more.append(a);}l.append(more);}
     }else if(model.fileFirst&&!disabled)l.append(icon("HTMLをアップロード","upload_file",null,()=>actions.upload(r.item,links)));
     else l.append(icon(model.lpStatus==="ok"?"LP未登録":"LP確認中・取得不可","language",null,null,true));
     const original=r.item.payload.file_assets?.word, draft=r.item.payload.draft;
     const hasWord=!!(draft.story?.word||r.item.payload.body_override||draft.summary||draft.features?.some(f=>f.title||f.body));
     if(original)w.append(icon("元Wordをダウンロード","W",null,async()=>{try{await actions.word(r.item);}catch{message="Word取得に失敗しました。";draw();}},false,true));
     else if(r.drive)w.append(icon(r.drive.label+"を開く",r.drive.type==="slides"?"slideshow":"W",r.drive.url,null,false,r.drive.type!=="slides"));
     else if(!model.fileFirst||hasWord)w.append(icon("保存原稿をWord（.docx）で出力","W",null,()=>{try{download(r.item,actions.format);}catch{message="Word出力に失敗しました。";draw();}},false,true));
     else if(!disabled)w.append(icon("Wordをアップロード","W",null,()=>actions.upload(r.item,links),false,true));
     else w.append(icon("Word未登録","W",null,null,true,true));
     if(model.fileFirst&&!archived&&!disabled)t.append(button("ファイル管理",()=>actions.upload(r.item,links),false,"spr-file-action"));
    }else if(r.team){
     t.append(h("span","spr-title-button",r.title));
     t.append(h("small","spr-muted","他の作成者・一覧管理のみ"));
     if(r.registered&&!r.date&&!r.planned)t.append(h("small","spr-muted","社内本登録済"));
     d.textContent=r.date?r.date.replaceAll("-","/"):r.planned?r.planned.replaceAll("-","/")+"（予定）":r.driveReference?"未確認":"未配信";
     l.append(icon("関連LPは作成者が確認できます","language",null,null,true));
     w.append(icon("原稿・Wordは作成者が確認できます","W",null,null,true,true));
    }else{
     const src=r.source;const href=typeof src.originalUrl==="string"&&src.originalUrl.startsWith("/admin-site-news.html")?src.originalUrl:safeUrl(src.publicUrl);
     if(href){const a=h("a","spr-title-button",r.title);a.href=href;a.target="_blank";a.rel="noopener noreferrer";t.append(a);}else t.append(h("span","",r.title));
     t.append(h("small","spr-muted","サイト原本"+(src.publishedOn&&src.state?.key==="published"?"／サイト掲載 "+String(src.publishedOn).slice(0,10):"")));
     d.textContent="配信日未確認";l.append(icon("関連LP未確認","language",null,null,true));w.append(icon("Word原稿未確認","W",null,null,true,true));
    }
    st.append(h("span","spr-state"+(r.status==="配信済"?" is-live":""),r.status));row.append(c,t,d,l,w,st);tbody.append(row);
   }
   table.append(tbody);wrap.append(table);root.append(wrap);
  }
  if(pages>1){const nav=h("nav","mkt-list-pagination");nav.append(button("前へ",()=>{page--;draw();},page===1),h("span","",page+" / "+pages+"ページ"),button("次へ",()=>{page++;draw();},page===pages));root.append(nav);}
  root.append(h("p","mk-note",model.fileFirst?(model.teamScope==="owner"?"社内PR（本人の最新40件・他の作成者の最新200件）。他の作成者の原稿は一覧管理のみ。Drive原本は元の閲覧権限に従います。":"本人の最新40件。未配信は配信日を記録するまで表示を変えません。"):"社内PRは本人の取得範囲（最新40件）。サイト掲載日とPR TIMES配信日は別です。Wordは保存本文から生成します。"));
  if(focused)search.focus();
 }
 return {render};
}
window.MarketingSimplePRList={mount,rows,lpFor,docx,prDate,driveSource};
})();

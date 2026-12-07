// Short PR TIMES editor: five small input tabs -> save -> preview -> internal registration.
// Shares 8sp's SpaceRelease formatter. Social publication belongs in the separate Distribution tab.
(function(){
"use strict";
const R=window.SpaceRelease;
if(!R)throw Error("8sp formatter not loaded");
const h=(tag,cls,text)=>{
 const e=document.createElement(tag);if(cls)e.className=cls;
 if(text!==undefined)e.textContent=String(text);
 if(["input","textarea","select","button"].includes(tag))e.disabled=state.busy;
 return e;
};
const sections=["基本情報","発表内容","開催・提供情報","会社・問い合わせ","画像・仕上げ"];
const init=()=>({
 kind:"service",title:"",subtitle:"",summary:"",background:"",features:[{title:"",body:""}],
 event_on:"",event_end_on:"",event_start:"",event_end:"",event_allday:false,
 event_time_tbd:false,event_date:"",venue:"",venue_name:"",venue_address:"",
 fee_type:"",fee_amount:"",fee_tax:"incl",partner:"",target:"",url:"",future:"",
 company:"株式会社エイト",company_kana:"",representative:"",founded:"",location:"",
 business:"",company_url:"",contact_dept:"",contact_name:"",contact_tel:"",
 contact_email:"",contact_hours:"",images:[],sections:[]
});
const state={tab:0,stage:"edit",draft:init(),bodyOverride:"",id:null,version:null,ready:false,
 readOnly:false,apiChecked:false,items:[],teamItems:[],teamScope:"",teamMore:false,busy:false,savedSignature:null,dirty:false,error:"",notice:"",
 editingBody:false,registeredAt:null};
const defaults=()=>({outputs:"both",site_id:"corp",template:"event",slug:"",cta:""});
let production=null,requestId=null;
const getProduction=()=>production||defaults();
let root;
let savedRoot, analysisRoot, onAnalysisNavigate, onSavedOpen, savedPage=1, simpleList=null, listProduction=null, listProductionError=null, listSite="", lpItems=[], lpStatus="loading", lpRequest=0;
 let listMeta=null;
let disposePublication=null;
 const Story=window.MarketingStory;
 let storyOpen=new Set();
const signature=()=>JSON.stringify({draft:state.draft,body_override:state.bodyOverride,...(production?{production}:{})});
const payload=()=>({draft:state.draft,body_override:state.bodyOverride,...(production?{production}:{}),...(listMeta?{list_meta:listMeta}:{}),media:{}});
const basePlain=()=>state.bodyOverride||(state.draft.story?.word&&Story?Story.wordText(state.draft):"")||R.buildDraft({...state.draft,images:state.draft.images.map(i=>({path:i.name,caption:i.caption}))});
const extraPlain=()=> (state.draft.sections||[]).map(s=>[s.title&&"■ "+s.title,s.body,s.imageKey&&state.draft.images.find(i=>i.key===s.imageKey)?.caption].filter(Boolean).join("\n")).filter(Boolean).join("\n\n");
const plain=()=>[basePlain(),extraPlain()].filter(Boolean).join("\n\n");
function renderBody(card){
 card.append(h("pre","mpr-preview",basePlain()));
 for(const section of state.draft.sections||[]){
  const box=h("section","mpr-body-section");
  if(section.title)box.append(h("h4","",section.title));
  if(section.body)box.append(h("pre","mpr-preview",section.body));
  const image=state.draft.images.find(i=>i.key&&i.key===section.imageKey);
  if(image)window.MarketingImagePreview?.render(box,[image],!!state.registeredAt);
  card.append(box);
 }
}
function customSections(box){
 const list=state.draft.sections||(state.draft.sections=[]);
 box.append(h("h4","","本文セクション（任意・最大20件）"));
 box.append(h("p","mpr-hint","見出し・本文を自由に追加できます。写真は『5.画像・仕上げ』で選択したものを本文に挿入できます。追加セクションは基本原稿の後に表示されます。"));
 list.forEach((section,index)=>{
  const card=h("div","mpr-feature");card.append(h("strong","","追加セクション "+(index+1)));
  const title=h("input");title.value=section.title;title.maxLength=120;title.placeholder="見出し";title.setAttribute("aria-label","追加セクション"+(index+1)+"の見出し");
  title.oninput=()=>{if(state.busy)return;section.title=title.value;dirty();};
  const body=h("textarea");body.rows=5;body.value=section.body;body.maxLength=6000;body.placeholder="本文";body.setAttribute("aria-label","追加セクション"+(index+1)+"の本文");
  body.oninput=()=>{if(state.busy)return;section.body=body.value;dirty();};
  const photo=h("select");photo.setAttribute("aria-label","追加セクション"+(index+1)+"の写真");
  const none=h("option","","写真なし");none.value="";photo.append(none);
  state.draft.images.forEach((image,n)=>{const option=h("option","",image.name);option.value=String(n);photo.append(option);});
  const current=state.draft.images.findIndex(i=>i.key&&i.key===section.imageKey);photo.value=current<0?"":String(current);
  photo.onchange=()=>{if(state.busy)return;const image=photo.value===""?null:state.draft.images[Number(photo.value)];if(image&&!image.key)image.key=crypto.randomUUID();section.imageKey=image?.key||"";dirty();};
  card.append(title,body,photo);
  card.append(action("セクションを削除","mpr-textbtn",()=>{list.splice(index,1);dirty();render();}));
  if(index>0)card.append(action("上へ","mpr-textbtn",()=>{[list[index-1],list[index]]=[list[index],list[index-1]];dirty();render();}));
  if(index<list.length-1)card.append(action("下へ","mpr-textbtn",()=>{[list[index+1],list[index]]=[list[index],list[index+1]];dirty();render();}));
  box.append(card);
 });
 if(list.length<20)box.append(action("＋ 本文セクションを追加","mpr-secondary",()=>{list.push({title:"",body:"",imageKey:""});dirty();render();}));
}
const dirty=()=>{state.dirty=true;state.notice="";state.error="";renderSavedList();};
function createInput(label,key,opts={}){
 const wrapper=h("label","mpr-field");
 const cap=h("span","",label);
 if(opts.required)cap.append(h("b","mpr-required","必須"));
 wrapper.append(cap);
 const input=h(opts.values?"select":opts.multi?"textarea":"input");
 if(opts.values){
  for(const [v,t] of opts.values){const o=h("option","",t);o.value=v;input.append(o);}
 }else if(opts.multi)input.rows=opts.rows||3;
 else input.type=opts.type||"text";
 if(opts.max)input.maxLength=opts.max;
 input.value=state.draft[key]??"";
 if(opts.placeholder)input.placeholder=opts.placeholder;
 input.oninput=()=>{state.draft[key]=input.value;if(key==="title"){const t=root?.querySelector?.(".spr-story-title input");if(t)t.value=input.value;}dirty();};
 if(opts.values)input.onchange=()=>{state.draft[key]=input.value;dirty();if(opts.dynamic)render();};
 wrapper.append(input);
 if(opts.hint)wrapper.append(h("small","",opts.hint));
 return wrapper;
}
const row=(...items)=>{const x=h("div","mpr-two");x.append(...items);return x;};
function flags(label,key){
 const lab=h("label","mpr-flag"),x=h("input");x.type="checkbox";x.checked=!!state.draft[key];
 x.onchange=()=>{state.draft[key]=x.checked;dirty();};
 lab.append(x,h("span","",label));return lab;
}
function basic(box){
 box.append(createInput("リリース種別","kind",{values:R.KINDS.map(k=>[k.value,k.label]),dynamic:true}));
 box.append(createInput("タイトル","title",{required:true,max:120,placeholder:"何を発表するのか、30〜45字が目安"}));
 box.append(createInput("サブタイトル","subtitle",{max:120,placeholder:"任意"}));
}
function features(box){
 const shell=h("div","mpr-features");
 state.draft.features.forEach((item,index)=>{
  const card=h("div","mpr-feature");
  const top=h("div","mpr-feature-head");top.append(h("strong","",String(index+1)+". ポイント"));
  if(state.draft.features.length>1){
   const remove=h("button","mpr-textbtn","削除");remove.type="button";
   remove.onclick=()=>{state.draft.features.splice(index,1);dirty();render();};top.append(remove);
  }
  const title=h("input");title.type="text";title.maxLength=120;title.value=item.title;title.placeholder="見出し";
  title.setAttribute("aria-label","特徴"+(index+1)+"の見出し");
  title.oninput=()=>{item.title=title.value;dirty();};
  const body=h("textarea");body.rows=2;body.value=item.body;body.placeholder="具体的な説明";
  body.setAttribute("aria-label","特徴"+(index+1)+"の説明");
  body.oninput=()=>{item.body=body.value;dirty();};
  card.append(top,title,body);shell.append(card);
 });
 box.append(shell);
 if(state.draft.features.length<3){
  const add=h("button","mpr-textbtn","＋ ポイントを追加");add.type="button";
  add.onclick=()=>{state.draft.features.push({title:"",body:""});dirty();render();};box.append(add);
 }
}
function content(box){
 box.append(createInput("概要・リード文","summary",{required:true,multi:true,rows:5,max:600,hint:"いつ・誰が・何を・どうするのか。200〜300字が目安"}));
 box.append(createInput("背景・目的","background",{multi:true,rows:4}));
 box.append(h("h4","","主な特徴・ポイント（最大3件）"));
 features(box);
 box.append(createInput("今後の展開","future",{multi:true,rows:3}));
 customSections(box);
}
function activity(box){
 const type=R.formOf(state.draft.kind);
 box.append(createInput(type.date||"日付","event_on",{type:"date"}));
 if(!state.draft.event_on)box.append(createInput("日付未定の場合の表記","event_date",{placeholder:"例：2027年春ごろ"}));
 if(type.end)box.append(createInput(type.end,"event_end_on",{type:"date"}));
 if(type.time){
  box.append(row(createInput("開始時刻","event_start",{type:"time"}),createInput("終了時刻","event_end",{type:"time"})));
  box.append(row(flags("終日","event_allday"),flags("時間未定","event_time_tbd")));
 }
 if(type.venue){
  box.append(createInput("会場","venue",{values:[["","未選択"],...R.VENUES.map(v=>[v.value,v.label])],dynamic:true}));
  if(state.draft.venue==="other")box.append(createInput("会場名","venue_name"));
  box.append(createInput("住所","venue_address"));
 }
 if(type.fee){
  box.append(createInput(type.fee,"fee_type",{values:[["","未設定"],["free","無料"],["paid","有料"],["invite","招待制"]],dynamic:true}));
  if(state.draft.fee_type==="paid")box.append(row(createInput("金額（円）","fee_amount",{type:"number"}),createInput("税区分","fee_tax",{values:[["incl","税込"],["excl","税別"]]})));
 }
 if(type.target)box.append(createInput("対象となる方","target"));
 if(type.partner)box.append(createInput("提携先","partner"));
 box.append(createInput(type.url||"詳細URL","url",{type:"url",placeholder:"https://"}));
}
function company(box){
 box.append(row(createInput("会社・団体名","company",{required:true}),createInput("フリガナ","company_kana")));
 box.append(row(createInput("代表者","representative"),createInput("設立","founded")));
 box.append(createInput("所在地","location"));
 box.append(createInput("事業内容","business"));
 box.append(createInput("会社URL","company_url",{type:"url",placeholder:"https://"}));
 box.append(h("h4","","本件に関するお問い合わせ"));
 box.append(row(createInput("担当部署","contact_dept"),createInput("担当者名","contact_name")));
 box.append(row(createInput("電話番号","contact_tel",{type:"tel"}),createInput("メールアドレス","contact_email",{type:"email"})));
 box.append(createInput("受付時間","contact_hours"));
 box.append(h("p","mpr-hint","電話番号またはメールアドレスのいずれかは必須です。"));
}
function images(box){
 box.append(h("p","mpr-hint","画像はJPEG/PNG/WebP/GIF、各10MB以下。現時点では画像のアップロードは未接続です。登録するのはファイル名と説明のみです。選択した画像はこの画面内でプレビューできます。先頭の画像をトップに表示します。本文への写真の挿入は『2.発表内容』の追加セクションで選べます（この画面内のプレビューのみ。公開本文には画像説明の文字だけが入ります）。"));
 const input=h("input");input.type="file";input.multiple=true;input.accept="image/jpeg,image/png,image/webp,image/gif";
 input.setAttribute("aria-label","掲載画像を選択");
 const selectedImages=state.draft.images;
 input.onchange=()=>{
  if(state.busy||state.stage!=="edit"||state.tab!==4||state.draft.images!==selectedImages)return;
  let errors=0;
  for(const f of Array.from(input.files||[])){
   if(!["image/jpeg","image/png","image/webp","image/gif"].includes(f.type)||f.size>10*1024*1024||state.draft.images.length>=10){errors++;continue;}
   const image={name:f.name,caption:"",size:f.size};
   if(window.MarketingImagePreview&&!window.MarketingImagePreview.attach(image,f)){errors++;continue;}
   state.draft.images.push(image);dirty();
  }
  if(errors)state.error="画像を追加できないものがありました（形式・枚数・容量を確認してください）。";
  render();
 };
 box.append(input);
 state.draft.images.forEach((image,i)=>{
  const r=h("div","mpr-image");
  r.append(h("small","",(i===0?"トップ画像：":"画像：")+image.name));
  const cap=h("input");cap.value=image.caption;cap.placeholder="画像の説明";cap.setAttribute("aria-label","画像"+(i+1)+"の説明");
  cap.oninput=()=>{image.caption=cap.value;dirty();};
  const del=h("button","mpr-textbtn","原稿から外す");del.type="button";del.onclick=()=>{state.draft.images.splice(i,1);for(const s of state.draft.sections||[])if(s.imageKey===image.key)s.imageKey="";dirty();render();};
  const replace=h("input");replace.type="file";replace.accept=input.accept;replace.setAttribute("aria-label","画像"+(i+1)+"を差し替え");
  replace.onchange=()=>{
   if(state.busy||state.stage!=="edit"||state.tab!==4||state.draft.images[i]!==image)return;const file=replace.files?.[0];if(!file)return;
   const next={name:file.name,caption:image.caption,size:file.size,...(image.key?{key:image.key}:{})};
   if(!window.MarketingImagePreview?.attach(next,file)){state.error="画像を差し替えできません（形式・容量を確認してください）。";render();return;}
   state.draft.images[i]=next;dirty();render();
  };
  r.append(cap,replace,del);
  if(i>0)r.append(action("トップにする","mpr-textbtn",()=>{state.draft.images.splice(i,1);state.draft.images.unshift(image);dirty();render();}));
  box.append(r);
 });
 box.append(h("p","mpr-hint","入力が終わったら『下書き保存』または『プレビューを見る』を選んでください。"));
}
const handlers=[basic,content,activity,company,images];
function check(){
 if(state.draft.story?.stale){state.error="ストーリーから原稿を作り直してください。";return false;}
 const missing=R.missing(state.draft);
 if(missing.length){state.error="入力が必要です："+missing.join("・");return false;}
 for(const k of ["url","company_url"]){
  const raw=state.draft[k];
  if(raw){
   try{const u=new URL(raw);if(u.protocol!=="https:"||u.username||u.password)throw Error();}
   catch{state.error="URLはhttps://から入力してください。";return false;}
  }
 }
 if(state.draft.fee_type==="paid"&&!(Number(state.draft.fee_amount)>0)){state.error="有料の場合は金額を入力してください。";return false;}
 if(state.draft.event_on&&state.draft.event_end_on&&state.draft.event_end_on<state.draft.event_on){state.error="終了日を開始日以降にしてください。";return false;}
 if(state.draft.images.some(x=>!x.caption)){state.error="画像の説明を入力してください。";return false;}
 state.error="";return true;
}
function onError(err){
 state.error=err?.body?.hint||err?.hint||err?.message||"保存できませんでした。";
}
async function save(){
 if(state.busy)return false;
 if(state.readOnly){state.error="確認環境では編集内容のプレビューとHTML出力ができます。";render();return false;}
 if(!state.ready||!window.API?.api){state.error="保存先が未準備です。SQL適用・マーケティング権限を確認してください。";render();return false;}
 if(state.registeredAt){state.error="本登録済みの原稿は上書きできません。";render();return false;}
 // Capture the exact request before awaiting; later edits must never become "saved".
 const requestPayload=JSON.parse(JSON.stringify(payload()));
 const requestSignature=JSON.stringify({draft:requestPayload.draft,body_override:requestPayload.body_override,...(requestPayload.production?{production:requestPayload.production}:{})});
 state.busy=true;state.error="";render();
 try{
  const data=await API.api("/api/marketing/pr-drafts",{method:"POST",body:{action:"save",id:state.id,...(!state.id&&window.crypto?.randomUUID?{requestId:requestId??=window.crypto.randomUUID()}:{}),version:state.version,payload:requestPayload}});
  rememberSaved(data.item);
  window.MarketingImagePreview?.remember(data.item.id,state.draft.images);
  state.id=data.item.id;state.version=data.item.version;state.savedSignature=requestSignature;
  state.dirty=signature()!==requestSignature;
  state.notice=state.dirty?"下書きを保存しました。保存中の変更は未保存です。":"下書きを保存しました。";
  return true;
 }catch(err){onError(err);return false;}
 finally{state.busy=false;render();}
}
async function register(){
 if(state.busy)return;
 if(!state.ready||state.readOnly||!state.id||!state.version||state.dirty||state.savedSignature!==signature()){
  state.error="本登録の前に最新の下書きを保存してください。";render();return;
 }
 if(!check()){render();return;}
 const confirmedPayload=JSON.parse(JSON.stringify(payload()));
 state.busy=true;render();
 try{
  const data=await API.api("/api/marketing/pr-drafts",{method:"POST",body:{action:"register",id:state.id,version:state.version,confirmed:true}});
  rememberSaved(data.item);
  // Show the registered original, never an editor changed while the request was pending.
  const registeredPayload=data.item.payload||confirmedPayload;
  window.MarketingImagePreview?.remember(state.id,state.draft.images);
  state.draft=JSON.parse(JSON.stringify(registeredPayload.draft));
  window.MarketingImagePreview?.restore(state.id,state.draft.images);
  state.bodyOverride=registeredPayload.body_override||"";
  state.savedSignature=signature();state.dirty=false;
  state.version=data.item.version;state.registeredAt=data.item.registeredAt;state.stage="complete";
  state.notice="社内PRとして本登録しました（PR TIMESには投稿していません）。";
 }catch(err){onError(err);}
 finally{state.busy=false;render();}
}
function openSaved(item){
 if(state.busy||!item||!item.payload?.draft)return;
 window.MarketingWordImportUI?.clear();storyOpen=new Set();
 state.draft={...init(),...JSON.parse(JSON.stringify(item.payload.draft))};
 window.MarketingImagePreview?.restore(item.id,state.draft.images);
 production=item.payload.production||null;listMeta=item.payload.list_meta||null;requestId=null;
 state.bodyOverride=item.payload.body_override||"";
 state.id=item.id;state.version=item.version;state.registeredAt=item.registeredAt;
 state.savedSignature=signature();state.dirty=false;
 state.stage=item.status==="registered"?"complete":"edit";
 state.tab=0;state.error="";state.notice="保存された原稿を開きました。";
 render();
}
async function load(){
 if(!window.API?.api){window.MarketingStatusUI?.set("pr","failed","ログインと接続を確認してください");return;}
 let issue=null;
 try{
  const data=await API.api("/api/marketing/pr-drafts");
  const items=[...(data.items||[])],seen=new Set(items.map(x=>x.id));
  let next=data.nextPage,more=data.more===true;
  // Read bounded API pages; show an explicit warning rather than a false complete count.
  for(let n=1;data.teamScope==="shared"&&more&&n<20;n++){
   if(!Number.isSafeInteger(next)||next!==n)throw Error("invalid PR page");
   const p=await API.api("/api/marketing/pr-drafts?page="+next);
   if(!p?.ready||p.teamScope!=="shared"||!Array.isArray(p.items))throw Error("PR page unavailable");
   for(const x of p.items)if(!seen.has(x.id)){seen.add(x.id);items.push(x);}
   next=p.nextPage;more=p.more===true;
  }
  state.ready=!!data?.ready;state.readOnly=data?.canSave===false;state.items=items;state.teamItems=Array.isArray(data?.teamItems)?data.teamItems:[];state.teamScope=data?.teamScope||"";state.teamMore=data?.teamMore===true||more;
   refreshLinkedLPs();
 }catch(err){
  issue=err;state.ready=false;state.teamItems=[];state.teamScope="";state.teamMore=false;
  state.notice=err?.body?.error==="not_ready"?"PR原稿の保存先が未準備です。管理者に確認してください。":"保存先の接続・権限を確認してください。";
 }finally{
  state.apiChecked=true;
  window.MarketingStatusUI?.set("pr",state.ready?"ok":issue?window.MarketingStatusUI.normalized(issue):"not_ready",state.ready?"PR原稿の読み取りができました":state.notice);
  render();
 }
}
function action(label,klass,fn,disabled=false){const b=h("button",klass,label);b.type="button";b.disabled=state.busy||disabled;b.onclick=()=>{if(!state.busy&&!disabled)return fn();};return b;}
function applyImported(fields){
 if(state.busy||state.registeredAt||state.stage!=="edit")return false;
 if(state.bodyOverride)state.bodyOverride="";
 for(const [key,value] of Object.entries(fields)){
  if(key==="production"){production={...getProduction(),...value};}
  else if(key==="features"){
   state.draft.features=value.map(x=>({title:x.title||"",body:x.body||""})).slice(0,3);
  }else if(Object.hasOwn(state.draft,key))state.draft[key]=value;
 }
 dirty();state.notice="原稿の選択内容を反映しました。確認・編集してから下書き保存してください。";
 state.tab=0;render();
 return true;
}
function renderProduction(parent){
 const card=h("section","mpr-card"),controls=h("div","mpr-import-controls"),values=getProduction();
 const select=(label,key,options)=>{
  const wrap=h("label","",label),el=h("select");el.setAttribute("aria-label",label);
  for(const [value,text] of options){const o=h("option","",text);o.value=value;el.append(o);}
  el.value=values[key];el.onchange=()=>{production={...getProduction(),[key]:el.value};dirty();render();};wrap.append(el);controls.append(wrap);
 };
 select("作成するもの","outputs",[["both","PRとLP"],["press","PRのみ"],["lp","LPのみ"]]);
 if(values.outputs!=="press"){
  select("公開先","site_id",[["corp","エイト公式サイト"],["space","EIGHT SPACE"],["enger","ENGER"],["mugen","無限道場"],["machi","AIまち"]]);
  select("デザイン","template",[["event","イベント"],["service","サービス・商品"],["career","採用・講座"]]);
  const label=h("label","","URL用ページ名"),slug=h("input");slug.value=values.slug;slug.placeholder="ai-business-event";slug.maxLength=80;
  slug.oninput=()=>{production={...getProduction(),slug:slug.value.trim()};dirty();};label.append(slug);controls.append(label);
 }
 card.append(controls);
 if(values.outputs!=="lp")card.append(action("PR原稿を確認","mpr-secondary",()=>{if(state.draft.story?.stale){state.error="ストーリーから原稿を作り直してください。";render();return;}state.stage="preview";render();}));
 if(values.outputs!=="press")card.append(action("LPを確認","mpr-secondary",async()=>{
  try{
   const {fromDraft,renderLP}=await import("./marketing-lp-template.js?v=20261203md1");
   if(state.draft.story?.stale){state.error="ストーリーから原稿を作り直してください。";render();return;}
   const draft=fromDraft(state.draft,getProduction());
   const frame=h("iframe");frame.title="LP下書きプレビュー";frame.setAttribute("sandbox","");frame.srcdoc=renderLP(draft,true);frame.style.cssText="width:100%;height:480px;border:0";
   const display=h("div");display.append(action("PC","mpr-secondary",()=>{frame.style.maxWidth="100%";}),action("スマホ","mpr-secondary",()=>{frame.style.maxWidth="390px";}),action("HTML出力","mpr-secondary",()=>{
    const url=URL.createObjectURL(new Blob([renderLP(draft,false)],{type:"text/html;charset=utf-8"}));
    const link=h("a");link.href=url;link.download="lp-draft.html";link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
   }),frame);card.querySelector(".mpr-lp-preview")?.remove();display.className="mpr-lp-preview";card.append(display);
  }catch{state.error="LPプレビューを読み込めません。";render();}
 }));
 card.append(action("選択した下書きを作成・保存","mpr-primary",createOutputs,!state.ready||state.readOnly));
 parent.append(card);
}
async function createOutputs(){
 if(state.busy)return;
 if(state.draft.story?.stale){state.error="ストーリーから原稿を作り直してください。";render();return;}
 production={...getProduction()};
 if(!state.id||state.savedSignature!==signature()){if(!await save())return;}
 if(production.outputs==="press"){state.notice="PR下書きを保存しました。";render();return;}
 const pr=state.id,site=production.site_id;
 state.busy=true;state.error="";render();
 try{
  const {fromDraft}=await import("./marketing-lp-template.js?v=20261203md1");
  const existing=await API.api("/api/marketing/lps?"+new URLSearchParams({pr,site}));
  let row=existing.item;
  if(!row){
   const result=await API.api("/api/marketing/lps",{method:"POST",body:{action:"save",version:null,pr,site,slug:production.slug||"lp-"+pr,draft:fromDraft(state.draft,production)}});
   row=result.item;
  }
  if(!row?.id)throw Error("LPの保存結果を確認できません。");
  location.assign("/marketing/lp.html?"+new URLSearchParams({pr,id:row.id}));
 }catch(e){state.error="共通原稿は保存済みです。"+(e?.body?.hint||"LPを作成できませんでした。設定を確認して同じボタンから再試行できます。");}
 finally{state.busy=false;render();}
}
function startNew(){
 if(state.busy||(state.dirty&&!window.confirm("未保存の入力を破棄して新しい原稿を作成しますか？")))return false;
 window.MarketingWordImportUI?.clear();production=null;listMeta=null;requestId=null;storyOpen=new Set();
 Object.assign(state,{tab:0,stage:"edit",draft:init(),bodyOverride:"",id:null,version:null,savedSignature:null,dirty:false,error:"",notice:"",registeredAt:null});render();return true;
}
function downloadWord(){
 if(!state.draft.title.trim()||state.draft.story?.stale){state.error="タイトルと最新の原稿を確認してください。";render();return;}
 const blob=window.MarketingSimplePRList?.docx(state.draft.title,plain());
 if(!blob){state.error="Word出力を利用できません。";render();return;}
 const url=URL.createObjectURL(blob),link=h("a");link.href=url;link.download=state.draft.title.replace(/[\\/:*?"<>|]/g,"_").slice(0,100)+".docx";link.click();setTimeout(()=>URL.revokeObjectURL(url),30000);
}
function renderStory(parent){
 if(!Story)return;
 const card=h("section","mpr-card mpr-story-card"),body=h("div","mpr-body"),head=h("h3","","ストーリー企画");
 card.append(head,body);
 body.append(h("p","mpr-hint","5段階・13項目のうち分かるものを入力し、同じ企画からWord・LPを作成します。"));
 const titleLabel=h("label","spr-story-title","企画タイトル"),title=h("input");title.maxLength=120;title.value=state.draft.title;title.placeholder="何を発表するか";title.setAttribute("aria-label","企画タイトル");
 title.oninput=()=>{state.draft.title=title.value;const basicInput=[...root.querySelectorAll(".mpr-field input")].find(x=>x.closest("label")?.querySelector("span")?.textContent?.startsWith("タイトル"));if(basicInput)basicInput.value=title.value;dirty();};titleLabel.append(title);body.append(titleLabel);
 const status=h("p","mpr-hint",state.draft.story?.stale?"企画を変更しました。原稿の作り直しが必要です。":state.draft.story?.word?"生成済み："+(state.draft.story.mode==="ai"?"AI下書き":"テンプレート原稿"):"未入力の項目は空欄で構いません。");
 const ensure=()=>state.draft.story||(state.draft.story={answers:Story.blank(),word:"",stale:true,mode:"template"});
 const answers=()=>state.draft.story?.answers||Story.blank();
 Story.groups.forEach(([label,questions],i)=>{
  const details=h("details","spr-story-group");details.open=storyOpen.has(i);
  details.ontoggle=()=>details.open?storyOpen.add(i):storyOpen.delete(i);
  const count=questions.filter(([key])=>answers()[key]?.trim()).length;
  const summary=h("summary","",String(i+1)+". "+label+"　"+count+"/"+questions.length);details.append(summary);
  questions.forEach(([key,label])=>{
   const lab=h("label","spr-story-field",label),input=h("textarea");input.rows=3;input.maxLength=600;input.value=answers()[key]||"";input.setAttribute("aria-label","ストーリー："+label);
   input.oninput=()=>{const story=ensure();story.answers[key]=input.value;story.stale=true;status.textContent="企画を変更しました。原稿の作り直しが必要です。";summary.textContent=String(i+1)+". "+Story.groups[i][0]+"　"+questions.filter(([k])=>answers()[k]?.trim()).length+"/"+questions.length;dirty();};lab.append(input);details.append(lab);
  });body.append(details);
 });
 body.append(status);
 const applyGenerated=(draft,mode)=>{
  if(!draft||!state.draft.title.trim()){state.error="企画タイトルとストーリーの入力内容を確認してください。";render();return;}
  const story=ensure();story.word=draft.word;story.stale=false;story.mode=mode;
  state.draft.summary=draft.summary;state.draft.background=draft.background;
  state.draft.features=draft.features.length?draft.features:[{title:"",body:""}];
  state.draft.future=draft.future;state.bodyOverride="";
  dirty();state.notice="Word原稿とLP用の内容を作成しました。内容を確認して保存してください。";render();
 };
 const allowReplace=()=>!(state.bodyOverride||state.draft.summary||state.draft.story?.word)||window.confirm("現在の原稿・LP用概要・特徴・今後の展開をストーリーから作り直します。よろしいですか？");
 const buttons=h("div","mpr-actions");
 buttons.append(action("Word・LP原稿を作成","mpr-primary",()=>{
   if(!state.draft.title.trim()||!Story.template(answers())){state.error="タイトルと少なくとも1つの企画項目を入力してください。";render();return;}
   if(allowReplace())applyGenerated(Story.template(answers()),"template");
 }));
 buttons.append(action("AIでブラッシュアップ","mpr-secondary",async()=>{
  if(!state.draft.title.trim()||!Story.template(answers())){state.error="タイトルと企画内容を入力してください。";render();return;}
  if(!allowReplace()||!window.confirm("入力した企画内容を設定済みAIサービスに送信して下書きを作成します。機密情報・個人情報が不要に含まれていないことを確認してください。"))return;
  const a=JSON.parse(JSON.stringify(answers()));state.busy=true;render();
  try{const r=await API.api("/api/marketing/pr-drafts",{method:"POST",body:{action:"story_generate",title:state.draft.title,answers:a,confirmed:true}});const draft=Story.sanitizeGenerated(r.draft);if(!draft)throw Error("AI原稿を確認できません。");applyGenerated(draft,"ai");}
  catch(e){onError(e);}finally{state.busy=false;render();}
 },state.readOnly||!state.ready));
 body.append(buttons);
 if(state.draft.story?.word){
  const result=h("details","spr-story-group");result.open=storyOpen.has(5);result.ontoggle=()=>result.open?storyOpen.add(5):storyOpen.delete(5);
  const text=h("textarea");text.rows=10;text.maxLength=10000;text.value=state.draft.story.word;text.setAttribute("aria-label","生成したWord本文");
  text.oninput=()=>{state.draft.story.word=text.value;dirty();};
  result.append(h("summary","","Word原稿の確認・編集"),text);body.append(result);
  body.append(action("Word出力","mpr-secondary",downloadWord,!!state.draft.story.stale));
 }
 const imports=h("details","spr-story-group");imports.append(h("summary","","企画書から13項目を抽出（AI）"));imports.open=storyOpen.has(6);imports.ontoggle=()=>imports.open?storyOpen.add(6):storyOpen.delete(6);
 const file=h("input");file.type="file";file.accept=".md,.markdown,.txt,.docx,.pdf";file.setAttribute("aria-label","ストーリー企画書ファイル");
 imports.append(h("p","mpr-hint","MD・Word・PDF・テキストに対応。PDFは2MBまで。確認後、資料をAIに送信し空欄だけに反映します。"),file);
 imports.append(action("AIで企画項目を抽出","mpr-secondary",async()=>{
  const selected=file.files?.[0];if(!selected){state.error="企画書を選択してください。";render();return;}
  if(!window.confirm("資料をAIサービスに送信して企画情報を抽出します。機密情報・個人情報が不要に含まれていないことを確認してください。"))return;
  state.busy=true;render();
  try{
   let payload;
   if(/\.pdf$/i.test(selected.name)){
    if(selected.size>2*1024*1024)throw Error("PDFは2MB以内にしてください。");
    const data=await new Promise((resolve,reject)=>{const f=new FileReader();f.onload=()=>resolve(String(f.result).split(",")[1]);f.onerror=()=>reject(Error("PDFを読み込めません。"));f.readAsDataURL(selected);});
    payload={pdfBase64:data};
   }else{
    if(selected.size>8*1024*1024)throw Error("ファイルは8MB以内にしてください。");
    const text=/\.docx$/i.test(selected.name)?(await window.MarketingWordImport.parseFile(selected)).raw:await selected.text();
    if(text.length>24000)throw Error("本文は24,000文字以内にしてください。");payload={text};
   }
   const r=await API.api("/api/marketing/pr-drafts",{method:"POST",body:{action:"story_extract",confirmed:true,...payload}});
   const extracted=Story.answers(r.answers);if(!extracted)throw Error("抽出結果を確認できません。");
   const story=ensure();for(const k of Story.keys)if(!story.answers[k]?.trim())story.answers[k]=extracted[k];
   story.stale=true;dirty();state.notice="空欄に抽出内容を反映しました。入力内容を確認してから原稿を作成してください。";
  }catch(e){onError(e);}finally{state.busy=false;render();}
 },state.readOnly||!state.ready));
 body.append(imports);
 parent.append(card);
}
function renderEditing(){
 if(state.tab===0)renderStory(root);
 const importRoot=h("div","mpr-import-mount");root.append(importRoot);
 window.MarketingWordImportUI?.mount(importRoot,{
  getDraft:()=>({...state.draft,production}),
  hasOverride:()=>!!state.bodyOverride,
  canApply:()=>!state.busy&&!state.registeredAt&&state.stage==="edit",
  apply:applyImported
 });
 renderProduction(root);
 const tabs=h("div","mpr-tabs");tabs.setAttribute("role","tablist");tabs.setAttribute("aria-label","PR入力の項目");
 sections.forEach((label,i)=>{
  const tab=action((i+1)+". "+label,"mpr-tab"+(state.tab===i?" active":""),()=>{state.tab=i;render();});
  tab.setAttribute("role","tab");tab.setAttribute("aria-selected",String(state.tab===i));
  tabs.append(tab);
 });
 root.append(tabs);
 const card=h("section","mpr-card");card.append(h("h3","",sections[state.tab]));
 const content=h("div","mpr-body");handlers[state.tab](content);card.append(content);root.append(card);
 const actions=h("div","mpr-actions");
 actions.append(action("前へ","mpr-secondary",()=>{state.tab=Math.max(0,state.tab-1);render();},state.tab===0));
 if(state.tab<sections.length-1){
  actions.append(action("次へ： "+sections[state.tab+1],"mpr-primary",()=>{state.tab++;render();}));
 }else{
  actions.append(action(state.busy?"保存中…":"下書き保存","mpr-secondary",()=>save(),state.busy||!state.ready||state.readOnly));
  actions.append(action("プレビューを見る","mpr-primary",()=>{if(check()){state.stage="preview";render();}else render();},state.busy));
 }
 root.append(actions);
}
function preview(){
 const card=h("section","mpr-card");
 card.append(h("h3","","PR TIMES掲載用の原稿プレビュー"));
 card.append(h("p","mpr-hint","入力内容から生成した掲載用文章です。ここでOKなら社内の本登録に進みます。"));
 window.MarketingImagePreview?.render(card,state.draft.images,!!state.registeredAt);
 renderBody(card);
 const tools=h("div","mpr-tools");
 tools.append(action("入力画面へ戻る","mpr-secondary",()=>{state.stage="edit";render();}),action("Word出力","mpr-secondary",downloadWord,!!state.draft.story?.stale));
 if(window.navigator?.clipboard?.writeText){
  tools.append(action("本文をコピー","mpr-secondary",async()=>{try{await navigator.clipboard.writeText(plain());state.notice="本文をコピーしました。";}catch{state.error="コピーできませんでした。";}render();}));
 }
 card.append(tools);
 const status=h("p","mpr-save-state",
  state.registeredAt?"社内登録済み":
  !state.ready?"保存先未接続：プレビューのみ利用できます。":
  state.savedSignature===signature()&&!state.dirty?"下書き保存済み":"未保存のプレビュー");
 card.append(status);
 if(state.ready&&!state.readOnly&&!state.registeredAt){
  const actions=h("div","mpr-actions");
  actions.append(action(state.busy?"保存中…":"下書き保存","mpr-secondary",()=>save(),state.busy));
  if(production?.outputs!=="lp")actions.append(action("内容を確認して本登録","mpr-primary",()=>register(),
   state.busy||!state.id||state.dirty||state.savedSignature!==signature()));
  card.append(actions);
  if(!state.id||state.dirty)card.append(h("p","mpr-hint","先に下書きを保存すると本登録ボタンが有効になります。"));
 }else{
  card.append(h("p","mpr-hint",state.readOnly?"確認環境では社内保存・本登録を行えません。":"本登録には社内保存機能の準備が必要です。公開やSNS投稿は行われません。"));
 }
 root.append(card);
}
function complete(){
 const card=h("section","mpr-card");
 card.append(h("h3","","社内PRの本登録"));
 card.append(h("p","mpr-success","社内のPR原稿として本登録しました。"));
 card.append(h("p","mpr-hint","この社内本登録だけでは、PR TIMESへの掲載・サイト公開・SNS投稿・ブラストメール送信は行われません。自社サイトへの公開状態は下の欄で確認してください。"));
 const record=state.items.find(x=>x.id===state.id)?.payload?.press_record;
 const external=h("details");external.append(h("summary","",record?"PR TIMES掲載済み："+record.date:"PR TIMESの掲載結果を記録"));
 const url=h("input"),date=h("input");url.type="url";date.type="date";url.value=record?.url||"";date.value=record?.date||"";
 const u=h("label","","掲載URL"),d=h("label","","配信日");u.append(url);d.append(date);
 external.append(u,d,action("掲載結果を保存","mpr-secondary",async()=>{
  state.busy=true;render();
  try{const saved=await API.api("/api/marketing/pr-drafts",{method:"POST",body:{action:"record_press",id:state.id,version:state.version,url:url.value,date:date.value}});
   rememberSaved(saved.item);state.version=saved.item.version;state.notice="PR TIMESの掲載結果を保存しました。";
  }catch(e){onError(e);}finally{state.busy=false;render();}
 },state.readOnly));
 card.append(external);
 window.MarketingImagePreview?.render(card,state.draft.images,!!state.registeredAt);
 renderBody(card);
 card.append(action("Word出力","mpr-secondary",downloadWord),action("新しいPRを作成","mpr-primary",startNew));
 root.append(card);
 if(window.MarketingSitePublication?.mount){
  const publication=h("section");root.append(publication);
  disposePublication=window.MarketingSitePublication.mount(publication,{id:state.id,version:state.version});
 }
}
function rememberSaved(item){
 const i=state.items.findIndex(x=>x.id===item.id);
 if(i<0)state.items.unshift(item);else state.items[i]=item;
}
async function refreshLinkedLPs(){
 if(!window.MarketingSimplePRList)return;
 const request=++lpRequest,ids=state.items.map(x=>x.id).filter(Boolean);
 lpItems=[];lpStatus=ids.length?"loading":"ok";renderSavedList();
 if(!ids.length)return;
 try{
  const collected=[];
  for(let i=0;i<ids.length;i+=40){
   const r=await API.api("/api/marketing/lps?"+new URLSearchParams({prIds:ids.slice(i,i+40).join(",")}));
   if(request!==lpRequest)return;
   if(!Array.isArray(r?.items))throw Error("LP取得不可");
   collected.push(...r.items);
  }
  lpItems=collected;lpStatus="ok";
 }catch(e){if(request!==lpRequest)return;lpStatus="failed";}
 renderSavedList();
}
async function changeListMetadata(items,patch){
 if(state.busy||state.dirty||state.readOnly||!state.ready)return {ok:0,failed:items.length};
 state.busy=true;renderSavedList();
 let ok=0,failed=0,reason="";
 try{
  for(const item of items){
   try{
    if(item.team){
     if(state.teamScope!=="owner"||typeof patch.archived!=="boolean"||Object.hasOwn(patch,"planned_on"))throw Error("操作権限なし");
     const result=await API.api("/api/marketing/pr-drafts",{method:"POST",body:{action:"archive_team",id:item.id,version:item.version,archived:patch.archived}});
     if(!result?.teamItem)throw Error("保存結果なし");
     state.teamItems=state.teamItems.map(x=>x.id===item.id?result.teamItem:x);ok++;continue;
    }
    const result=await API.api("/api/marketing/pr-drafts",{method:"POST",body:{action:"list_metadata",id:item.id,version:item.version,...patch}});
    if(!result?.item)throw Error("保存結果なし");
    rememberSaved(result.item);
    if(state.id===item.id){state.version=result.item.version;listMeta=result.item.payload.list_meta||null;}
    ok++;
   }catch(e){failed++;if(e?.body?.hint)reason=e.body.hint;}
  }
 }finally{state.busy=false;render();}
 return {ok,failed,reason};
}
async function updateDashboard(items,patch){
 if(state.busy||state.dirty||state.readOnly||!state.ready)return {ok:0,failed:items.length};
 state.busy=true;renderSavedList();
 let ok=0,failed=0,reason="";
 try{
  for(const item of items){
   try{
    const r=await API.api("/api/marketing/pr-drafts",{method:"POST",body:{action:"dashboard_metadata",id:item.id,version:item.version,patch,confirmed:true}});
    if(r.item){
     rememberSaved(r.item);
     if(state.id===item.id){state.version=r.item.version;listMeta=r.item.payload.list_meta||null;}
    }else if(r.teamItem)state.teamItems=state.teamItems.map(x=>x.id===item.id?r.teamItem:x);
    else throw Error("保存結果なし");
    ok++;
   }catch(e){failed++;reason=e?.body?.hint||e?.hint||"";}
  }
 }finally{state.busy=false;render();}
 return {ok,failed,reason};
}
function renderSavedList(){
 if(!savedRoot)return;
 if(window.MarketingSimplePRList){
  const manager=window.MarketingFileManager;
  const canUpload=state.apiChecked&&state.ready&&!state.readOnly&&!state.busy&&!state.dirty;
  const openUpload=(item=null,links=[])=>{if(canUpload)manager?.open({item,links,onSaved:()=>{if(item?.id===state.id){state.id=null;state.version=null;state.savedSignature=null;state.dirty=false;startNew();}load();}});};
  for(const id of ["marketing-upload-top","marketing-upload-lp"]){const b=document.getElementById(id);if(b){b.disabled=!canUpload||!manager;b.onclick=()=>openUpload();}}
  const listActions={
   navigate:step=>onAnalysisNavigate?.(step),
   showHidden:()=>{onAnalysisNavigate?.("list");simpleList?.showHidden?.();},
   open:item=>{if(state.busy||state.dirty)return;openSaved(item);onSavedOpen?.();},
   reload:()=>load(),change:changeListMetadata,update:updateDashboard,
   upload:(item,links)=>{if(state.ready&&!state.readOnly&&!state.busy&&!state.dirty)window.MarketingFileManager?.open({item,links,onSaved:()=>{if(item?.id===state.id){state.id=null;state.version=null;state.savedSignature=null;state.dirty=false;startNew();}load();}});},
   word:item=>window.MarketingFileManager?.downloadWord(item),
   format:item=>{
    const d=item.payload.draft;
    const text=item.payload.body_override||(d.story?.word&&Story?Story.wordText(d):"")||R.buildDraft({...d,images:(d.images||[]).map(i=>({path:i.name,caption:i.caption}))});
    const extras=(d.sections||[]).map(v=>[v.title&&"■ "+v.title,v.body,(d.images||[]).find(i=>i.key===v.imageKey)?.caption].filter(Boolean).join("\n")).filter(Boolean);
    return [text,...extras].filter(Boolean).join("\n\n");
   }
  };
  simpleList ||= window.MarketingSimplePRList.mount(savedRoot,listActions);
  const model={items:state.items,teamItems:state.teamItems,teamScope:state.teamScope,teamMore:state.teamMore,ready:state.ready,checked:state.apiChecked,busy:state.busy,dirty:state.dirty,readOnly:state.readOnly,lpItems,lpStatus,production:listProduction,productionError:listProductionError,site:listSite,fileFirst:!!manager};
  simpleList.render(model);window.MarketingSimplePRList.renderAnalysis?.(analysisRoot,model,listActions);
  return;
 }
 savedRoot.replaceChildren();
 savedRoot.append(h("h3","","社内PR原稿"),h("p","mk-note","PR TIMES向けの下書き・社内本登録です。外部公開済みを意味しません。下のサイト・媒体・担当の絞り込みとは別の一覧です。"));
 if(!state.apiChecked){savedRoot.append(h("p","mk-state","PR原稿を読み込み中…"));return;}
 if(!state.ready){savedRoot.append(h("p","mk-state","PR原稿を取得できません。接続・権限を確認してください（0件ではありません）。"));}
 else {
  const pages=Math.max(1,Math.ceil(state.items.length/20));savedPage=Math.min(savedPage,pages);
  savedRoot.append(h("p","mk-note",`取得済み ${state.items.length}件`));
  if(!state.items.length)savedRoot.append(h("p","mk-state","保存された社内PR原稿はありません。"));
  for(const item of state.items.slice((savedPage-1)*20,savedPage*20)){
   const row=h("article","mk-item"),head=h("div","mk-body");
   const icon=h("span","material-symbols-outlined","campaign");icon.setAttribute("aria-hidden","true");
   head.append(icon,h("b","",item.payload?.draft?.title||"無題"),h("p","mk-note",item.status==="registered"?"社内本登録済み（外部公開は別途確認）":item.status==="draft"?(item.payload?.production?.outputs==="lp"?"LP専用の共通原稿":"下書き"):"状態未確認"));
   head.append(action("原稿を開く","of-btn sec",()=>{if(state.dirty||state.busy)return;openSaved(item);onSavedOpen?.();},state.dirty||!item.payload?.draft));
   row.append(head);savedRoot.append(row);
  }
  if(state.dirty)savedRoot.append(h("p","mk-note","編集中のPRを保存すると、別の原稿を開けます。"));
  if(pages>1){const nav=h("nav","mkt-list-pagination");nav.setAttribute("aria-label","社内PR原稿のページ");
   nav.append(action("前へ","of-btn sec",()=>{savedPage--;renderSavedList();},savedPage===1),h("span","",`${savedPage} / ${pages}ページ`),action("次へ","of-btn sec",()=>{savedPage++;renderSavedList();},savedPage===pages));savedRoot.append(nav);}
 }
 savedRoot.append(action("PR原稿を再読込","of-btn sec",()=>load()));
}
function render(){
 window.MarketingImagePreview?.current(state.draft.images);
 renderSavedList();
 if(!root)return;
 if(disposePublication){disposePublication();disposePublication=null;}
 root.replaceChildren();
 const head=h("div","mpr-head");
 const left=h("div");left.append(h("h2","",production?.outputs==="lp"?"LP用の共通原稿を作成":"PR TIMES用の原稿を作成"));
 left.append(h("p","","項目ごとに入力し、最後にプレビューで確認して社内本登録へ。"));
 head.append(left);root.append(head);
 if(state.apiChecked){
  const bar=h("div","mpr-draft-bar");
  bar.append(h("span","",state.readOnly?"確認環境：編集・プレビュー・HTML出力を利用できます（社内保存・公開は停止中）":state.ready?"社内保存に接続済み":"社内保存は準備中（プレビューは利用できます）"));
  if(state.ready&&state.items.length){
   const select=h("select");select.setAttribute("aria-label","保存されたPRを開く");
   const o=h("option","","過去の下書きを開く");o.value="";select.append(o);
   for(const item of state.items){
    const label=(item.payload?.draft?.title||"無題")+"（"+(item.status==="registered"?"本登録済":"下書き")+"）";
    const opt=h("option","",label);opt.value=item.id;select.append(opt);
   }
   select.onchange=()=>{const item=state.items.find(x=>x.id===select.value);if(item)openSaved(item);};
   bar.append(select);
  }
  root.append(bar);
 }
 if(state.stage==="edit")renderEditing();
 else if(state.stage==="preview")preview();
 else complete();
 if(state.notice)root.append(h("p","mpr-notice",state.notice));
 if(state.error)root.append(h("p","mpr-error",state.error));
 root.append(h("p","mpr-footnote","『本登録』は社内PR原稿の登録です。PR TIMESへの入稿・SNSへの投稿・画像アップロードとは別です。"));
}
window.MarketingHandoffComposer={
 startNew,
 openFileUpload(title=""){
  if(!state.apiChecked||!state.ready||state.readOnly||state.busy||state.dirty||!window.MarketingFileManager)return false;
  window.MarketingFileManager.open({prefillTitle:title,onSaved:()=>load()});return true;
 },
 mount(el){root=el;render();load();},
 mountSavedList(el,onOpen){savedRoot=el;onSavedOpen=onOpen;simpleList=null;renderSavedList();},
 mountAnalysis(el,navigate){analysisRoot=el;onAnalysisNavigate=navigate;renderSavedList();},
  setProduction(value,error,site){listProduction=value;listProductionError=error;listSite=site||"";renderSavedList();},
 reload(){if(!state.busy)return load();},
 snapshot(){return {tab:state.tab,stage:state.stage,id:state.id,version:state.version,ready:state.ready};},
 buildDraft:plain,missing:()=>R.missing(state.draft),
 // Only for synthetic UI tests, not a service action.
 __test:{check}
};
})();

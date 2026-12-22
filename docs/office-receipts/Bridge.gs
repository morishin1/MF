// Standalone web app. Only signed POST requests from the Office server are accepted.
// No onOpen/onEdit, clock triggers or changes to the sheet's sharing settings.
function authorizeOffice(){
  checkAccount_();
  const store=privateStore_();
  target_();
  SpreadsheetApp.openById(FORM).getSheetByName('フォームの回答 1').getSheetId();
  return Boolean(store.tab);
}
function reply_(data){
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}
function authenticate_(text,key,now){
  if(!/^[a-f0-9]{64}$/.test(key||'')||!text||text.length>2400)throw Error('denied');
  const {payload,sig}=JSON.parse(text);
  if(typeof payload!=='string'||typeof sig!=='string'||!/^[a-f0-9]{64}$/.test(sig))throw Error('denied');
  const expected=Utilities.computeHmacSha256Signature(payload,key,Utilities.Charset.UTF_8)
    .map(n=>(n&255).toString(16).padStart(2,'0')).join('');
  let diff=0;
  for(let i=0;i<64;i++)diff|=sig.charCodeAt(i)^expected.charCodeAt(i);
  if(diff!==0)throw Error('denied');
  const cmd=JSON.parse(payload);
  if(!Number.isFinite(cmd.ts)||Math.abs(now-cmd.ts)>90000||!/^[a-f0-9-]{36}$/.test(cmd.nonce)||
    !/^[a-f0-9-]{36}$/.test(cmd.actor)||!/^20\d\d-(0[1-9]|1[012])$/.test(cmd.month)||
    !['read','start','next','review','close'].includes(cmd.action))throw Error('denied');
  return cmd;
}
function doPost(e){
  const props=PropertiesService.getScriptProperties();
  let cmd;
  try{cmd=authenticate_(e.postData.contents,props.getProperty('OFFICE_RECEIPT_KEY'),Date.now())}
  catch(_){return reply_({error:'denied'})}
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(1500))return reply_({error:'busy'});
  try{
    const now=Date.now(),key='seen.'+cmd.nonce;
    if(props.getProperty(key)||Math.abs(now-cmd.ts)>90000)return reply_({error:'denied'});
    props.setProperty(key,String(now));
    const entries=props.getProperties();
    Object.keys(entries).filter(k=>k.startsWith('seen.')&&Number(entries[k])<now-190000)
      .forEach(k=>props.deleteProperty(k));
    if(Session.getEffectiveUser().getEmail().toLowerCase()!==OWNER)throw Error('denied');
    return reply_(execute_(cmd,now));
  }catch(err){
    return reply_({error:['stale','incomplete','missing_tab','format','full'].includes(err.message)?err.message:'failed'});
  }finally{try{SpreadsheetApp.flush()}finally{lock.releaseLock()}}
}
function stateFor_(book,month){
  const sheet=book.getSheetByName('GW_'+month);
  if(!sheet)return {month,version:'',pending:false,rows:[]};
  const values=sheet.getDataRange().getValues();
  const meta=JSON.parse(values[0][0]);
  if(meta.month!==month||values.length<1+meta.size)throw Error('format');
  return {...meta,rows:values.slice(1,1+meta.size).map(r=>JSON.parse(r[0]))};
}
function saveState_(book,s,cmd){
  const {rows,...meta}=s;
  const name='GW_'+s.month;
  const tab=book.getSheetByName(name)||book.insertSheet(name);
  const cells=[[JSON.stringify({...meta,size:rows.length})],...rows.map(r=>[JSON.stringify(r)])];
  const last=tab.getLastRow();
  while(cells.length<last)cells.push(['']);
  if(cells.length>tab.getMaxRows())tab.insertRowsAfter(tab.getMaxRows(),cells.length-tab.getMaxRows());
  tab.getRange(1,1,cells.length,1).setValues(cells);
  if(!tab.isSheetHidden())tab.hideSheet();
  const log=book.getSheetByName('GW確認記録')||book.insertSheet('GW確認記録');
  if(!log.getLastRow()){
    log.appendRow(['日時','支払月','操作','担当者','担当者ID','項目ID','結果','更新ID']);
    log.setFrozenRows(1);
  }
  log.appendRow([stamp_(new Date(),'yyyy/MM/dd HH:mm:ss'),s.month,cmd.action,safe_(cmd.name),cmd.actor,cmd.row||'',cmd.decision||'',s.version]);
  SpreadsheetApp.flush();
}
function review_(state,cmd,date){
  if(state.pending||state.closedAt||!state.scannedAt)throw Error('stale');
  if(cmd.action==='review'){
    const row=state.rows.find(r=>r.id===cmd.row);
    if(!row||!['ok','none','waiting',''].includes(cmd.decision))throw Error('stale');
    Object.assign(row,{decision:cmd.decision,by:cmd.name,at:date});
  }else{
    if(!state.rows.length||state.rows.some(r=>!['ok','none'].includes(r.decision)))throw Error('incomplete');
    state.closedBy=cmd.name;state.closedAt=date;
  }
}
function writeSummary_(sheet,period,data){
  const range=sheet.getRange('A5:G1204'),existing=range.getValues(),formulas=range.getFormulas();
  const replace=[],free=[];
  existing.forEach((r,i)=>{
    if(formulas[i].some(Boolean))return;
    if(r.every(v=>v===''))free.push(i);
    else if(ym_(r[0])===period){
      if(!['Gmail','BPフォーム'].includes(r[2])||!Number.isInteger(r[3]))throw Error('format');
      replace.push(i);
    }
  });
  if(data.length>replace.length+free.length)throw Error('full');
  const today=stamp_(new Date()),first=new Date(period+'-01T00:00:00+09:00');
  const slots=replace.concat(free.slice(0,Math.max(0,data.length-replace.length))).sort((a,b)=>a-b);
  const out=data.map(r=>[first,...r,today].map(v=>typeof v==='string'?safe_(v):v));
  while(out.length<slots.length)out.push(['','','','','','','']);
  // Write only this month's rows and newly occupied blank cells.
  for(let i=0,j;i<slots.length;i=j){
    j=i+1;
    while(j<slots.length&&slots[j]===slots[j-1]+1)j++;
    sheet.getRange(5+slots[i],1,j-i,7).setValues(out.slice(i,j));
  }
  sheet.getRange('B1').setValue('手動照合 '+period+' '+stamp_(new Date(),'MM/dd HH:mm'));
}
function execute_(cmd,start){
  const period=cmd.month;
  const store=privateStore_(), privateBook=store.tab.getParent();
  const state=stateFor_(privateBook,period);
  if(cmd.action==='read')return state;
  if(cmd.version!==state.version)throw Error('stale');
  if(cmd.action==='review'||cmd.action==='close'){
    review_(state,cmd,new Date().toISOString());
  }else{
    if((cmd.action==='next')!==state.pending)throw Error('stale');
    const shared=target_(),book=shared.getParent();
    const current=monthRows_(book,period),prev=monthRows_(book,shift_(period,-1));
    if(cmd.action==='start'){
      state.cutoff=start;
      state.pending=true;
      state.closedAt='';state.closedBy='';
    }
    checkAccount_();
    store.labelId=((Gmail.Users.Labels.list('me').labels||[]).find(l=>l.name==='請求書')||{}).id;
    if(import_(store,period,start,state.cutoff)){
      SpreadsheetApp.flush();
      const bp=SpreadsheetApp.openById(FORM).getSheetByName('フォームの回答 1');
      if(!bp||bp.getSheetId()!==BP_TAB||!bp.getRange('C1').getDisplayValue().includes('請求対象月'))throw Error('format');
      const forms=bp.getRange(2,1,Math.max(1,bp.getLastRow()-1),5).getValues();
      const ledger=store.tab.getDataRange().getValues().slice(1);
      const result=reconcile_(period,current,prev,shared.getRange('I5:L304').getValues(),ledger,forms,state.rows,stamp_(new Date(),'yyyy-MM-dd'));
      if(result.rows.length>2000)throw Error('full');
      writeSummary_(shared,period,result.summaries);
      state.rows=result.rows;
      state.pending=false;
      state.scannedBy=cmd.name;
      state.scannedAt=new Date().toISOString();
    }
  }
  state.version=Utilities.getUuid();
  saveState_(privateBook,state,cmd);
  return state;
}

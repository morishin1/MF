function checkAccount_(){
  if(Session.getEffectiveUser().getEmail().toLowerCase()!==OWNER || Gmail.Users.getProfile('me').emailAddress.toLowerCase()!==OWNER)
    throw Error('keiei の Google アカウントで実行してください。');
}
function target_(){
  const sh=SpreadsheetApp.openById(BOOK).getSheetByName('請求書受信一覧');
  if(!sh || sh.getSheetId()!==RECEIPT_TAB || sh.getRange('A4:G4').getDisplayValues()[0].join('|')!=='支払月|支払先・資料名|受信経路|候補数|照合結果|金額比較|更新日')throw Error('照合先が変更されています。');
  return sh;
}
function stamp_(d,fmt){return Utilities.formatDate(d,ZONE,fmt||'yyyy/MM/dd')}
function shift_(ym,offset){
  const [y,m]=ym.split('-').map(Number);
  return new Date(Date.UTC(y,m-1+offset,1)).toISOString().slice(0,7);
}
function ym_(value){
  if(value instanceof Date)return stamp_(value,'yyyy-MM');
  const v=String(value).match(/^(\d{4})[\/年.-](\d{1,2})/);
  return v && +v[2]>=1 && +v[2]<=12?v[1]+'-'+v[2].padStart(2,'0'):'';
}
function safe_(s){return /^[\s]*[=+@-]/.test(String(s))?"'"+s:String(s)}
function own_(id){
  const f=Drive.Files.get(id,{fields:'id,trashed,permissions(type,role,emailAddress)'});
  if(f.trashed||!f.permissions||f.permissions.length!==1||f.permissions[0].role!=='owner'||String(f.permissions[0].emailAddress).toLowerCase()!==OWNER)
    throw Error('保存先の所有者または限定公開設定を確認してください。');
  return id;
}
function asset_(key,name,type,parent){
  const props=PropertiesService.getUserProperties();
  let id=props.getProperty(key);
  if(!id){
    const meta={name,mimeType:'application/vnd.google-apps.'+type};
    if(parent)meta.parents=[parent];
    id=Drive.Files.create(meta).id;
    props.setProperty(key,id);
  }
  return own_(id);
}
function privateStore_(){
  const root=asset_('root','受取請求書｜経営用（非公開）','folder');
  const id=asset_('ledger','請求書明細｜経営用（非公開）','spreadsheet',root);
  const ss=SpreadsheetApp.openById(id);
  const tab=ss.getSheetByName('受信明細')||ss.getSheets()[0];
  if(!tab.getLastRow()){
    ss.setSpreadsheetTimeZone(ZONE);
    tab.setName('受信明細');tab.getRange(1,1,1,COLS.length).setValues([COLS]).setFontWeight('bold').setBackground('#deeee9');
    tab.setFrozenRows(1);tab.setColumnWidths(1,COLS.length,160);tab.setColumnWidth(2,310);tab.setColumnWidth(7,370);
    tab.getRange('D2:D').setDataValidation(SpreadsheetApp.newDataValidation().requireValueInList(['要確認','確認済','除外'],true).build());
    tab.getRange('A2:A').setNumberFormat('@');
    tab.hideColumns(12,2);
  }
  if(tab.getRange(1,1,1,COLS.length).getDisplayValues()[0].join('|')!==COLS.join('|'))throw Error('非公開台帳の見出しを確認してください。');
  return {root,tab};
}
function mailBytes_(v){
  if(typeof v!=='string'){
    const arr=Array.from(v||[]);
    if(arr.length && arr.every(Number.isInteger))return arr.map(x=>x>127?x-256:x);
    throw Error('メールのバイナリ形式を確認してください。');
  }
  if(/^-?\d+(,-?\d+)+$/.test(v))return v.split(',').map(Number);
  const raw=v.replace(/\s+/g,'').replace(/-/g,'+').replace(/_/g,'/').replace(/=+$/,'');
  return Utilities.base64Decode(raw+'='.repeat((4-raw.length%4)%4));
}
function unpack_(part,out){
  const pdf=/\.pdf$/i.test(part.filename||'') || part.mimeType==='application/pdf';
  if(pdf)out.pdf.push(part);
  if(part.mimeType==='text/plain' && part.body && part.body.data && !part.filename)
    try{out.text+=Utilities.newBlob(mailBytes_(part.body.data)).getDataAsString().slice(0,14000)}catch(err){out.plainError=true}
  (part.parts||[]).forEach(p=>unpack_(p,out));
  return out;
}
function facts_(text){
  const t=text.normalize('NFKC').replace(/[,，]/g,'');
  const amt=t.match(/(?:ご?請求(?:金額|合計|額)|お支払(?:い)?金額|合計金額|amount due)[\s:￥¥]*(\d{1,11})(?!\d)/i);
  const d=t.match(/(?:お?支払(?:い)?期限|お?振込期限|支払期日|due date)[\s:]*(20\d\d)[年\/.-](\d{1,2})[月\/.-](\d{1,2})/i);
  const no=t.match(/(?:請求書?(?:番号|No\.?)|Invoice\s*(?:No\.?|#))[\s:]*([A-Z0-9][A-Z0-9_\/-]{2,60})/i);
  const date=d?d[1]+'-'+d[2].padStart(2,'0')+'-'+d[3].padStart(2,'0'):'';
  const due=date && !isNaN(Date.parse(date)) && new Date(date).toISOString().slice(0,10)===date?date:'';
  return {amount:amt?+amt[1]:'',due,num:no?no[1]:''};
}
function ocr_(blob,folder){
  let tmp;
  try{
    tmp=Drive.Files.create({name:'請求書読取用',parents:[folder],mimeType:'application/vnd.google-apps.document'},blob,{ocrLanguage:'ja',fields:'id'});
    const doc=Docs.Documents.get(tmp.id);
    return doc.body.content.map(p=>p.paragraph?p.paragraph.elements.map(s=>s.textRun?s.textRun.content:'').join(''):'').join('\n');
  } catch(err){return ''}
  finally{if(tmp)Drive.Files.update({trashed:true},tmp.id,null,{fields:'id'});}
}
function file_(part,msg,folder,when){
  const b=part.body;
  const bytes=mailBytes_(b.data || Gmail.Users.Messages.Attachments.get('me',msg.id,b.attachmentId).data);
  if(!bytes.length||!bytes.slice(0,1024).map(n=>String.fromCharCode(n&255)).join('').includes('%PDF-'))throw Error('PDFファイル形式を確認してください。');
  const hash=Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,bytes).map(n=>(n&255).toString(16).padStart(2,'0')).join('');
  const name=stamp_(when,'yyyyMMdd')+'_'+hash+'.pdf';
  const blob=Utilities.newBlob(bytes,'application/pdf',name);
  const old=Drive.Files.list({q:"'"+folder+"' in parents and trashed=false and name='"+name+"'",fields:'files(id)'}).files||[];
  const id=old.length?own_(old[0].id):Drive.Files.create({name,parents:[folder]},blob,{fields:'id'}).id;
  return {hash,link:'https://drive.google.com/open?id='+id,text:ocr_(blob,folder)};
}
function notice_(from,subject){
  const s=String(subject).normalize('NFKC').trim();
  if(/@the-board\.jp(?:>|$)/i.test(from)&&/^\[board\]\s*捺印申請(?:承認|却下|取消)?\s*[:：]\s*請求書/i.test(s))return 'Board捺印通知';
  if(/請求書(?:の)?送付先(?:メールアドレス|変更)|ダウンロード処理終了のお知らせ|請求書発行予定について/.test(s))return '手続きの案内';
  if(/請求書カード払い|請求書の支払いを最大|AI社員に任せて|プロンプト\d+選|請求書読み取りAI-OCRツールの情報収集/.test(s))return '広告・案内';
  return '';
}
function key_(sender,subject){
  for(const rule of ROUTES)if(sender===rule.from && (!rule.has || rule.has.every(s=>subject.includes(s))))return rule.key;
  return '';
}
function import_(store,period,start,cutoff){
  const {tab,root}=store;
  const known=new Set(tab.getLastRow()>1?tab.getRange(2,13,tab.getLastRow()-1,1).getDisplayValues().flat().map(x=>x.split(':')[0]):[]);
  const props=PropertiesService.getUserProperties();
  const cursor='office.scan.'+period;
  const resume=JSON.parse(props.getProperty(cursor)||'{}');
  let token=resume.cutoff===cutoff?resume.token:'',done=false;
  const skipped=new Set(resume.cutoff===cutoff?resume.skip:[]);
  const persist=()=>done?props.deleteProperty(cursor):
    props.setProperty(cursor,JSON.stringify({cutoff,token,skip:[...skipped]}));
  let nextRead=0;
  try{
  const since = Date.parse(shift_(period,-2)+'-01T00:00:00+09:00')/1000 - 1;
  const until = Math.min(Math.ceil(cutoff/1000), Date.parse(shift_(period,2)+'-01T00:00:00+09:00')/1000);
  const q='after:'+since+' before:'+until+' -in:sent -in:drafts -subject:捺印申請 -subject:捺印申請承認 {subject:請求書 subject:ご請求 subject:invoice subject:請求確定 filename:pdf'+(store.labelId?' label:請求書':'')+'}';
  let folders={},count=0;
  do {
    let res;
    try{res=Gmail.Users.Messages.list('me',token?{q,maxResults:100,pageToken:token}:{q,maxResults:100})}
    catch(err){
      if(!token||!/invalid.*(argument|token|value)/i.test(String(err)))throw err;
      token='';skipped.clear();return false;
    }
    for(const item of (res.messages||[])){
      if(known.has(item.id)||skipped.has(item.id))continue;
      if(Date.now()-start>17500||count>=25)return false;
      if(nextRead>Date.now())Utilities.sleep(Math.max(1,nextRead-Date.now()));
      nextRead=Date.now()+850;
      let msg;
      try{msg=Gmail.Users.Messages.get('me',item.id,{format:'full'})}
      catch(err){if(!/per minute|rateLimitExceeded/i.test(String(err)))throw err;return false}
      const skip=()=>{skipped.add(item.id)};
      const head=n=>(msg.payload.headers.find(h=>h.name.toLowerCase()===n)||{}).value||'';
      const title=head('subject'),from=head('from'),sender=(from.match(/[\w.+-]+@[\w.-]+/i)||[''])[0].toLowerCase();
      const parts=unpack_(msg.payload,{text:'',pdf:[]});
      const bill=/請求書|ご請求|invoice|請求金額|請求のお知らせ|請求確定/i;
      const marked=msg.labelIds && msg.labelIds.some(id=>id===store.labelId);
      if(!marked&&notice_(from,title)&&!parts.pdf.length){skip();continue;}
      if(!marked&&!bill.test(title)&&!parts.pdf.some(p=>bill.test(p.filename||''))&&!(/請求/.test(parts.text.slice(0,400))&&parts.pdf.length)){skip();continue;}
      if(!marked&&/提出依頼|提出のお願い|パスワード|請求書作成セミナー/.test(title)&&!parts.pdf.length){skip();continue;}
      const when=new Date(Number(msg.internalDate)),month=stamp_(when,'yyyy-MM');
      const docs=parts.pdf.filter(p=>bill.test(p.filename||'')||((bill.test(title)||marked||parts.pdf.length===1)&&!/作業報告|勤務表|見積書|注文書|契約書/.test(p.filename||'')));
      const rows=[];
      for(const [i,p] of (docs.length?docs:[null]).entries()){
        if(p&&!folders[month])folders[month]=asset_('month'+month,month,'folder',root);
        let file={link:'',hash:'',text:''};
        if(p)try{file=file_(p,msg,folders[month],when)}catch(err){
          if(!/PDFファイル形式|バイナリ形式|デコード|decode/i.test(String(err)))throw err;
          file.problem=true;
        }
        const fact=facts_(file.text+'\n'+(docs.length>1?'':parts.text));
        const name=key_(sender,title+' '+file.text.slice(0,800));
        rows.push([fact.due.slice(0,7)||month,safe_(name),fact.amount,'要確認',stamp_(when),safe_(from),safe_(title),file.link,'https://mail.google.com/mail/u/'+OWNER+'/#all/'+msg.id,fact.due,fact.num,file.hash,msg.id+':'+i,[!name?'名称要指定':'',!fact.due?'受信月で仮置き':'',parts.plainError?'本文要確認':'',file.problem?'添付はGmailで確認':!p?'リンク等を確認':!file.text?'PDFを直接確認':'',fact.amount===''?'金額要確認':''].filter(Boolean).join('・')]);
      }
      const first=tab.getLastRow()+1;
      if(first+rows.length-1>tab.getMaxRows())tab.insertRowsAfter(tab.getMaxRows(),rows.length);
      tab.getRange(first,1,rows.length,COLS.length).setValues(rows);
      count+=rows.length;
    }
    skipped.clear();
    token=res.nextPageToken;
  }while(token);

  done=true;
  return true;
  }finally{persist()}
}

function clean_(s){return String(s).normalize('NFKC').replace(/[\s・]/g,'').toLowerCase()}

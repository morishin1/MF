// Only payment-list labels and status codes leave the private workbook.
function digest_(s){
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256,JSON.stringify(s),Utilities.Charset.UTF_8)
    .slice(0,16).map(b=>(b&255).toString(16).padStart(2,'0')).join('');
}
function monthRows_(book,ym) {
  const [year,month]=ym.split('-').map(Number);
  const tab=book.getSheets().find(t=>clean_(t.getName())===year+'年'+month+'月支払い');
  if(!tab)throw Error('missing_tab');
  const values=tab.getRange(1,1,Math.max(tab.getLastRow(),1),6).getValues();
  if(clean_(values[0][3])!=='届いたら'||clean_(values[0][5])!=='お支払い')throw Error('format');
  const rows=[];
  let group='';
  for(const [section,name,company,received,due,payment] of values.slice(1)){
    if(section)group=clean_(section);
    if(!/^(ses|業務委託|請求|本社に届く)/.test(group)||!name||received==='/')continue;
    const label=String(name).replace(/[（(][0-9０-９]+月稼働分[）)]/g,'').trim()+
      (group.startsWith('ses') && company?' ／ '+String(company).trim():'');
    if(label.length>180 || /@|https?:|^[=+]/i.test(label))throw Error('format');
    const amount=String(company).normalize('NFKC').replace(/,/g,'').match(/^(?:今回の請求額は)?[¥￥]\s*(\d+)$/);
    rows.push({label,received:String(received||''),payment:String(payment||''),
      due:due instanceof Date?stamp_(due,'yyyy-MM-dd'):'',amount:amount?Number(amount[1]):null});
  }
  if(!rows.length)throw Error('format');
  return rows;
}
function group_(values,key) {
  const result=new Map();
  for(const v of values){const k=key(v);if(!result.has(k))result.set(k,[]);result.get(k).push(v)}
  return result;
}
function signals_(ym,keys,ledger,forms){
  const result=[],prior=shift_(ym,-1);
  // One control per ledger entry when no confirmed name is available.
  ledger.forEach((r,i)=>{
    const period=ym_(r[0]);
    if(![ym,prior].includes(period)||r[3]==='除外')return;
    if(!r[1]&&!r[7]&&notice_(r[5],r[6]))return;
    const label=keys.get(clean_(r[1]));
    if(!label && (period!==ym||r[3]==='確認済'))return;
    result.push({period,label:label||'経営台帳 '+(i+2)+' 行目',unknown:!label,channel:'Gmail',
      amount:typeof r[2]==='number'?r[2]:null,ref:r[12],hash:r[11],
      number:r[10]?clean_(r[5])+'#'+r[10]:'',reviewed:r[3]==='確認済'});
  });
  forms.forEach((r,i)=>{
    const work=ym_(r[2]);
    if(!work||!String(r[3]).includes('請求書')||!r[4])return;
    const period=shift_(work,2);
    if(period!==ym&&period!==prior)return;
    const hits=[...keys.values()].filter(k=>k.includes(' ／ ') && clean_(r[1]).startsWith(clean_(k.split(' ／ ')[1])));
    if(period===prior&&hits.length!==1)return;
    result.push({period,label:hits.length===1?hits[0]:'BPフォーム '+(i+2)+' 行目',unknown:hits.length!==1,
      channel:'BPフォーム',ref:digest_([r[0],r[4]]),hash:digest_(String(r[4])),amount:null});
  });
  return result;
}
function reconcile_(ym,now,prev,master,ledger,forms,saved,today) {
  const current=group_(now,r=>clean_(r.label)),before=group_(prev,r=>clean_(r.label));
  const rules=new Map(master.filter(r=>r[0]).map(r=>[clean_(r[0]),r]));
  const keys=new Map();
  for(const name of [...rules.values()].map(r=>r[0]).concat(prev.map(r=>r.label),now.map(r=>r.label))){
    if(name && !/@|https?:|^[=+]/i.test(name))keys.set(clean_(name),String(name).trim());
  }
  const signals=signals_(ym,keys,ledger,forms);
  const latest=signals.filter(s=>s.period===ym);
  const byName=group_(latest,s=>clean_(s.label));
  const former=group_(signals.filter(s=>s.period!==ym),s=>clean_(s.label));
  const hashes=group_(latest.filter(s=>s.hash),s=>s.hash),numbers=group_(latest.filter(s=>s.number),s=>s.number);
  for(const s of latest)if(s.unknown)keys.set(clean_(s.label),s.label);
  const savedById=new Map(saved.map(r=>[r.id,r]));
  const rows=[],summaries=[],unmatched=new Map();
  for(const [key,label] of keys){
    const cur=current.get(key)||[],old=before.get(key)||[],rule=rules.get(key)||[];
    const events=byName.get(key)||[],last=former.get(key)||[];
    const got=cur.some(r=>r.received==='済み'),had=old.some(r=>r.received==='済み');
    const excluded=ym_(rule[2])===ym || (ym_(rule[3])&&ym_(rule[3])<=ym) ||
      (cur.length && cur.every(r=>['請求額なし','対応しなくて可'].includes(r.received)));
    const expected=rule[1]==='毎月'||(rule[1]!=='単発'&&(had||last.length));
    if((excluded&&!events.length)||(!expected&&!got&&!events.length&&!cur.some(r=>r.received==='未対応'||r.due)))continue;
    const paidAmount=(records,mail)=>{
      const amounts=mail.filter(m=>m.amount!==null);
      if(amounts.length===1 && mail.length===1)return amounts[0].amount;
      return records.length===1 ? records[0].amount : null;
    };
    const a=paidAmount(cur,events),b=paidAmount(old,last);
    const change=a!=null && b!=null && a!==b;
    const repeated=events.some(e=>hashes.get(e.hash)?.length>1||numbers.get(e.number)?.length>1);
    const duplicate=repeated||events.length>1;
    const unknown=events.some(e=>e.unknown);
    const due=cur.find(r=>r.due && (!r.payment||r.payment==='未対応') && r.due<today);
    const flags=[];
    if(got)flags.push('received');
    if(!got&&!events.length)flags.push('missing');
    if(change)flags.push('difference');
    if(duplicate)flags.push('duplicate');
    if(!unknown&&!old.length&&!last.length&&(got||events.length||cur.length))flags.push('new');
    if(unknown||(!got&&events.length)||excluded||cur.length>1||!cur.length)flags.push('review');
    if(due)flags.push('due');
    const id=digest_([ym,key]),fingerprint=digest_([cur,old,events,last,flags,rule]);
    const prior=savedById.get(id);
    const same=prior?.fingerprint===fingerprint;
    const decision=same?prior.decision:(flags.length===1&&got?'ok':'');
    const status=arr=>arr.some(x=>x.received==='済み')?'済み':
      !arr.length?'記載なし':arr.some(x=>x.received==='請求額なし')?'請求額なし':arr.some(x=>x.received==='未対応')?'未対応':'空欄';
    rows.push({id,label,flags,source:[...new Set(events.map(e=>e.channel))].join('・')||'支払い一覧',
      previous:status(old),current:status(cur),due:due?.due||cur[0]?.due||'',fingerprint,decision,
      by:same?prior.by:decision?'月次表から反映':'',at:same?prior.at:''});
    for(const [channel,items] of group_(events,e=>e.channel)){
      if(unknown){
        unmatched.set(channel,(unmatched.get(channel)||0)+items.length);
        continue;
      }
      summaries.push([label,channel,items.length,duplicate?'重複候補':got?'受領済み':'原本要確認',
        change?'金額差':a!=null&&b!=null?'同額':'比較不可']);
    }
  }
  for(const [channel,count] of unmatched)summaries.push(['個別照合',channel,count,'原本要確認','比較不可']);
  rows.sort((a,b)=>Number(Boolean(a.decision))-Number(Boolean(b.decision)));
  return {rows,summaries};
}

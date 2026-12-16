// 氏名は照合候補の表示にだけ使用する。金額・期限・担当・進捗は更新しない。
const key = value => String(value??"").normalize("NFKC").replace(/\s/g,"");
export function parseMonthTab(kind,values) {
  const pp=kind==="PP", header=pp?3:2;
  const name=pp?4:6, created=pp?6:9, sent=pp?2:3, due=pp?13:16;
  const h=(values[header]||[]).map(key);
  if(h[name]!=="技術者名"||h[due]!=="請求書提出期限"||h[created]!== (pp?"請求書作成済":"請求書作成完了")||
      h[sent]!== (pp?"請求書":"請求書送付済み")) throw Error("unexpected_layout");
  const map=new Map();
  values.slice(header+1).forEach((row,i)=>{
    const k=kind+":"+key(row[name]);
    if(!key(row[name]))return;
    const flag=v=>String(v).toUpperCase()==="TRUE"?"済":String(v).toUpperCase()==="FALSE"?"未":"不明";
    map.set(k,map.has(k)?null:{line:i+header+2,kind,rule:String(row[due]||"未設定").slice(0,60),
      created:flag(row[created]),sent:flag(row[sent])});
  });
  return map;
}
export function candidates(rows,tabs) {
  const names=rows.map(r=>(r.engagementKind==="bp"?"BP:":"PP:")+key(r.employeeName));
  const counts=new Map();
  for(const k of names) counts.set(k,(counts.get(k)||0)+1);
  return rows.map((r,i)=>counts.get(names[i])===1?tabs.get(names[i])||null:null);
}

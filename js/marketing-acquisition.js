import {services,fields,weekly,compare,span,buildLink} from "./marketing-acquisition-model.js?v=20261211a";

const ids=Object.keys(services), api="/api/marketing/acquisition";
const fmt=n=>n==null?"—":Number(n).toLocaleString("ja-JP");
const plus=n=>n==null?"—":(n>0?"+":"")+fmt(n);
const rate=(n,d)=>d?(100*n/d).toFixed(1)+"%":"—";
function el(tag,text="",cls=""){
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  node.textContent=text;
  return node;
}
function button(text,click){
  const b=el("button",text,"of-btn sec"); b.type="button"; b.onclick=click;return b;
}
function table(head,rows){
  const wrap=el("div","","ac-scroll"), t=el("table");
  const h=t.createTHead().insertRow();
  head.forEach(name=>h.append(el("th",name)));
  const body=t.createTBody();
  for(const values of rows){
    const tr=body.insertRow();
    for(const v of values)tr.insertCell().textContent=v;
  }
  wrap.append(t);return wrap;
}
function details(label,...children){
  const d=el("details");d.append(el("summary",label),...children);return d;
}
function exportCsv(days){
  const csv=[["日付",...Object.values(fields)],...days.map(r=>[r.day,...Object.keys(fields).map(k=>r[k])])];
  const url=URL.createObjectURL(new Blob(["\ufeff"+csv.map(r=>r.join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"}));
  const a=el("a");a.href=url;a.download="会員と集客_"+days.at(-1).day+".csv";a.click();
  setTimeout(()=>URL.revokeObjectURL(url),5000);
}
function links(){
  const group=el("div","","ac-links");
  function input(label,placeholder,type="text"){
    const l=el("label",label),n=el("input");n.type=type;n.placeholder=placeholder;l.append(n);group.append(l);return n;
  }
  const url=input("公開ページ","https://mugendojo.jp/","url");
  const label=el("label","配信先"),source=el("select");
  for(const [key,name] of Object.entries({x:"X",instagram:"Instagram",facebook:"Facebook",line:"LINE",youtube:"YouTube",prtimes:"PR TIMES",blastmail:"メール",website:"Web",qr:"QR"}))
    source.add(new Option(name,key));
  label.append(source);group.append(label);
  const campaign=input("施策ID","mba_2027"),post=input("投稿ID","post_01");
  const output=input("計測URL","各サービスの投稿・記事に使うリンク");output.readOnly=true;
  const msg=el("p");msg.setAttribute("role","status");
  const create=button("URLを作成してコピー",async()=>{
    try{output.value=buildLink(url.value.trim(),source.value,campaign.value.trim(),post.value.trim());}
    catch(e){msg.textContent=e instanceof TypeError?"公開ページのURLを確認してください。":e.message;return;}
    try{await navigator.clipboard.writeText(output.value);msg.textContent="コピーしました。投稿本文に貼り付けてください。";}
    catch{output.select();msg.textContent="URLを選択してコピーしてください。";}
  });
  group.oninput=()=>{output.value="";msg.textContent="";};
  group.append(create);
  return details("SNS・PR用の計測URLを作る",el("p","3サービスの公開ページを指定し、投稿ごとに異なるIDを使ってください。IDに個人情報は入力しないでください。"),group,msg);
}
function trends(days){
  const weeks=weekly(days),max=Math.max(1,...weeks.flatMap(w=>w.values));
  const wrap=table(["週の最終日",...weeks.map(w=>w.day.slice(5).replace("-","/"))],
    ids.map((id,i)=>[services[id],...weeks.map(w=>w.values[i])]));
  wrap.classList.add("ac-chart");
  const rows=wrap.querySelector("tbody").rows;
  ids.forEach((id,i)=>{
    rows[i].className="ac-"+id;
    weeks.forEach((w,j)=>{
      const bar=el("div","","ac-bar");
      bar.style.height=(30*w.values[i]/max)+"px"; rows[i].cells[j+1].append(bar);
    });
  });
  requestAnimationFrame(()=>{wrap.scrollLeft=wrap.scrollWidth;});
  return wrap;
}
function breakdown(report,period){
  const section=el("section"),title=el("h4","記事・投稿別の登録数"),box=el("div");
  const filter=el("select");filter.setAttribute("aria-label","ランキングのサービス");
  ids.forEach(id=>filter.add(new Option(services[id],id)));
  const headline=el("div","","ac-line");headline.append(title,filter);
  function draw(){
    const rows=report.ranking.filter(r=>r.code===period&&r.site===filter.value);
    box.replaceChildren(rows.length?table(["流入元","施策ID","投稿ID・記事","計測訪問","登録","登録率"],
      rows.map(r=>[r.source||"不明",r.campaign||"—",[r.content,r.article].filter(Boolean).join(" / ")||"—",
        fmt(r.visits),fmt(r.conversions),rate(r.conversions,r.visits)])):el("p","この期間は訪問記録がありません。計測開始前の成果は推定しません。"));
  }
  filter.onchange=draw;draw();
  section.append(headline,box,el("p","訪問日基準の上位30経路。7日以内に登録が完了した訪問の割合です。招待を除き、1訪問につき1件まで。直近7日分は集計途中です。"));
  return section;
}
function render(root,report,period,reload){
  const {a,b,current:x,previous:y,latest,net}=compare(report,period);
  const top=el("div","","ac-line"), controls=el("div","","ac-actions");
  const title=el("h3","会員登録と集客の推移");
  for(const [key,name] of [["7","直近7日"],["30","直近30日"],["m","月初から"]]){
    const ctl=button(name,()=>render(root,report,key,reload));ctl.setAttribute("aria-pressed",String(key===period));controls.append(ctl);
  }
  controls.append(button("再読込",()=>reload(period)),button("日別CSV",()=>exportCsv(report.days)));
  top.append(title,controls);
  const when=new Date(report.updated).toLocaleString("ja-JP",{timeZone:"Asia/Tokyo",hour12:false});
  const info=el("p",span(a)+" と "+span(b)+" を比較"+(a.length!==b.length?"（月の日数が異なります）":"")+"　｜　日本時間・前日まで　｜　集計 "+when);
  const cards=el("div","","ac-cards");
  const detail={e:"うち企業向け "+x.e_biz+"人",d:"期間内登録 "+x.d_reg+"人 ／ うち未認証 "+x.d_pending+"人",s:"招待者あり "+x.s_inv+"人 ／ 記録なし "+(x.s_ok-x.s_inv)+"人"};
  ids.forEach(id=>{
    const card=el("article","","ac-"+id), key=id+"_ok",delta=x[key]-y[key];
    const line=el("div","","ac-line"),counts=el("div","","ac-line");
    line.append(el("h4",services[id]),el("span","有効 "+fmt(latest[id])+"人"));
    counts.append(el("strong","新規 "+fmt(x[key])+"人"),el("b","前期 "+fmt(y[key])+"人（"+plus(delta)+"）",delta>0?"ac-plus":delta<0?"ac-minus":""));
    card.append(line,counts,el("p",detail[id]),el("p","純増 "+(net[id]===null?"履歴待ち":plus(net[id])+"人")+"　退会 "+(id==="s"?"未取得":x[id+"_exit"]+"人")));
    cards.append(card);
  });
  const note=el("p","有効数は最新集計時点。新規はエンジャー・無限道場がメール認証日、スペースが会員作成日です。純増は期首と期末の有効数の差で、日末の記録がそろうと表示します。");
  const events=["e_view","e_cta","e_x","e_reg","e_pending","d_start","d_utm","d_finish","s_posts","s_web","other_reg"];
  const outcomes=["applications","interviews","contracts","courses","course_yen","bookings","paid","space_yen"];
  const grid=ks=>table(["指標",span(b),span(a),"差"],ks.map(k=>[fields[k],fmt(y[k]),fmt(x[k]),plus(x[k]-y[k])]));
  const metrics=table(["サービス","計測訪問","うち記事","7日以内の登録","登録率"],ids.map(id=>[
    services[id],fmt(x[id+"_visits"]),fmt(x[id+"_articles"]),fmt(x[id+"_cv"]),rate(x[id+"_cv"],x[id+"_visits"])]));
  const extra=el("div","","ac-actions"),result=el("div");
  const topics=button("AIで次の投稿テーマを提案",async()=>{
    if(!window.confirm("3サービスの新規登録数・計測訪問数・経由登録数の集計のみをAIに送信しますか？"))return;
    topics.disabled=true;result.textContent="提案を作成中…";
    try{
      const response=await window.API.api(api,{method:"POST",body:{action:"topics",period,confirmed:true}});
      result.replaceChildren(...ids.map(id=>el("p",services[id]+"　"+response.topics[id])));
    }catch{result.textContent="提案を作成できませんでした。AIの接続状況を確認してください。";}
    finally{topics.disabled=false;}
  });
  extra.append(topics);
  const children=[top,info];
  if(Date.now()-Date.parse(report.updated)>35*60000) children.push(el("p","定期集計が遅れています。最終集計時点の値を表示しています。","ac-minus"));
  root.replaceChildren(...children,cards,note,el("h4","週間の新規会員数（直近12週）"),trends(report.days),
    el("h4","流入から会員登録まで"),metrics,el("p","計測対象の訪問だけを表示します。記録なしは「—」です。登録数の集計日が上のカードと異なります。"),
    breakdown(report,period),links(),details("既存のコラム・SNS・診断ログ",grid(events)),
    details("事業成果と入金額",grid(outcomes),el("p","事業全体の件数です。面談は日程確定分を面談日に、契約と予約は作成日に、決済・入金は支払日に集計します。投稿別の売上には換算しません。")),
    details("集計の範囲",el("p","エンジャーはLP・X・QRの登録、無限道場は登録元がLMSの受講生。管理者・講師・手動登録・登録元不明は対象外です。既存アカウントの別サービス利用は追跡できません。有効数から停止・退会完了分を除きます。スペースは一般会員で集計し、招待者の記録がない場合にも手動登録を含むことがあります。")),
    extra,result);
}
let loading=false,last=0;
export async function mount(root,period="7",force=false){
  if(loading||(!force&&Date.now()-last<60000))return;
  loading=true;
  root.setAttribute("aria-busy","true");
  const retry=()=>mount(root,period,true);
  try{
    const report=await window.API.api(api);
    if(!report?.ready){root.replaceChildren(el("p","会員集計の準備中です。初回集計後に表示されます。"),button("再読込",retry));return;}
    render(root,report,period,p=>mount(root,p,true));last=Date.now();
  }catch{root.replaceChildren(el("p","会員集計を取得できません。閲覧権限と接続状態をご確認ください。"),button("再試行",retry));}
  finally{loading=false;root.removeAttribute("aria-busy");}
}

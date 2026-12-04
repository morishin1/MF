import { PGlite } from "./pg/index.js";
import { workSession } from "./session.mjs";
const q=s=>document.querySelector(s),today=()=>new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo"}).format(new Date());
try{
  const db=new PGlite(),response=await fetch(new URL("./schema.sql",import.meta.url));
  if(!response.ok)throw new Error("初期データを取得できませんでした。");
  await db.exec(await response.text());
  const session=await workSession(db),[self,other,third]=session.people;
  for(const [title,owner] of [["湯前町返信",self],["契約書類の確認",other]]){
    await session.write(self,{id:crypto.randomUUID(),action:"create"},{title,owner:owner.id});
  }
  // Use the same import transaction as Slack, with fictitious IDs and no external link.
  const lease=crypto.randomUUID(),src=["TSAMPLE","CSAMPLE","1000000000.000001"];
  await session.query("insert into gw_slack_task_inbox(tenant_id,workspace,channel,message_ts,payload) values($1,$2,$3,$4,'{}')",[session.tenant,...src]);
  await session.query("select gw_work_sync_claim($1,$2)",[session.tenant,lease]);
  await session.query("select gw_work_import($1,$2,$3,$4,$5,$6)",[session.tenant,lease,...src,JSON.stringify([{recipient:"USAMPLE",employee:self.id,title:"採用面談の日程調整"}])]);
  const dates=Array.from({length:7},(_,i)=>new Date(Date.parse(today()+"T00:00:00Z")+i*86400000).toISOString().slice(0,10));
  const make=(tag,text)=>{const el=document.createElement(tag);el.textContent=text;return el;};
  const when=v=>new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",hour:"2-digit",minute:"2-digit",hour12:false}).format(new Date(v));
  function renderGrid(tasks){
    const t=q("table");t.replaceChildren();const header=t.createTHead().insertRow();header.append(make("th","時刻"));
    for(const d of dates)header.append(make("th",d.slice(5).replace("-","/")));
    const body=t.createTBody();
    for(const hour of [9,10,11,13,14,15]){
      const tr=body.insertRow();tr.append(make("th",hour+":00"));
      for(const d of dates){const cell=tr.insertCell();cell.dataset.dropDay=d;cell.dataset.dropHour=hour;
        const at=Date.parse(d+"T"+String(hour).padStart(2,"0")+":00:00+09:00");
        for(const v of tasks.filter(t=>t.start&&Date.parse(t.start)>=at&&Date.parse(t.start)<at+3600000))
          cell.append(make("span",when(v.start)+" "+v.title));}
    }
  }
  let actor=self;
  const api={async api(url,opts={}){
    const params=new URL(url,location.origin).searchParams;
    if(url.includes("handoffs"))return {rows:session.people.filter(p=>p.id!==actor.id),more:false};
    if(params.get("view")==="sync")return {state:{},available:false,readonly:true};
    if(!opts.method)return session.list(actor,params.get("done")==="1");
    const {action,id,version,...data}=opts.body;
    try{return await session.write(actor,{action,id,version},data);}
    catch(e){const hints={slot_unavailable:"同じ担当者の予定と重なっています。",conflict:"最新の一覧を確認してください。"};throw Error(hints[e.message]||"変更を保存できませんでした。");}
  }};
  async function refresh(){
    const {tasks}=await session.list(actor,false);renderGrid(tasks.filter(t=>t.owner===actor.id));
    const [{n}]=await session.query("select count(*)::int as n from gw_notifications where employee_id=$1",[actor.id]);
    q("#notices").textContent=n+"件";
    const reports=await session.query("select work_items from tc_nippo where user_id=$1 and work_date=$2",[actor.user,today()]);
    const report=q("#reports");report.replaceChildren();
    for(const item of reports[0]?.work_items||[])report.append(make("li",item.task));
    if(!report.children.length)report.append(make("li","完了したタスクはまだありません。"));
    desk?.setTodayCount(tasks.filter(t=>t.owner===actor.id&&t.start&&new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo"}).format(new Date(t.start))===today()).length);
  }
  let desk;
  function mount(){desk=GWWorkTasks.mount(q("#tasks"),{api,me:actor.id,myName:actor.display_name,overview:q("#metrics"),onChange:refresh,openWeek:()=>q("#week").open=true});}
  const users=q("#member");for(const p of [self,other,third])users.add(new Option(p.display_name,p.id));
  // Keep one mounted component when switching employees.
  const selected=sessionStorage.getItem("gw-review-person")||"0";actor=session.people[Number(selected)]||self;users.value=actor.id;
  users.onchange=()=>{const next=session.people.find(p=>p.id===users.value);mountFor(next);};
  function mountFor(next){
    const old=q("#tasks");old.replaceWith(old.cloneNode(false));
    desk?.destroy?.();actor=next;sessionStorage.setItem("gw-review-person",String(session.people.indexOf(actor)));mount();refresh();
  }
  mount();await refresh();q("#loading").remove();q("main").hidden=false;
}catch(e){q("#loading").textContent="プレビューを開けませんでした。再読み込みしてください。";console.error(e);}

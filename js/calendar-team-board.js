// All-member weekly/daily calendar. Only sanitized data returned by /api/schedule/team.
(function(){
"use strict";
const state={query:"",department:""};
let members=[],redraw=()=>{},lastChoices="";
let hiddenMembers=new Set(), storage=null, preferenceKey=null;
function usePreferences(employeeId,store){
  preferenceKey=employeeId?"gw.calendar.hidden-members."+employeeId:null;
  storage=store;
  hiddenMembers=new Set();
  try{
    const ids=preferenceKey&&JSON.parse(storage.getItem(preferenceKey));
    if(Array.isArray(ids))hiddenMembers=new Set(ids.filter(id=>typeof id==="string"));
  }catch{/* Keep the selection in memory if storage is unavailable. */}
}
function saveSelection(){
  try{if(storage&&preferenceKey)storage.setItem(preferenceKey,JSON.stringify([...hiddenMembers]));}catch{}
  redraw();
}
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const jstDay=s=>new Date(new Date(s).getTime()+9*3600000).toISOString().slice(0,10);
const hm=s=>new Date(new Date(s).getTime()+9*3600000).toISOString().slice(11,16);
const time=e=>e.allDay?"終日":hm(e.startsAt)+"–"+hm(e.endsAt);
const tone=id=>"ct-tone-"+(Math.max(0,members.findIndex(x=>x.id===id))%6);
function matching(){
  const q=state.query.toLocaleLowerCase("ja-JP");
  return members.filter(p=>(!state.department||p.department===state.department)&&
    (!q||(p.name||"").toLocaleLowerCase("ja-JP").includes(q)));
}
function visible(){return matching().filter(p=>!hiddenMembers.has(p.id));}
function keep(e){return visible().some(p=>p.id===e.employeeId);}
function sync(people,render,scope){
 members=people||[];redraw=render;
 const root=document.getElementById("cal-team-tools"),note=document.getElementById("cal-team-caption");
 root.hidden=scope!=="team";note.hidden=scope!=="team";
 if(scope!=="team")return;
 if(!root.dataset.ready){
   root.innerHTML='<label>メンバー検索<input id="ct-search" type="search" placeholder="氏名で検索"></label>'+
   '<label>部署<select id="ct-department"></select></label>'+
   '<details class="ct-members"><summary>表示メンバーを選択</summary><div class="ct-picker">'+
   '<div class="ct-picker-actions"><button type="button" id="ct-show">すべて選択</button><button type="button" id="ct-hide">すべて外す</button></div>'+
   '<div id="ct-members-list" role="group" aria-label="表示メンバー"></div></div></details>';
   root.querySelector("#ct-search").addEventListener("input",e=>{state.query=e.target.value;redraw();});
   root.querySelector("#ct-department").addEventListener("change",e=>{state.department=e.target.value;redraw();});
   root.querySelector("#ct-members-list").addEventListener("change",e=>{
     const input=e.target;
     if(!input.matches("[data-member-id]"))return;
     if(input.checked)hiddenMembers.delete(input.dataset.memberId);else hiddenMembers.add(input.dataset.memberId);
     saveSelection();
   });
   root.querySelector("#ct-show").addEventListener("click",()=>{for(const p of matching())hiddenMembers.delete(p.id);saveSelection();});
   root.querySelector("#ct-hide").addEventListener("click",()=>{for(const p of matching())hiddenMembers.add(p.id);saveSelection();});
   root.dataset.ready="1";
 }
 const deps=[...new Set(members.map(p=>p.department).filter(Boolean))].sort((a,b)=>a.localeCompare(b,"ja"));
 if(state.department&&!deps.includes(state.department))state.department="";
 const dep=root.querySelector("#ct-department"),list=root.querySelector("#ct-members-list");
 dep.innerHTML='<option value="">すべての部署</option>'+deps.map(d=>'<option value="'+esc(d)+'">'+esc(d)+'</option>').join("");
 const choices=matching().map(p=>'<label><input type="checkbox" data-member-id="'+esc(p.id)+'"><span>'+esc(p.name||"社員")+
   (p.department?' <small>'+esc(p.department)+'</small>':'')+'</span></label>').join("")||'<p>該当するメンバーはいません。</p>';
 if(choices!==lastChoices){list.innerHTML=choices;lastChoices=choices;}
 for(const input of list.querySelectorAll("[data-member-id]"))input.checked=!hiddenMembers.has(input.dataset.memberId);
 dep.value=state.department;root.querySelector("#ct-search").value=state.query;
 note.textContent="表示："+visible().length+"名／"+members.length+"名。時間と件名をカレンダー上で比較できます。予定を押すと詳細へ。『予定なし』は休暇・休日を意味しません（私用・本文メモは非公開）。";
}
function eventsOf(day,p,list,slot){
 const dayStart=Date.parse(day+"T00:00:00+09:00");
 const dayEnd=dayStart+86400000;
 return list.filter(e=>e.employeeId===p.id&&Date.parse(e.startsAt)<dayEnd&&Date.parse(e.endsAt)>dayStart).filter(e=>{
  if(!slot)return true;
  const hour=e.allDay||jstDay(e.startsAt)<day?0:Number(hm(e.startsAt).slice(0,2));
  return slot==="am"?hour<12:slot==="pm"?hour>=12&&hour<18:hour>=18;
 }).sort((a,b)=>a.startsAt.localeCompare(b.startsAt));
}
function cell(day,p,list,slot){
 const rows=eventsOf(day,p,list,slot),max=slot?6:3;
 const today=new Date(Date.now()+9*3600000).toISOString().slice(0,10);
 let html='<div class="ct-cell'+(day===today?" today":"")+'">';
 for(const e of rows.slice(0,max)){
  html+='<button type="button" class="ct-event '+tone(p.id)+'" data-ct-date="'+esc(day)+'" data-ct-person="'+esc(p.id)+'" data-ct-event="'+esc(e.id)+'" title="'+esc(time(e)+" "+e.title+(e.location?" ／ "+e.location:""))+'">'+
    '<b>'+esc(time(e))+'</b><span>'+esc(e.title||"業務予定")+'</span>'+(e.location?'<small>場所：'+esc(e.location)+'</small>':"")+'</button>';
 }
 if(rows.length>max)html+='<button type="button" class="ct-more" data-ct-date="'+esc(day)+'" data-ct-person="'+esc(p.id)+'">+'+(rows.length-max)+'件を見る</button>';
 html+='<button type="button" class="ct-empty" data-ct-date="'+esc(day)+'" data-ct-person="'+esc(p.id)+'" data-ct-slot="'+(slot||"am")+'">＋ タスクを追加</button>';
 return html+'</div>';
}
function render(mode,opt){
 const selected=visible(),dates=opt.dates||[],parts=[["am","午前 ～12時"],["pm","午後 12～18時"],["evening","夕方以降 18時～"]];
 if(!selected.length){opt.root.innerHTML='<p class="muted">'+(matching().length?'「表示メンバーを選択」で表示したい人にチェックを入れてください。':'該当するメンバーはいません。絞り込みを変更してください。')+'</p>';return;}
 let html='<div class="ct-scroll"><div class="ct-board '+(mode==="week"?"ct-week":"ct-day")+'" role="table" aria-label="メンバー別業務予定">'+
   '<div class="ct-head">メンバー</div>'+
   (mode==="week"?dates.map(d=>'<div class="ct-head">'+esc(opt.dayLabel(d))+'</div>'):parts.map(p=>'<div class="ct-head">'+p[1]+'</div>')).join("");
 for(const p of selected){
  html+='<div class="ct-person-name"><b>'+esc(p.name||"社員")+'</b><small>'+esc(p.department||"部署未設定")+'</small></div>';
  html+=(mode==="week"?dates.map(d=>cell(d,p,opt.events)):parts.map(part=>cell(opt.day,p,opt.events,part[0]))).join("");
 }
 opt.root.innerHTML=html+'</div></div>';
 opt.root.querySelectorAll("[data-ct-date]").forEach(b=>b.addEventListener("click",()=>opt.open(b.dataset.ctDate,b.dataset.ctPerson,b.dataset.ctEvent||null,b.dataset.ctSlot)));
}
window.CalendarTeamBoard={sync,keep,render,usePreferences};
})();

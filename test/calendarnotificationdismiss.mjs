// Fixture-driven regression for the notification controls reached from calendar.html.
// Run with node test/calendarnotificationdismiss.mjs; no external network or auth.
import { ok as check } from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
async function smoke(layout, html) {
  const source = html.match(/<script src="(\/js\/layout-marketing\.js)(?:\?[^"]*)?"><\/script>/)?.[1];
  const opts = html.match(/KPLayout\.init\((\{[^}]+\})\)/)?.[1];
  let checks=0;
  const assert=(condition,name)=>{ check(condition,name); checks++; };
  assert(source && opts, "calendar.html bootstraps the shared layout");
  const ids = new Map(), listeners = new Map(), pendingIdle = [], memory = new Map();
  const storage = { getItem: k => memory.get(k) ?? null, setItem: (k,v) => memory.set(k,v), removeItem: k => memory.delete(k) };
  const doc = { activeElement: null, getElementById: id => ids.get(id), querySelector: () => null, querySelectorAll: () => [],
    addEventListener: (kind, fn) => { if (!listeners.has(kind)) listeners.set(kind, new Set()); listeners.get(kind).add(fn); },
    createElement: () => node(), head: { appendChild() {} }, documentElement: null, body: null };
  const node = (names = [], attrs = {}) => {
    const cl = new Set(names);
    return { attr: attrs, classList: { add: (...names) => names.forEach(x=>cl.add(x)), remove: (...names) => names.forEach(x=>cl.delete(x)), contains: x => cl.has(x), toggle: (x, value=!cl.has(x)) => value ? cl.add(x) : cl.delete(x) },
      contains(other) { return other === this || other?.parent === this; }, setAttribute(k,v) { attrs[k]=v; },
      focus() { doc.activeElement=this; }, appendChild() {}, remove() {}, innerHTML: "", textContent: "" };
  };
  doc.documentElement=node();
  doc.body=node();
  doc.body.prepend=el=>{
    if (el.className !== "topbar") return;
    for (const m of el.innerHTML.matchAll(/(<(?:button|span|div)\b[^>]*\bid="([^"]+)"[^>]*>)/g)) {
      const [,tag,id]=m;
      if (!id.startsWith("kp-bell")) continue;
      const attrs=Object.fromEntries([...tag.matchAll(/([a-z][\w-]*)="([^"]*)"/g)].map(v=>v.slice(1)));
      ids.set(id,node((attrs.class??"").split(" "), attrs));
    }
    for(const child of ["items","read-all","close"]) if(ids.has("kp-bell-"+child)) ids.get("kp-bell-"+child).parent=ids.get("kp-bell-panel");
  };
  let data = { notifications: [{id:"notification-test",title:"確認通知",body:"合成データのみ", link:"calendar.html", created_at:"2026-12-07T00:00:00.000Z"}], unread: 1 };
  const calls = [], fetches = [];
  const api={ isLoggedIn:()=>true, rememberedMe:()=>null, rememberMe(){}, config:async()=>({}), me:async()=>({appRole:"member", email:"fixture@example.invalid", gw:{ roles: [], employee: { display_name:"通知試験" }}}), perfMark(){},
    swr:async(key, fetch, cb, opts)=>{ if(key==="notifications")fetches.push(opts.fresh); const body=await fetch(); cb(body); return body; },
    listNotifications:async()=>data, badges:async()=>({}), markNotificationRead:async id=>calls.push(id), markAllNotificationsRead:async()=>calls.push("*") };
  const window={}; const location={pathname:"/calendar.html", replace: href => { throw Error(href); }};
  const context={window,document:doc,location,localStorage:storage,API:api,requestIdleCallback:cb=>pendingIdle.push(cb)};
  await runInNewContext(layout + "\nwindow.KPLayout.init("+opts+");",context,{filename:"js/layout-marketing.js"});
  const apiLayout=window.KPLayout;
  const tick=async()=>{await Promise.resolve(); await Promise.resolve();};
  for (const fn of pendingIdle.splice(0)) fn();
  await tick();
  const get=suffix=>ids.get("kp-bell-"+suffix);
  const [button,panel,close,items,readAll,badge]=["btn","panel","close","items","read-all","badge"].map(get);
  assert(close?.attr["aria-label"]==="通知を閉じる","notification close control is rendered and named");
  assert(button.attr["aria-expanded"]==="false"&&panel.classList.contains("hidden"),"initially closed");
  const hit = (kind, props) => {
    const event={defaultPrevented:false, preventDefault(){this.defaultPrevented=true;},...props};
    for(const listener of listeners.get(kind)??[]) listener(event);
    return event;
  };
  const open = async()=>{apiLayout.toggleBell(); hit("click",{target:button}); await tick(); assert(!panel.classList.contains("hidden") && button.attr["aria-expanded"]==="true","open from bell"); };
  const closed = name=>{assert(panel.classList.contains("hidden") && button.attr["aria-expanded"]==="false",name);};
  await open();
  assert(items.innerHTML.includes("確認通知") && items.innerHTML.includes("calendar.html") && badge.textContent==="1","notification, link and unread badge retained");
  hit("click",{target:items}); assert(!panel.classList.contains("hidden"),"inside click leaves panel open");
  apiLayout.closeBell(); closed("button closes"); assert(doc.activeElement===button,"button returns focus");
  await open(); const outside=node(); outside.focus(); hit("click",{target:outside}); closed("outside closes"); assert(doc.activeElement===outside,"outside click doesn't steal focus");
  await open(); close.focus(); const esc=hit("keydown",{key:"Escape"}); closed("Escape closes"); assert(esc.defaultPrevented && doc.activeElement===button,"Escape on control returns focus");
  await open(); outside.focus(); assert(!hit("keydown",{key:"Escape"}).defaultPrevented,"Escape outside coexists with other controls"); closed("Escape outside closes panel");
  await open(); close.focus(); hit("keydown",{key:"Escape",defaultPrevented:true}); assert(!panel.classList.contains("hidden"),"earlier handled Escape is respected");
  apiLayout.toggleBell(); closed("bell toggles closed");
  assert(calls.length===0 && fetches.includes(60) && fetches.includes(0),"dismissals do not mark read; reopen refreshes");
  await open(); apiLayout.openNotification("notification-test"); assert(calls.join(",")==="notification-test","item read still works");
  readAll.focus(); await apiLayout.readAllNotifications(); assert(calls.join(",")==="notification-test,*" && readAll.classList.contains("hidden") && badge.classList.contains("hidden") && doc.activeElement===close,"read-all behavior and focus retained");
  apiLayout.closeBell();
  data={notifications:[], unread:0};
  await open(); assert(items.innerHTML.includes("通知はありません"),"empty notification state displayed");
  apiLayout.closeBell(); closed("empty state can close");
  return checks;
}

const html = readFileSync(new URL("../calendar.html", import.meta.url), "utf8");
const layout = readFileSync(new URL("../js/layout-marketing.js", import.meta.url), "utf8");
console.log(await smoke(layout,html) + " notification dismissal/focus/read checks (synthetic DOM/API)");

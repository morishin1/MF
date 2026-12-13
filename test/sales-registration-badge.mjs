import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source=readFileSync(new URL("../js/sales-layout.js",import.meta.url),"utf8");
const link={href:"/sales/company-segments.html"};
const strong={};
const dashboard={hidden:true,querySelector:()=>strong};
const badge={hidden:true,closest:()=>link,setAttribute(k,v){this[k]=v;}};
const document={
  querySelector:s=>s==="[data-sales-registration-count]"?badge:null,
  getElementById:id=>id==="sales-new-companies"?dashboard:null,
};
let response={total:8};
const API={async api(path){
  assert.equal(path,"/api/sales/company-registrations?countOnly=1");
  if(response instanceof Error)throw response;
  return response;
}};
const window={API};
runInNewContext(source,{window,document,API});
const refresh=window.SalesLayout.refreshRegistrationAlerts;
assert.match(source,/n\.key==="companies"\?'<span class="sl-offer-count" data-sales-registration-count hidden/);
assert.match(source,/startRegistrationAlerts\(\);/);
await refresh();
assert.equal(badge.hidden,false);
assert.equal(badge.textContent,"8");
assert.equal(strong.textContent,"承認待ち 8件");
assert.equal(link.href,"/sales/company-segments.html?view=registrations#registrations");
response={total:7};
await refresh(true);
assert.equal(badge.textContent,"7");
response=new Error("network");
await refresh();
assert.equal(badge.textContent,"7");
assert.equal(badge.hidden,false);
response={total:102};
await refresh();
assert.equal(badge.textContent,"99+");
assert.equal(badge["aria-label"],"承認待ち企業 102件");
response={total:0};
await refresh();
assert.equal(badge.hidden,true);
assert.equal(link.href,"/sales/company-segments.html");
response=Object.assign(new Error("forbidden"),{status:403});
await refresh();
assert.equal(badge.hidden,true);
assert.equal(dashboard.hidden,true);
let finishOld;
response=new Promise(resolve=>{finishOld=resolve;});
const old=refresh();
response={total:3};
await refresh(true);
finishOld({total:8});
await old;
assert.equal(badge.textContent,"3");
const module=readFileSync(new URL("../js/sales-company-registrations.js",import.meta.url),"utf8");
assert.match(module,/refreshRegistrationAlerts\?\.\(true\)/);
console.log("OK: registration badge count, zero, error, approval refresh, stale response, and navigation");

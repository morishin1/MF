import assert from "node:assert/strict";
import {mock} from "node:test";
const yesterday=new Date(Date.now()-15*3600000).toISOString().slice(0,10);
let sent=0,claimed=false;
const db={
 from(){return this;},select(){return this;},eq(){return this;},update(){return this;},
 async insert(){if(claimed)return {error:{code:"23505"}};claimed=true;return {};},
 async maybeSingle(){return {data:{refreshed_at:new Date().toISOString(),report:{days:[{day:yesterday,e_ok:1,d_ok:2,s_ok:3}]}}};}
};
mock.module("../lib/supabase.js",{namedExports:{admin:()=>db}});
mock.module("../lib/slack.js",{namedExports:{notifySlack:async message=>{sent++;assert.equal(message.lines.length,3);return {sent:true};}}});
const {default:handler}=await import("../api/cron/marketing-acquisition.js");
const run=async token=>{
 const res={setHeader(){},end(s){this.body=JSON.parse(s);}};
 await handler({method:"GET",headers:{authorization:"Bearer "+token}},res);return res;
};
Object.assign(process.env,{VERCEL_ENV:"production",CRON_SECRET:"test",MARKETING_REPORT_TENANT:"id",MARKETING_REPORT_WEBHOOK:""});
assert.equal((await run("invalid")).statusCode,401);
assert.equal((await run("test")).body.skipped,"disabled");
process.env.MARKETING_REPORT_WEBHOOK="test-fixture";
assert.equal((await run("test")).body.sent,true);
assert.equal((await run("test")).body.skipped,"already_claimed");assert.equal(sent,1);
console.log("Slack simulated only: disabled by default, secret and deduplication passed");

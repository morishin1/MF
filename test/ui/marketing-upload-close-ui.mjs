import assert from "node:assert/strict";
import {launch,BASE} from "../_browser.mjs";
const browser=await launch();
try{
 const ctx=await browser.newContext({viewport:{width:1280,height:850}});
 await ctx.route("**/js/api-client.js*",r=>r.fulfill({contentType:"application/javascript",body:`
window.rows=[];window.API={isLoggedIn:()=>true,api:async(path,opt={})=>{
 if(path==="/api/marketing/pr-drafts"){
  if(opt.method==="POST"){const item={id:"00000000-0000-4000-8000-000000000001",version:1,status:"draft",payload:opt.body.payload};window.rows=[item];return {item:structuredClone(item)};}
  return {ready:true,canSave:true,items:structuredClone(window.rows)};
 }
 if(path.includes("driveStatus"))return {configured:true,ready:false};
 if(path==="/api/marketing/files"){
  const b=opt.body;if(b.action==="prepare")return {uploadId:"00000000-0000-4000-8000-000000000002",uploadUrl:"https://fixture.supabase.co/upload"};
  if(b.action==="attach"){if(window.failGW)throw Error("GW保存失敗");const row=window.rows[0];row.payload.file_assets={word:{id:b.uploadId,name:b.name,drive_pending:true}};row.version++;return {item:structuredClone(row)};}
  if(b.action==="sync_drive"){delete window.rows[0].payload.file_assets.word.drive_pending;window.rows[0].payload.file_assets.word.drive_backup={id:"fixture-drive-id"};return {item:structuredClone(window.rows[0])};}
 }
 return {items:[],sources:[],employees:[],videoSites:[],readsReady:true,openCount:0};
}};
`}));
 await ctx.route("**/js/marketing-layout.js*",r=>r.fulfill({contentType:"application/javascript",body:"window.MarketingLayout={init:async()=>{document.body.classList.add('marketing-app','of-app');return {};},esc:s=>String(s??''),fmt:s=>s||'',fmtDay:s=>s||'',pill:s=>String(s)};"}));
 await ctx.route("https://fixture.supabase.co/**",r=>r.fulfill({status:200,headers:{"access-control-allow-origin":"*","access-control-allow-methods":"PUT,OPTIONS","access-control-allow-headers":"content-type,x-upsert"},body:""}));
 await ctx.route(/^https:\/\/fonts\./,r=>r.fulfill({contentType:"text/css",body:""}));
 const page=await ctx.newPage();await page.goto(BASE+"/marketing/?view=files");
 await page.locator("#marketing-upload-top").click();
 const modal=page.locator(".mf-file-dialog");
 await modal.getByLabel("Word・PDF・HTMLファイル").setInputFiles({name:"原稿.docx",mimeType:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",buffer:Buffer.from("PK test")});
 await page.evaluate(()=>window.failGW=true);
 await modal.getByRole("button",{name:"登録する"}).click();
 await modal.getByText("GW保存失敗",{exact:false}).waitFor();
 assert.equal(await modal.isVisible(),true);
 await page.evaluate(()=>window.failGW=false);
 await modal.getByRole("button",{name:"登録する"}).click();
 await modal.waitFor({state:"hidden"});
 await page.locator("#savedPrList").getByRole("button",{name:"原稿",exact:true}).waitFor();
 await page.locator("#savedPrList").getByRole("button",{name:"Drive未保存",exact:true}).click();
 const detail=page.locator(".spr-detail-dialog");
 await detail.getByRole("button",{name:"Driveへ再保存",exact:true}).click();
 await detail.waitFor({state:"hidden"});
 await page.locator("#savedPrList").getByRole("button",{name:"Drive未保存",exact:true}).waitFor({state:"hidden"});
 await ctx.close();
}finally{await browser.close();}
console.log("Upload closes only after GW registration; Drive failure remains visible and retry works.");

(async()=>{
"use strict";
const $=id=>document.getElementById(id),q=new URLSearchParams(location.search),pr=q.get("pr"),id=q.get("id");
const H=window.MarketingHTMLUpload,M=window.MarketingFileManager;
let state=null,viewed=false,busy=false,notice="";
const err=e=>e?.body?.hint||e?.message||"処理できませんでした。";
const status=text=>$("status").textContent=text;
function draw(){
 const row=state?.item;
 if(!row)return;
 $("title").textContent=row.title||"HTML LP";
 $("warning").textContent=(row.upload?.warnings||[]).join("\n");
 $("approved").disabled=busy||!state.canPublish||!viewed;
 $("publish").disabled=busy||!state.canPublish||!viewed||!$("approved").checked;
 $("unpublish").disabled=busy||!state.canUnpublish||!row.publishedAt;
 $("verify").disabled=busy||!state.canUnpublish||!["verifying","failed","stopping","stop_failed"].includes(row.state);
 $("public").hidden=!row.url;if(row.url)$("public").href=row.url;
 $("download").disabled=busy||!row.uploaded;
 status(notice||((row.url?"公開URL確認済み":row.publishedAt?"公開確認待ち":row.state==="stopped"?"公開停止":"下書き")+"　"+(state.reason||"")));
}
async function get(){
 state=await API.api("/api/marketing/lps?"+new URLSearchParams({pr,id}));
 if(!state.item?.uploaded)throw Error("アップロードしたLPが見つかりません。");
 draw();
 const data=await M.getAsset(pr,"html",id),response=await fetch(data.url,{credentials:"omit",cache:"no-store"});
 if(!response.ok)throw Error("HTMLを取得できません。");
 const text=await response.text();H.frameHtml($("frame"),text);$("frame").hidden=false;viewed=true;draw();
}
async function write(action){
 if(busy||!state?.item||action==="publish"&&$("publish").disabled||!window.confirm(action==="publish"?"この保存版を一般公開しますか？":action==="unpublish"?"公開を停止しますか？":"公開状態を再確認しますか？"))return;
 busy=true;notice="";draw();
 try{const row=state.item;state=await API.api("/api/marketing/lps",{method:"POST",body:{action,pr,id,site:row.site,slug:row.slug,version:row.version,confirmed:true}});$("approved").checked=false;}
 catch(e){notice=err(e);return;}
 finally{busy=false;draw();}
}
$("approved").onchange=draw;$("publish").onclick=()=>write("publish");$("unpublish").onclick=()=>write("unpublish");$("verify").onclick=()=>write("verify");
$("download").onclick=async()=>{try{const r=await M.getAsset(pr,"html",id);const response=await fetch(r.url,{credentials:"omit",cache:"no-store"});if(!response.ok)throw Error("取得できません。");const url=URL.createObjectURL(await response.blob()),a=document.createElement("a");a.href=url;a.download=r.file.name;a.click();setTimeout(()=>URL.revokeObjectURL(url),30000);}catch(e){status(err(e));}};
try{if(!API.isLoggedIn()){location.assign("/login.html");return;}await get();}catch(e){status(err(e));}
})();

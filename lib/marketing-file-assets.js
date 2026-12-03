import {createHash} from "node:crypto";
import "../js/marketing-html-upload.js";
const H=globalThis.MarketingHTMLUpload;
export const BUCKET="gw-marketing-files";
export const MAX_BYTES=H.MAX_BYTES;
export const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function validName(kind,name){return typeof name==="string"&&name.length>0&&name.length<=200&&!/[\u0000-\u001f/\\]/.test(name)&&(kind==="html"?/\.html?$/i:kind==="word"?/\.docx$/i:false).test(name);}
export function assetPath(tenant,user,pr,kind,id){
 if(![tenant,user,pr,id].every(v=>UUID.test(v||""))||!["html","word"].includes(kind))throw Error("invalid_reference");
 return [tenant,user,pr,kind,id+".bin"].join("/");
}
export function validateAsset(raw,kind){
 if(!raw||!UUID.test(raw.id||"")||!validName(kind,raw.name)||!Number.isSafeInteger(raw.size)||raw.size<1||raw.size>MAX_BYTES||! /^[a-f0-9]{64}$/.test(raw.sha256||"")||!Array.isArray(raw.warnings)||raw.warnings.length>5||raw.warnings.some(x=>typeof x!=="string"||x.length>200))return null;
 return {id:raw.id,name:raw.name,size:raw.size,sha256:raw.sha256,warnings:raw.warnings};
}
export async function checkStored(sb,path,kind,name,size){
 if(!validName(kind,name)||!Number.isSafeInteger(size)||size<1||size>MAX_BYTES)throw Error("invalid_file");
 const {data,error}=await sb.storage.from(BUCKET).download(path);
 if(error||!data||data.size!==size)throw Error("file_unavailable");
 const bytes=Buffer.from(await data.arrayBuffer());
 if(bytes.length!==size)throw Error("invalid_size");
 let warnings=[];
 if(kind==="html"){
  const html=new TextDecoder("utf-8",{fatal:true}).decode(bytes);
  if(!/<html(?:\s|>)/i.test(html.slice(0,50000))||html.includes("\0"))throw Error("invalid_html");
  warnings=H.warnings(html);
 }else if(bytes.length<4||bytes[0]!==0x50||bytes[1]!==0x4b||bytes[2]!==3||bytes[3]!==4)throw Error("invalid_word");
 return {id:path.split("/").at(-1).slice(0,-4),name,size,sha256:createHash("sha256").update(bytes).digest("hex"),warnings};
}
const esc=x=>String(x??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const js=x=>JSON.stringify(x).replace(/</g,"\\u003c").replace(/>/g,"\\u003e").replace(/&/g,"\\u0026").replace(/\u2028/g,"\\u2028").replace(/\u2029/g,"\\u2029");
export function uploadedCSP(origin){
 if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(origin))throw Error("invalid_storage_origin");
 return "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob: https://fonts.gstatic.com; connect-src "+origin+" blob:; frame-src blob: data:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-ancestors 'none'; sandbox allow-scripts";
}
// Trusted shell only. Private storage gives a short signed read for the approved immutable snapshot.
// The uploaded document runs only in a child frame, never in the site/GW origin.
export function uploadedDocument(title,meta,signedUrl,canonical,version){
 return '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><link rel="canonical" href="'+esc(canonical)+'"><meta name="lp-version" content="'+esc(version)+'"><style>html,body{margin:0;height:100%;font-family:sans-serif}iframe{display:block;border:0;width:100%;height:100%}#status{padding:1em}</style></head><body><p id="status" role="status">ページを読み込んでいます…</p><iframe hidden title="'+esc(title)+'" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe><script>(async()=>{const status=document.getElementById("status"),frame=document.querySelector("iframe");try{const r=await fetch('+js(signedUrl)+',{credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer"});if(!r.ok)throw Error();const bytes=await r.arrayBuffer();if(bytes.byteLength!=='+meta.size+')throw Error();const digest=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),b=>b.toString(16).padStart(2,"0")).join("");if(digest!=='+js(meta.sha256)+')throw Error();const html=new TextDecoder("utf-8",{fatal:true}).decode(bytes);frame.srcdoc='+js('<!doctype html><meta http-equiv="Content-Security-Policy" content="'+H.innerCSP+'"><meta name="referrer" content="no-referrer">')+'+html.replace(/^\\s*<!doctype\\s+html[^>]*>/i,"");frame.hidden=false;status.hidden=true;}catch{status.textContent="現在ページを表示できません。再読み込みしてください。";}})();</script></body></html>';
}

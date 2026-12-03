import {createHash} from "node:crypto";
import "../js/marketing-html-upload.js";
const H=globalThis.MarketingHTMLUpload;
export const BUCKET="gw-marketing-files";
export const MAX_BYTES=H.MAX_BYTES;
export const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function validName(kind,name){return typeof name==="string"&&name.length>0&&name.length<=200&&!/[\u0000-\u001f/\\]/.test(name)&&(kind==="html"?/\.html?$/i.test(name):kind==="word"?/\.docx$/i.test(name):false);}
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
// SHA-256 fallback for opaque sandbox origins where SubtleCrypto is unavailable.
export async function sha256Hex(input){
 if(globalThis.crypto?.subtle)return Array.from(new Uint8Array(await globalThis.crypto.subtle.digest("SHA-256",input)),x=>x.toString(16).padStart(2,"0")).join("");
 const K=[0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
 const h=new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]),n=new Uint8Array(input),p=new Uint8Array(Math.ceil((n.length+9)/64)*64);p.set(n);p[n.length]=128;const v=new DataView(p.buffer),w=new Uint32Array(64),r=(x,k)=>(x>>>k)|(x<<(32-k));v.setUint32(p.length-4,n.length*8,false);
 for(let off=0;off<p.length;off+=64){
  for(let i=0;i<16;i++)w[i]=v.getUint32(off+i*4,false);
  for(let i=16;i<64;i++){const a=w[i-15],b=w[i-2];w[i]=w[i-16]+(r(a,7)^r(a,18)^(a>>>3))+w[i-7]+(r(b,17)^r(b,19)^(b>>>10));}
  let [a,b,c,d,e,f,g,j]=h;
  for(let i=0;i<64;i++){const t=(j+(r(e,6)^r(e,11)^r(e,25))+((e&f)^(~e&g))+K[i]+w[i])>>>0,u=((r(a,2)^r(a,13)^r(a,22))+((a&b)^(a&c)^(b&c)))>>>0;j=g;g=f;f=e;e=(d+t)>>>0;d=c;c=b;b=a;a=(t+u)>>>0;}
  [a,b,c,d,e,f,g,j].forEach((x,i)=>h[i]+=x);
 }
 return Array.from(h,x=>x.toString(16).padStart(8,"0")).join("");
}
// Trusted shell only. Private storage gives a short signed read for the approved immutable snapshot.
// The uploaded document runs only in a child frame, never in the site/GW origin.
export function uploadedDocument(title,meta,signedUrl,canonical,version){
 return '<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>'+esc(title)+'</title><link rel="canonical" href="'+esc(canonical)+'"><meta name="lp-version" content="'+esc(version)+'"><style>html,body{margin:0;height:100%;font-family:sans-serif}iframe{display:block;border:0;width:100%;height:100%}[hidden]{display:none!important}#status{padding:1em}</style></head><body><p id="status" role="status">ページを読み込んでいます…</p><iframe hidden title="'+esc(title)+'" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe><script>(async()=>{const status=document.getElementById("status"),frame=document.querySelector("iframe");try{const r=await fetch('+js(signedUrl)+',{credentials:"omit",cache:"no-store",referrerPolicy:"no-referrer"});if(!r.ok)throw Error();const bytes=await r.arrayBuffer();if(bytes.byteLength!=='+meta.size+')throw Error();const digest=await ('+sha256Hex.toString()+')(bytes);if(digest!=='+js(meta.sha256)+')throw Error();const html=new TextDecoder("utf-8",{fatal:true}).decode(bytes);frame.srcdoc='+js('<!doctype html><meta http-equiv="Content-Security-Policy" content="'+H.innerCSP+'"><meta name="referrer" content="no-referrer">')+'+html.replace(/^\\s*<!doctype\\s+html[^>]*>/i,"");frame.hidden=false;status.hidden=true;}catch{status.textContent="現在ページを表示できません。再読み込みしてください。";}})();</script></body></html>';
}

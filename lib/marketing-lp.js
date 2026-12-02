import {safeUrl,renderLP} from "../js/marketing-lp-template.js";
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LP_TABLE="gw_marketing_lps";
const limits={title:120,summary:1200,body:12000,cta:50,url:1800,company:200};
const validText=(x,max)=>typeof x==="string"&&x.length<=max;
export function sanitizeLP(raw){
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||!["event","service","career"].includes(raw.theme))return null;
 const clean={theme:raw.theme};
 for(const [key,max] of Object.entries(limits)){
  if(!validText(raw[key],max))return null;clean[key]=raw[key].trim();
 }
 if(clean.url&&!safeUrl(clean.url))return null;
 if(!Array.isArray(raw.features)||raw.features.length!==3)return null;
 clean.features=[];
 for(const f of raw.features){
  if(!f||!validText(f.title,120)||!validText(f.body,3000))return null;
  clean.features.push({title:f.title.trim(),body:f.body.trim()});
 }
 const photo=raw.photo||"";
 if(typeof photo!=="string"||photo.length>900000)return null;
 if(photo){
  if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo))return null;
  const b64=photo.slice(23);const bytes=Buffer.from(b64,"base64");
  if(bytes.length<4||bytes.toString("base64")!==b64||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)return null;
 }
 clean.photo=photo;
 return Buffer.byteLength(JSON.stringify(clean))<=1050000?clean:null;
}
export function publishable(d){return Boolean(d?.title&&d.summary&&d.company&&d.cta&&safeUrl(d.url));}
export function publicConfig(env=process.env){
 const tenant=env.MARKETING_SITE_PUBLISH_TENANT_ID;
 if(env.VERCEL_ENV!=="production"||env.MARKETING_LP_PUBLIC_ENABLED!=="true"||!UUID.test(tenant||""))return null;
 // The default is deliberately off until the operator approves the public domain.
 const url=safeUrl(env.MARKETING_LP_PUBLIC_ORIGIN);
 if(!url)return null;
 const u=new URL(url);if(u.pathname!=="/"||u.search||u.hash)return null;
 return {tenant:tenant.toLowerCase(),origin:u.origin};
}
export function publicUrl(config,id){return config&&UUID.test(id||"")?config.origin+"/lp/"+id:null;}
export function publicDocument(row){const p=sanitizeLP(row?.published);return publishable(p)?renderLP(p,false):null;}

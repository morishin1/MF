import jpeg from "jpeg-js";
import {safeUrl,renderLP} from "../js/marketing-lp-template.js";
import {sites,plannedUrl} from "../js/marketing-lp-sites.js";
export const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const LP_TABLE="gw_marketing_lps";
const limits={title:120,summary:1200,body:12000,cta:50,url:1800,company:200};
const validText=(x,max)=>typeof x==="string"&&x.length<=max;
export function sanitizeLP(raw,normalizePhoto=false){
 if(!raw||typeof raw!=="object"||Array.isArray(raw)||!["event","service","career"].includes(raw.theme))return null;
 const clean={theme:raw.theme};
 for(const [key,max] of Object.entries(limits)){
  if(!validText(raw[key],max))return null;clean[key]=raw[key].trim();
 }
 for(const [key,max] of Object.entries({subtitle:120,alt:250,seoTitle:120,description:300})){
  if(raw[key]!==undefined&&!validText(raw[key],max))return null;
  clean[key]=(raw[key]||"").trim();
 }
 if(clean.url&&!safeUrl(clean.url))return null;
 if(!Array.isArray(raw.features)||raw.features.length!==3)return null;
 clean.features=[];
 for(const f of raw.features){
  if(!f||!validText(f.title,120)||!validText(f.body,3000))return null;
  clean.features.push({title:f.title.trim(),body:f.body.trim()});
 }
 let photo=raw.photo||"";
 if(typeof photo!=="string"||photo.length>900000)return null;
 if(photo){
  if(!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo))return null;
  const b64=photo.slice(23);const bytes=Buffer.from(b64,"base64");
  if(bytes.length<4||bytes.toString("base64")!==b64||bytes[0]!==255||bytes[1]!==216||bytes[2]!==255||bytes[bytes.length-2]!==255||bytes[bytes.length-1]!==217)return null;
  if(normalizePhoto){
   try{
    const decoded=jpeg.decode(bytes,{maxResolutionInMP:3,maxMemoryUsageInMB:64,tolerantDecoding:false,useTArray:true});
    if(decoded.width>1600||decoded.height>1600)return null;
    photo="data:image/jpeg;base64,"+jpeg.encode({width:decoded.width,height:decoded.height,data:decoded.data},80).data.toString("base64");
    if(photo.length>900000)return null;
   }catch{return null;}
  }
 }
 clean.photo=photo;
 return Buffer.byteLength(JSON.stringify(clean))<=1050000?clean:null;
}
export function publishable(d){
 if(!d?.title||!d.summary||!d.company||!d.cta||!safeUrl(d.url)||(d.photo&&!d.alt))return false;
 return !/公開不可|(?:^|[：:\s])(?:要確認|未定|公開前に入力)(?:$|[、。\s])/.test([d.title,d.subtitle,d.summary,d.body,d.cta,d.company,...d.features.flatMap(f=>[f.title,f.body])].join("\n"));
}
export function routeConfig(site,env=process.env){
 const tenant=env.MARKETING_SITE_PUBLISH_TENANT_ID;
 if(env.VERCEL_ENV!=="production"||!UUID.test(tenant||"")||!Object.hasOwn(sites,site)||!sites[site].adapter)return null;
 return {tenant:tenant.toLowerCase(),site,brand:sites[site].name};
}
export function publicConfig(site,env=process.env){
 const enabled=(env.MARKETING_LP_ENABLED_SITES||"").split(",").map(s=>s.trim());
 return enabled.includes(site)?routeConfig(site,env):null;
}
export function publicUrl(config,slug){return config?plannedUrl(config.site,slug):null;}
export function publicDocument(row,publication){const p=sanitizeLP(row?.published);return publishable(p)?renderLP(p,false,publication):null;}

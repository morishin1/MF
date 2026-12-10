import {createHash} from "node:crypto";
import "../js/marketing-html-upload.js";
const H=globalThis.MarketingHTMLUpload;
export const BUCKET="gw-marketing-files";
export const MAX_BYTES=H.MAX_BYTES;
export const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export function validName(kind,name){return typeof name==="string"&&name.length>0&&name.length<=200&&!/[\u0000-\u001f/\\]/.test(name)&&(kind==="html"?/\.html?$/i.test(name):kind==="word"?/\.docx$/i.test(name):kind==="pdf"?/\.pdf$/i.test(name):false);}
export function assetPath(tenant,user,pr,kind,id){
 if(![tenant,user,pr,id].every(v=>UUID.test(v||""))||!["html","word","pdf"].includes(kind))throw Error("invalid_reference");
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
 }else if(kind==="pdf"){
  if(bytes.length<12||!/^%PDF-\d\.\d/.test(bytes.subarray(0,8).toString("ascii"))||! /%%EOF\s*$/.test(bytes.subarray(-2048).toString("latin1")))throw Error("invalid_pdf");
 }else if(bytes.length<4||bytes[0]!==0x50||bytes[1]!==0x4b||bytes[2]!==3||bytes[3]!==4)throw Error("invalid_word");
 return {id:path.split("/").at(-1).slice(0,-4),name,size,sha256:createHash("sha256").update(bytes).digest("hex"),warnings};
}

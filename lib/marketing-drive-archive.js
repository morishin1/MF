// Private, immutable Drive archive for marketing uploads. No Drive delete or permission writes.
import {createHash,randomBytes} from "node:crypto";
import {getAccessToken,hasCredentials} from "./gdrive.js";
import {BUCKET,UUID,assetPath,validateAsset} from "./marketing-file-assets.js";
const API="https://www.googleapis.com/drive/v3", UPLOAD="https://www.googleapis.com/upload/drive/v3";
const driveId=x=>typeof x==="string"&&/^[A-Za-z0-9_-]{10,200}$/.test(x);
const MIME={word:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",pdf:"application/pdf",html:"text/html"};
const hash=(b,alg)=>createHash(alg).update(b).digest("hex");
export function archiveFolder(tenant,env=process.env){
 if(env.VERCEL_ENV!=="production"||!UUID.test(tenant||"")||env.GDRIVE_MARKETING_TENANT_ID!==tenant)return null;
 const id=env.GDRIVE_MARKETING_FOLDER_ID;
 if(!driveId(id))throw Error("marketing_drive_config");
 return id;
}
async function request(url,token,opts={},read=fetch){
 const r=await read(url,{...opts,signal:AbortSignal.timeout(25000),headers:{Authorization:"Bearer "+token,...opts.headers}});
 const data=await r.json().catch(()=>({}));return {ok:r.ok,status:r.status,data};
}
export async function archiveStatus(tenant,{env=process.env,credentials=hasCredentials,token=getAccessToken,read=fetch}={}){
 try{
  const folder=archiveFolder(tenant,env);
  if(!folder)return {configured:false,ready:false};
  if(!credentials())return {configured:true,ready:false};
  const r=await request(API+"/files/"+encodeURIComponent(folder)+"?supportsAllDrives=true&fields=id,mimeType,trashed,capabilities(canAddChildren)",await token(),{},read);
  return {configured:true,ready:r.ok&&r.data.id===folder&&r.data.mimeType==="application/vnd.google-apps.folder"&&!r.data.trashed&&r.data.capabilities?.canAddChildren===true};
 }catch{return {configured:true,ready:false};}
}
const reservationKey=path=>path+".drive.json";
async function getReservation(store,key){
 const r=await store.download(key);
 if(r.error||!r.data)return null;
 if(r.data.size>8192)throw Error("drive_reservation_invalid");
 return JSON.parse(await r.data.text());
}
function verifyReservation(r,folder,meta){
 if(!r||!driveId(r.driveId)||r.folder!==folder||r.sha256!==meta.sha256||r.size!==meta.size||r.assetId!==meta.id)throw Error("drive_reservation_conflict");
 return r;
}
const metadataFields="id,parents,trashed,size,md5Checksum,mimeType,webViewLink";
export async function archiveAsset(sb,{tenant,author,pr,kind,asset},{env=process.env,token=getAccessToken,read=fetch}={}){
 const folder=archiveFolder(tenant,env);
 if(!folder)return null;
 const meta=validateAsset(asset,kind);
 if(!meta||!MIME[kind])throw Error("drive_invalid_asset");
 const path=assetPath(tenant,author,pr,kind,meta.id),key=reservationKey(path),store=sb.storage.from(BUCKET);
 const stored=await store.download(path);
 if(stored.error||!stored.data||stored.data.size!==meta.size)throw Error("drive_original_unavailable");
 const bytes=Buffer.from(await stored.data.arrayBuffer());
 if(bytes.length!==meta.size||hash(bytes,"sha256")!==meta.sha256)throw Error("drive_original_mismatch");
 const md5=hash(bytes,"md5"),access=await token();
 let reservation=await getReservation(store,key);
 if(!reservation){
  const generated=await request(API+"/files/generateIds?count=1&space=drive&type=files",access,{},read);
  if(!generated.ok||!driveId(generated.data.ids?.[0]))throw Error("drive_id_unavailable");
  const candidate={driveId:generated.data.ids[0],folder,assetId:meta.id,size:meta.size,sha256:meta.sha256};
  // A private Storage object is the durable reservation. Never overwrite: racing attempts
  // must use the winning pre-generated Google ID before any upload to Drive.
  const put=await store.upload(key,Buffer.from(JSON.stringify(candidate)),{contentType:"application/octet-stream",upsert:false});
  reservation=put.error?await getReservation(store,key):candidate;
 }
 const r=verifyReservation(reservation,folder,meta),id=r.driveId;
 const get=()=>request(API+"/files/"+encodeURIComponent(id)+"?supportsAllDrives=true&fields="+metadataFields,access,{},read);
 let result=await get();
 if(result.status===404){
  const boundary="gwmarketing"+randomBytes(12).toString("hex");
  const name=meta.name.replace(/[\u0000-\u001f/\\]/g,"_");
  const metadata={id,name,mimeType:MIME[kind],parents:[folder]};
  const head=Buffer.from("--"+boundary+"\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n"+JSON.stringify(metadata)+"\r\n--"+boundary+"\r\nContent-Type: "+MIME[kind]+"\r\n\r\n");
  const tail=Buffer.from("\r\n--"+boundary+"--\r\n");
  const uploaded=await request(UPLOAD+"/files?uploadType=multipart&supportsAllDrives=true&fields="+metadataFields,access,{method:"POST",headers:{"Content-Type":"multipart/related; boundary="+boundary},body:Buffer.concat([head,bytes,tail])},read);
  if(!uploaded.ok&&uploaded.status!==409)throw Error("drive_upload_failed");
  result=await get();
 }
 const d=result.data;
 if(!result.ok||d.id!==id||d.trashed||!d.parents?.includes(folder)||Number(d.size)!==meta.size||d.md5Checksum!==md5||d.mimeType!==MIME[kind])throw Error("drive_archive_unverified");
 return {id,saved_at:new Date().toISOString()};
}
export async function archivePrFiles(sb,{tenant,author,pr,payload},deps){
 if(!archiveFolder(tenant,deps?.env||process.env))return;
 const save=(kind,asset)=>archiveAsset(sb,{tenant,author,pr,kind,asset},deps);
 for(const kind of ["word","pdf"])if(payload?.file_assets?.[kind])await save(kind,payload.file_assets[kind]);
 const result=await sb.from("gw_marketing_lps").select("draft,published").eq("tenant_id",tenant).eq("created_by",author).eq("pr_id",pr).limit(101);
 if(result.error||!Array.isArray(result.data)||result.data.length>100)throw Error("drive_lp_list_unavailable");
 const seen=new Set();
 for(const lp of result.data)for(const asset of [lp.draft?.upload,lp.published?.upload]){
  if(asset&&!seen.has(asset.id)){await save("html",asset);seen.add(asset.id);}
 }
 // Existing Drive references already point to originals; they are never trashed or moved.
}

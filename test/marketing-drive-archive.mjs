import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {archiveFolder,archiveStatus,archiveAsset,archivePrFiles} from "../lib/marketing-drive-archive.js";
import {assetPath} from "../lib/marketing-file-assets.js";
const [tenant,author,pr,id]=[1,2,3,4].map(x=>"00000000-0000-4000-8000-00000000000"+x);
const folder="fixture-folder-id",env={VERCEL_ENV:"production",GDRIVE_MARKETING_TENANT_ID:tenant,GDRIVE_MARKETING_FOLDER_ID:folder};
const data=Buffer.from("%PDF-1.4\n%%EOF\n"),hash=(a)=>createHash(a).update(data).digest("hex"),asset={id,name:"原稿.pdf",size:data.length,sha256:hash("sha256"),warnings:[]};
const path=assetPath(tenant,author,pr,"pdf",id),files=new Map([[path,new Blob([data])]]);
const sb={storage:{from:()=>({download:async key=>files.has(key)?{data:files.get(key)}:{error:{message:"missing"}},upload:async(key,value,o)=>{assert.equal(o.upsert,false);if(files.has(key))return {error:{message:"exists"}};files.set(key,new Blob([value]));return {data:{path:key}};}})},from:()=>({select(){return this},eq(){return this},limit:async()=>({data:[]})})};
let created=null,creates=0,generates=0,fail=false;
const response=(status,json)=>new Response(JSON.stringify(json),{status,headers:{"Content-Type":"application/json"}});
const read=async(url,o)=>{
 assert.equal(o.headers.Authorization,"Bearer fixture-token");
 assert.notEqual(o.method,"DELETE");assert.notEqual(o.method,"PATCH");
 if(url.includes("generateIds")){generates++;return response(200,{ids:["fixture-generated-id"]});}
 if(url.includes("/upload/")){
  creates++;if(fail)return response(503,{});assert.ok(o.body.includes(data));assert.ok(o.body.includes(Buffer.from('"id":"fixture-generated-id"')));
  created={id:"fixture-generated-id",parents:[folder],mimeType:"application/pdf",size:String(data.length),md5Checksum:hash("md5"),trashed:false};return response(200,created);
 }
 if(url.includes("/files/"+folder))return response(200,{id:folder,mimeType:"application/vnd.google-apps.folder",capabilities:{canAddChildren:true}});
 if(url.includes("/files/fixture-generated-id"))return created?response(200,created):response(404,{});
 throw Error("unexpected URL");
};
const deps={env,token:async()=>"fixture-token",read,credentials:()=>true};
assert.equal(archiveFolder(tenant,env),folder);
assert.equal(archiveFolder(author,env),null);
assert.equal(archiveFolder(tenant,{...env,VERCEL_ENV:"preview"}),null);
assert.deepEqual(await archiveStatus(tenant,deps),{configured:true,ready:true});
assert.deepEqual(await archiveStatus(author,deps),{configured:false,ready:false});
fail=true;await assert.rejects(archiveAsset(sb,{tenant,author,pr,kind:"pdf",asset},deps),/drive_upload_failed/);
assert.equal(generates,1);assert.ok(files.has(path+".drive.json"));
fail=false;const first=await archiveAsset(sb,{tenant,author,pr,kind:"pdf",asset},deps);
assert.equal(first.id,"fixture-generated-id");assert.equal(generates,1);assert.equal(creates,2);
await archiveAsset(sb,{tenant,author,pr,kind:"pdf",asset},deps);assert.equal(creates,2);
await archivePrFiles(sb,{tenant,author,pr,payload:{file_assets:{pdf:asset}}},deps);assert.equal(creates,2);
created.md5Checksum="bad";await assert.rejects(archiveAsset(sb,{tenant,author,pr,kind:"pdf",asset},deps),/drive_archive_unverified/);
assert.equal(creates,2);
assert.equal(await archiveAsset(sb,{tenant:author,author,pr,kind:"pdf",asset},deps),null);
console.log("Marketing archive: tenant isolation, private reservation, retries, checksum verification, no Drive deletes passed.");

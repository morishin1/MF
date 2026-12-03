// Public adapter endpoint. The fixed site and slug select only the approved snapshot.
import {admin} from "../../lib/supabase.js";
import {LP_TABLE,routeConfig,publicConfig,publicDocument,publicUrl} from "../../lib/marketing-lp.js";
import {validSlug} from "../../js/marketing-lp-sites.js";
import {BUCKET,assetPath,validateAsset,uploadedDocument,uploadedCSP} from "../../lib/marketing-file-assets.js";
export default async function handler(req,res){
 res.setHeader("Cache-Control","private, no-store, max-age=0");
 res.setHeader("X-Content-Type-Options","nosniff");
 res.setHeader("Referrer-Policy","no-referrer");
 res.setHeader("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-top-navigation-by-user-activation");
 const reply=(status,body,type="text/plain; charset=utf-8")=>{res.statusCode=status;res.setHeader("Content-Type",type);res.end(req.method==="HEAD"?"":body);};
 if(!["GET","HEAD"].includes(req.method)){res.setHeader("Allow","GET, HEAD");return reply(405,"Method not allowed");}
 const q=new URL(req.url||"/","https://localhost").searchParams,site=q.get("site"),slug=q.get("slug");
 if(!routeConfig(site)||!validSlug(slug))return reply(404,"ページが見つかりません");
 res.setHeader("X-GW-LP-Source",site);
 // Verify the installed site route while publication is still disabled.
 const config=publicConfig(site);
 if(!config)return reply(404,"ページが見つかりません");
 try{
  const {data,error}=await admin().from(LP_TABLE).select("published,published_version,tenant_id,created_by,pr_id").eq("tenant_id",config.tenant).eq("site_id",site).eq("slug",slug).not("published_at","is",null).maybeSingle();
  if(error)return reply(503,"現在ページを表示できません");
  const upload=validateAsset(data?.published?.upload,"html");
  if(upload){
   if(site!=="corp"||upload.warnings.length||q.has("asset"))return reply(404,"ページが見つかりません");
   const path=assetPath(data.tenant_id,data.created_by,data.pr_id,"html",upload.id);
   const signed=await admin().storage.from(BUCKET).createSignedUrl(path,180);
   if(signed.error||!signed.data?.signedUrl)return reply(503,"現在ページを表示できません");
   const origin=new URL(signed.data.signedUrl).origin;
   if(!/^https:\/\/[a-z0-9]+\.supabase\.co$/.test(origin))return reply(503,"現在ページを表示できません");
   res.setHeader("X-GW-LP-Mode","upload");res.setHeader("X-GW-LP-Storage-Origin",origin);
   res.setHeader("Content-Security-Policy",uploadedCSP(origin));
   return reply(200,uploadedDocument(data.published.title,upload,signed.data.signedUrl,publicUrl(config,slug),data.published_version),"text/html; charset=utf-8");
  }
  const imageUrl="https://gw.8grp.co.jp/api/marketing/lp-public?"+new URLSearchParams({site,slug,asset:"image"});
  if(q.get("asset")==="image"){
   const photo=data?.published?.photo;
   if(typeof photo!=="string"||!/^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/.test(photo))return reply(404,"写真がありません");
   return reply(200,Buffer.from(photo.slice(23),"base64"),"image/jpeg");
  }
  const html=publicDocument(data,{imageUrl:data?.published?.photo?imageUrl:null,url:publicUrl(config,slug),version:data?.published_version,brand:config.brand});
  if(!html)return reply(404,"ページが見つかりません");
  return reply(200,html,"text/html; charset=utf-8");
 }catch{return reply(503,"現在ページを表示できません");}
}

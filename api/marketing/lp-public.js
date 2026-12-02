// Public HTML only; never returns PR data, owner IDs, internal fields, or LP drafts.
import {admin} from "../../lib/supabase.js";
import {UUID,LP_TABLE,publicConfig,publicDocument} from "../../lib/marketing-lp.js";
export default async function handler(req,res){
 res.setHeader("Cache-Control","private, no-store, max-age=0");
 res.setHeader("X-Content-Type-Options","nosniff");
 res.setHeader("Referrer-Policy","no-referrer");
 res.setHeader("X-Frame-Options","DENY");
 res.setHeader("Content-Security-Policy","default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox allow-top-navigation-by-user-activation");
 const reply=(status,body,type="text/plain; charset=utf-8")=>{res.statusCode=status;res.setHeader("Content-Type",type);res.end(req.method==="HEAD"?"":body);};
 if(!["GET","HEAD"].includes(req.method)){res.setHeader("Allow","GET, HEAD");return reply(405,"Method not allowed");}
 const config=publicConfig();
 const id=new URL(req.url||"/","https://localhost").searchParams.get("id");
 if(!config||!UUID.test(id||""))return reply(404,"ページが見つかりません");
 try{
  const {data,error}=await admin().from(LP_TABLE).select("published").eq("tenant_id",config.tenant).eq("id",id).not("published_at","is",null).maybeSingle();
  if(error)return reply(503,"現在ページを表示できません");
  const html=publicDocument(data);
  if(!html)return reply(404,"ページが見つかりません");
  return reply(200,html,"text/html; charset=utf-8");
 }catch{return reply(503,"現在ページを表示できません");}
}

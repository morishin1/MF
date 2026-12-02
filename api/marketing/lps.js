// Own PR -> private LP draft -> explicitly confirmed public snapshot.
import {json,readJson,methodNotAllowed,dbSetupHint} from "../../lib/http.js";
import {requireUser} from "../../lib/auth.js";
import {gwContext,accessOf} from "../../lib/gw.js";
import {admin} from "../../lib/supabase.js";
import {UUID,LP_TABLE,sanitizeLP,publishable,publicConfig,publicUrl} from "../../lib/marketing-lp.js";
const FIELDS="id,pr_id,version,draft,published_at,published_version,updated_at";
const fail=(res,e)=>json(res,dbSetupHint(e,"db/proposal_marketing_lps.sql")?503:500,{error:dbSetupHint(e,"db/proposal_marketing_lps.sql")?"not_ready":"db_error",hint:"LP保存先または接続を確認してください。"});
export default async function handler(req,res){
 res.setHeader("Cache-Control","no-store");
 if(!["GET","POST"].includes(req.method))return methodNotAllowed(res,["GET","POST"]);
 const user=await requireUser(req,res);if(!user)return;
 const ctx=await gwContext(user.id);
 if(!ctx.tenantId||!accessOf(ctx).marketing)return json(res,403,{error:"forbidden"});
 const body=req.method==="POST"?await readJson(req):null;
 const id=req.method==="GET"?new URL(req.url||"/","https://localhost").searchParams.get("pr"):body?.pr;
 if(!UUID.test(id||""))return json(res,400,{error:"invalid_pr"});
 const sb=admin();
 const {data:pr,error:pe}=await sb.from("gw_marketing_pr_drafts").select("id,status").eq("tenant_id",ctx.tenantId).eq("created_by",user.id).eq("id",id).maybeSingle();
 if(pe)return fail(res,pe);
 if(!pr)return json(res,404,{error:"not_found"});
 const config=publicConfig();
 const role=ctx.isAdmin||(ctx.roles||[]).includes("owner");
 const tenantOk=config&&config.tenant===ctx.tenantId.toLowerCase();
 const production=process.env.VERCEL_ENV==="production";
 const canPublish=Boolean(production&&role&&tenantOk&&pr.status==="registered");
 const canUnpublish=Boolean(production&&role);
 const scoped=()=>sb.from(LP_TABLE).select(FIELDS).eq("tenant_id",ctx.tenantId).eq("created_by",user.id).eq("pr_id",id);
 const {data:old,error:oe}=await scoped().maybeSingle();
 if(oe)return fail(res,oe);
 const shaped=row=>row?{id:row.id,pr:row.pr_id,version:row.version,draft:row.draft,publishedAt:row.published_at,publishedVersion:row.published_version,updatedAt:row.updated_at,url:row.published_at&&tenantOk?publicUrl(config,row.id):null}:null;
 const reply=row=>json(res,200,{ready:true,canSave:production,canPublish,canUnpublish,item:shaped(row),reason:!production?"確認環境は読み取りのみです。":!role?"公開には原稿本人の管理者・owner権限が必要です。":!tenantOk?"公開先の管理者設定が未完了です。":pr.status!=="registered"?"先にPR原稿を社内本登録してください。":null});
 if(req.method==="GET")return reply(old);
 if(!production)return json(res,403,{error:"preview_read_only",hint:"確認環境では保存・公開できません。"});
 if(!["save","publish","unpublish"].includes(body?.action))return json(res,400,{error:"invalid_action"});
 if((old&&body.version!==old.version)||(!old&&body.version!==null))return json(res,409,{error:"conflict",hint:"LPが変更されています。再読込してください。"});
 const now=new Date().toISOString();
 const conflict=()=>json(res,409,{error:"conflict",hint:"別の操作でLPが変更されました。再読込してください。"});
 const mutate=async patch=>{
  const {data,error}=await sb.from(LP_TABLE).update({...patch,version:old.version+1,updated_at:now}).eq("tenant_id",ctx.tenantId).eq("created_by",user.id).eq("pr_id",id).eq("id",old.id).eq("version",old.version).select(FIELDS).maybeSingle();
  if(error)return fail(res,error);if(!data)return conflict();return reply(data);
 };
 if(body.action==="save"){
  const draft=sanitizeLP(body.draft);
  if(!draft)return json(res,400,{error:"invalid_payload",hint:"画像サイズ・文章・URLを確認してください。"});
  if(old)return mutate({draft});
  const {data,error}=await sb.from(LP_TABLE).insert({tenant_id:ctx.tenantId,created_by:user.id,pr_id:id,draft}).select(FIELDS).single();
  if(error)return error.code==="23505"?conflict():fail(res,error);return reply(data);
 }
 if(!old||body.confirmed!==true)return json(res,409,{error:"confirmation_required",hint:"保存済みLPを確認してから操作してください。"});
 if(body.action==="unpublish"){
  if(!canUnpublish)return json(res,403,{error:"forbidden"});
  return mutate({published:null,published_at:null,published_version:null});
 }
 if(!canPublish)return json(res,403,{error:"publication_disabled",hint:"PR本登録・公開権限・公開先設定を確認してください。"});
 const clean=sanitizeLP(old.draft);
 if(!publishable(clean))return json(res,422,{error:"invalid_publication",hint:"見出し・概要・会社名・ボタン・HTTPSのURLが必須です。"});
 return mutate({published:clean,published_at:now,published_version:old.version+1});
}

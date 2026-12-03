import {isDeepStrictEqual} from "node:util";
import {json,readJson,methodNotAllowed,dbSetupHint} from "../../lib/http.js";
import {requireUser} from "../../lib/auth.js";
import {gwContext,accessOf} from "../../lib/gw.js";
import {admin} from "../../lib/supabase.js";
import {fetchLpPageviews} from "../../lib/ga4.js";
import {UUID,LP_TABLE,sanitizeLP,publishable,publicConfig} from "../../lib/marketing-lp.js";
import {sites,validSlug,plannedUrl} from "../../js/marketing-lp-sites.js";
import {validateAsset,checkStored,assetPath} from "../../lib/marketing-file-assets.js";

const META="id,pr_id,site_id,slug,is_default,version,draft_version,state,published_at,published_version,verified_at,updated_at";
const FIELDS=META+",draft";
const conflict={error:"conflict",hint:"保存内容またはURLが競合しています。再読込して別のページ名を選んでください。"};
function shape(row,tenant){
 if(!row)return null;
 const config=publicConfig(row.site_id);
 return {id:row.id,pr:row.pr_id,site:row.site_id,slug:row.slug,title:row.title||row.draft?.title,version:row.version,
  state:row.state,draft:row.draft,uploaded:!!(row.upload||row.draft?.upload),upload:row.upload||row.draft?.upload||null,updatedAt:row.updated_at,publishedAt:row.published_at,publishedVersion:row.published_version,
  hasChanges:!!row.published_at&&row.published_version!==row.draft_version,
  url:row.state==="live"&&row.verified_at&&config?.tenant===tenant?plannedUrl(row.site_id,row.slug):null};
}
export async function verifyRoute(row,read=fetch){
 const url=plannedUrl(row.site_id,row.slug);
 const stopping=!row.published_at;
 try{
  const response=await read(url,{redirect:"error",cache:"no-store",signal:AbortSignal.timeout(6500)});
  if(response.headers.get("x-gw-lp-site")!==row.site_id)return false;
  if((row.draft?.upload||row.published?.upload)&&response.headers.get("x-gw-lp-upload")!=="1")return false;
  if(stopping)return [404,410].includes(response.status);
  if(response.status!==200||!response.headers.get("content-type")?.includes("text/html"))return false;
  const text=await response.text();
  return text.includes('<meta name="lp-version" content="'+row.published_version+'">')&&text.includes('<link rel="canonical" href="'+url+'">');
 }catch{return false;}
}
export default async function handler(req,res){
 res.setHeader("Cache-Control","no-store");
 if(!["GET","POST"].includes(req.method))return methodNotAllowed(res,["GET","POST"]);
 const user=await requireUser(req,res);if(!user)return;
 const ctx=await gwContext(user.id);
 if(!ctx.tenantId||!accessOf(ctx).marketing)return json(res,403,{error:"forbidden"});
 const sb=admin(),q=new URL(req.url||"/","https://localhost").searchParams;
 const get=req.method==="GET",body=get?{}:await readJson(req);
 const fail=e=>json(res,e?.code==="23505"?409:dbSetupHint(e,"db/proposal_marketing_lps.sql")?503:500,
  e?.code==="23505"?conflict:{error:"db_error",hint:"LP保存先の準備・接続状態を確認してください。"});
 const owned=query=>query.eq("tenant_id",ctx.tenantId).eq("created_by",user.id);
 const production=process.env.VERCEL_ENV==="production";
 if(!get&&!production)return json(res,403,{error:"preview_read_only",hint:"確認環境は読み取り専用です。"});
 if(get&&q.get("metric")==="live"){
  const enabled=Object.keys(sites).filter(site=>publicConfig(site)?.tenant===ctx.tenantId);
  const result=await owned(sb.from(LP_TABLE).select("id",{head:true,count:"exact"})).eq("state","live").in("site_id",enabled.length?enabled:["none"]);
  if(result.error)return fail(result.error);
  return json(res,200,{live:result.count,scope:"own"});
 }
 if(get&&q.has("prIds")){
 const ids=[...new Set(q.get("prIds").split(","))];
 if(!ids.length||ids.length>40||ids.some(id=>!UUID.test(id)))return json(res,400,{error:"invalid_reference"});
 const {data,error}=await owned(sb.from(LP_TABLE).select(META+",title:draft->>title,upload:draft->upload")).in("pr_id",ids).neq("state","archived").order("updated_at",{ascending:false}).limit(501);
 if(error)return fail(error);
 if(data.length>500)return json(res,409,{error:"list_limit",hint:"関連LPが多いためLP管理で確認してください。"});
 return json(res,200,{items:data.map(row=>shape(row,ctx.tenantId)),scope:"own"});
}
 if(get&&q.get("list")==="1"){
  const page=Number(q.get("page")||0);
  if(!Number.isSafeInteger(page)||page<0||page>10000)return json(res,400,{error:"invalid_page"});
  let query=owned(sb.from(LP_TABLE).select(META+",title:draft->>title,upload:draft->upload")).neq("state","archived");
  const site=q.get("site"),state=q.get("state"),search=q.get("search")?.trim();
  if(site&&Object.hasOwn(sites,site))query=query.eq("site_id",site);
  if(state){
   const states={draft:["draft"],review:["review","verifying","stopping"],live:["live"],stopped:["stopped"],failed:["failed","stop_failed"]};
   if(!Object.hasOwn(states,state))return json(res,400,{error:"invalid_state"});
   query=query.in("state",states[state]);
  }
  if(search)query=query.ilike("draft->>title","%"+search.slice(0,120).replace(/[\\%_]/g,"\\$&")+"%");
  const {data,error}=await query.order("updated_at",{ascending:false}).order("id").range(page*25,page*25+25);
  if(error)return fail(error);
  return json(res,200,{canSave:production,items:data.slice(0,25).map(r=>shape(r,ctx.tenantId)),more:data.length>25});
 }
 const prId=get?q.get("pr"):body?.pr,lpId=get?q.get("id"):body?.id;
 if(!UUID.test(prId||"")||(lpId&&!UUID.test(lpId)))return json(res,400,{error:"invalid_reference"});
 const {data:pr,error:pe}=await owned(sb.from("gw_marketing_pr_drafts").select("id,status,production:payload->production")).eq("id",prId).maybeSingle();
 if(pe)return fail(pe);if(!pr)return json(res,404,{error:"not_found"});
 const requestedSite=(get?q.get("site"):body.site)||pr.production?.site_id||"corp";
 if(!Object.hasOwn(sites,requestedSite))return json(res,400,{error:"invalid_site"});
 const requestId=body?.requestId;
 if(requestId&&!UUID.test(requestId))return json(res,400,{error:"invalid_reference"});
 const extra=get?q.get("new")==="1":body.additional===true;
 let old=null;
 if(lpId||!extra){
  let query=owned(sb.from(LP_TABLE).select(FIELDS)).eq("pr_id",prId);
  query=lpId?query.eq("id",lpId):query.eq("site_id",requestedSite).eq("is_default",true);
  const {data,error}=await query.maybeSingle();if(error)return fail(error);
  if(!data&&lpId)return json(res,404,{error:"not_found"});old=data;
 }
 const site=old?.site_id||requestedSite,config=publicConfig(site);
 const role=ctx.isAdmin||(ctx.roles||[]).includes("owner");
 const connected=config?.tenant===ctx.tenantId;
 const uploaded=validateAsset(old?.draft?.upload,"html");
 const sourceApproved=pr.status==="registered"||pr.production?.outputs==="lp"||Boolean(uploaded);
 const canPublish=Boolean(production&&role&&connected&&sourceApproved&&(!uploaded||(site==="corp"&&!uploaded.warnings.length)));
 if(get&&q.get("metric")==="pageviews"){
  if(!role)return json(res,403,{error:"forbidden"});
  if(!lpId||!old||!connected||old.state!=="live"||!old.verified_at)return json(res,409,{error:"no_verified_url"});
  const url=new URL(plannedUrl(site,old.slug));
  const project=await sb.from("gw_web_projects").select("ga4_property_id").eq("tenant_id",ctx.tenantId)
   .eq("domain",url.hostname).eq("enabled",true).not("ga4_property_id","is",null).maybeSingle();
  if(project.error)return json(res,503,{error:"analytics_unavailable"});
  return json(res,200,await fetchLpPageviews(project.data?.ga4_property_id,url));
 }
 const reply=row=>json(res,200,{ready:true,canSave:production,canPublish,canUnpublish:production&&role,item:shape(row,ctx.tenantId),
  reason:!production?"確認環境は読み取り専用です。":!connected?"公開先は準備中です。下書き保存できます。":!role?"一般公開は原稿本人の管理者・ownerが行えます。":!sourceApproved?"公開前に共通PR原稿を社内本登録してください。":uploaded?.warnings?.length?"未確定の表記・送信処理を修正してください。":null});
 if(get)return reply(old);
 if(old&&body.action==="save"&&requestId===old.id&&body.version===null&&old.version===1&&old.slug===body.slug&&isDeepStrictEqual(old.draft,sanitizeLP(body.draft,true)))return reply(old);
 if((old&&body.version!==old.version)||(!old&&body.version!==null))return json(res,409,conflict);
 async function mutate(previous,patch){
  const {data,error}=await owned(sb.from(LP_TABLE).update({...patch,version:previous.version+1,updated_at:new Date().toISOString()})).eq("pr_id",prId).eq("id",previous.id).eq("version",previous.version).select(FIELDS).maybeSingle();
  if(error){fail(error);return null;}if(!data){json(res,409,conflict);return null;}return data;
 }
 if(old?.state==="archived")return json(res,409,{error:"archived"});
 if(body.action==="save"){
  if(old?.draft?.upload)return json(res,409,{error:"uploaded_lp",hint:"HTMLの差し替えはファイル管理から行ってください。"});
  const draft=sanitizeLP(body.draft,true),slug=body.slug;
  if(!draft||!validSlug(slug))return json(res,422,{error:"invalid_payload",hint:"ページ名・文章の長さ・画像・URLを確認してください。"});
  if(old){
   if(old.approved_by||!["draft","review"].includes(old.state)){
    if(old.slug!==slug||site!==requestedSite)return json(res,409,{error:"route_locked",hint:"公開履歴があるLPのURLは変更できません。"});
   }
   const data=await mutate(old,{draft,slug,site_id:requestedSite,draft_version:old.version+1,...(old.state==="review"?{state:"draft"}:{})});
   return data&&reply(data);
  }
  const {data,error}=await sb.from(LP_TABLE).insert({...(requestId?{id:requestId}:{}),tenant_id:ctx.tenantId,created_by:user.id,pr_id:prId,site_id:site,slug,is_default:!extra,draft}).select(FIELDS).single();
  if(error?.code==="23505"&&requestId){
   const prior=await owned(sb.from(LP_TABLE).select(FIELDS)).eq("id",requestId).eq("pr_id",prId).eq("site_id",site).eq("slug",slug).maybeSingle();
   if(prior.error)return fail(prior.error);
   if(prior.data?.version===1&&isDeepStrictEqual(prior.data.draft,draft))return reply(prior.data);
  }
  if(error?.code==="23505")return json(res,409,{error:"route_conflict",hint:"同じ原稿の既定LPまたは同じURLが存在します。一覧から開くか「別のLP」を選び、例えば "+slug.slice(0,77).replace(/-$/,"")+"-2 に変更してください。"});
  return error?fail(error):reply(data);
 }
 if(!old)return json(res,409,{error:"save_first"});
 if(body.action==="archive"){
  if(!["draft","review","stopped"].includes(old.state)||body.confirmed!==true)return json(res,409,{error:"stop_first",hint:"停止を確認してからアーカイブしてください。"});
  const data=await mutate(old,{state:"archived",is_default:false});return data&&reply(data);
 }
 if(body.action==="review"&&old.state==="draft"){
  const data=await mutate(old,{state:"review"});return data&&reply(data);
 }
 if(!role||body.confirmed!==true)return json(res,403,{error:"confirmation_required"});
 let current=old;
 if(body.action==="publish"){
  if(!canPublish)return json(res,403,{error:"publication_disabled"});
  let clean;
  if(old.draft?.upload&&!uploaded)return json(res,422,{error:"invalid_publication",hint:"アップロードしたHTMLの情報が不正です。"});
  if(uploaded){
   try{const meta=await checkStored(sb,assetPath(ctx.tenantId,user.id,prId,"html",uploaded.id),"html",uploaded.name,uploaded.size);
    if(meta.sha256!==uploaded.sha256||meta.warnings.length)return json(res,422,{error:"invalid_publication",hint:"HTMLを再確認し、未確定の表記や送信処理を修正してください。"});
    clean={title:old.draft.title,upload:meta};
   }catch{return json(res,422,{error:"file_unavailable",hint:"アップロードしたHTMLを確認できません。"});}
  }else{clean=sanitizeLP(old.draft);if(!publishable(clean))return json(res,422,{error:"invalid_publication",hint:"必須項目・写真説明・要確認の箇所を確認してください。"});}
  if(!old.published_at&&!await verifyRoute(old))return json(res,409,{error:"route_unavailable",hint:"公開先が未接続か、既存ページとURLが競合しています。"});
  current=await mutate(old,{published:clean,published_at:new Date().toISOString(),published_version:old.draft_version,approved_by:user.id,verified_at:null,state:"verifying"});
 }else if(body.action==="unpublish"&&old.published_at){
  current=await mutate(old,{published:null,published_at:null,published_version:null,verified_at:null,state:"stopping"});
 }else if(body.action!=="verify"||!["verifying","failed","stopping","stop_failed"].includes(old.state)){
  return json(res,400,{error:"invalid_action"});
 }
 if(!current)return;
 const ok=await verifyRoute(current);
 const data=await mutate(current,{state:current.published_at?(ok?"live":"failed"):(ok?"stopped":"stop_failed"),verified_at:ok?new Date().toISOString():null});
 if(data)return reply(data);
}

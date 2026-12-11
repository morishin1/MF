// JST 08:35. Opt in only with a dedicated, restricted channel and tenant.
import {json,methodNotAllowed} from "../../lib/http.js";
import {admin} from "../../lib/supabase.js";
import {notifySlack} from "../../lib/slack.js";
import {services} from "../../js/marketing-acquisition-model.js";

export default async function handler(req,res){
  res.setHeader("Cache-Control","no-store");
  if(req.method!=="GET")return methodNotAllowed(res,["GET"]);
  const {CRON_SECRET,MARKETING_REPORT_WEBHOOK:hook,MARKETING_REPORT_TENANT:tenant}=process.env;
  if(!CRON_SECRET||req.headers.authorization!=="Bearer "+CRON_SECRET)return json(res,401,{error:"unauthorized"});
  if(process.env.VERCEL_ENV!=="production"||!tenant||!hook?.trim())return json(res,200,{skipped:"disabled"});
  const sb=admin();
  const {data,error}=await sb.from("gw_marketing_acquisition").select("report,refreshed_at").eq("tenant_id",tenant).maybeSingle();
  const yesterday=new Date(Date.now()-15*3600000).toISOString().slice(0,10);
  const day=data?.report?.days?.at(-1);
  if(error||day?.day!==yesterday||Date.now()-Date.parse(data.refreshed_at)>35*60000)
    return json(res,503,{error:"not_ready"});
  const claimed=await sb.from("gw_marketing_summary_delivery").insert({tenant_id:tenant,day:yesterday});
  if(claimed.error?.code==="23505")return json(res,200,{skipped:"already_claimed"});
  if(claimed.error)return json(res,503,{error:"claim_failed"});
  const result=await notifySlack({text:yesterday+" の新規会員",webhook:hook,
    lines:Object.entries(services).map(([id,label])=>label+"　"+day[id+"_ok"]+"人"),
    link:"/marketing/?step=analytics"});
  const logged=await sb.from("gw_marketing_summary_delivery").update({state:result.sent?"sent":"failed"})
    .eq("tenant_id",tenant).eq("day",yesterday);
  return json(res,result.sent&&!logged.error?200:502,{sent:result.sent});
}

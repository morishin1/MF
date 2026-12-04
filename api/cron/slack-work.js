import { json, methodNotAllowed } from "../../lib/http.js";
import { admin } from "../../lib/supabase.js";
import { UUID } from "../../lib/calendar-work.js";
import { previewUsesLiveCalendar } from "../../lib/calendar-handoff-guard.js";
import { syncSlackWork } from "../../lib/slack-work-sync.js";
export default async function handler(req,res){
  if(req.method!=="GET")return methodNotAllowed(res,["GET"]);
  if(!process.env.CRON_SECRET||req.headers.authorization!=="Bearer "+process.env.CRON_SECRET)return json(res,401,{error:"unauthorized"});
  if(previewUsesLiveCalendar())return json(res,403,{error:"preview_readonly"});
  const tenant=process.env.SLACK_TASK_TENANT_ID;
  if(!UUID.test(tenant||""))return json(res,503,{error:"tenant_not_configured"});
  try{const result=await syncSlackWork(admin(),tenant);return json(res,result.error?503:200,result);}
  catch{return json(res,503,{error:"sync_unavailable"});}
}

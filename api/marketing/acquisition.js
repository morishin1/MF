import {json,methodNotAllowed,readJson} from "../../lib/http.js";
import {requireUser} from "../../lib/auth.js";
import {gwContext,accessOf} from "../../lib/gw.js";
import {userClient} from "../../lib/supabase.js";
import {compare} from "../../js/marketing-acquisition-model.js";

// The user's JWT and report RLS apply even after the GW authorization check.
export default async function handler(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  if (!["GET","POST"].includes(req.method)) return methodNotAllowed(res,["GET","POST"]);
  const user=await requireUser(req,res);
  if (!user) return;
  const ctx=await gwContext(user.id);
  if (!ctx.tenantId || !accessOf(ctx).marketing) return json(res,403,{error:"forbidden"});
  const {data,error}=await userClient(req).from("gw_marketing_acquisition")
    .select("refreshed_at,report").eq("tenant_id",ctx.tenantId).maybeSingle();
  if (error && !["PGRST205","42P01"].includes(error.code)) return json(res,503,{error:"report_unavailable"});
  if (!data) return json(res,200,{ready:false});
  if(req.method==="GET") return json(res,200,{ready:true,updated:data.refreshed_at,...data.report});

  const body=await readJson(req);
  if(body?.action!=="topics"||body.confirmed!==true||!["7","30","m"].includes(body.period))
    return json(res,400,{error:"invalid_request"});
  // Only numeric aggregates from this tenant. Never use campaign tags or user-supplied prompts.
  const {current,previous}=compare(data.report,body.period);
  const {aiConfigured,askJson}=await import("../../lib/ai-json.js");
  if(!aiConfigured()) return json(res,503,{error:"ai_not_configured"});
  const properties=Object.fromEntries(["e","d","s"].map(k=>[k,{type:"string",maxLength:180}]));
  const metrics=series=>Object.fromEntries(["e","d","s"].map(k=>[k,{
    signups:series[k+"_ok"],visits:series[k+"_visits"],trackedSignups:series[k+"_cv"]
  }]));
  try {
    const {result}=await askJson(
      "エイトの広報担当として、e=エンジャー（IT人材）、d=無限道場（AI・IT教育）、s=エイトスペース（原宿の貸しスペース）の次の投稿テーマを各1本、日本語で提案。見出しと検証したいことを具体的に。数値は今回と前回の集計。未計測や少数から効果を断定せず、実績や料金を創作しない。",
      JSON.stringify({current:metrics(current),previous:metrics(previous)}),
      {type:"object",properties,required:Object.keys(properties),additionalProperties:false},
      "marketing_acquisition_topics","short");
    if (!Object.keys(properties).every(k=>typeof result?.[k]==="string" && result[k].trim() && result[k].length<=180))
      throw Error("invalid_topics");
    return json(res,200,{topics:{e:result.e,d:result.d,s:result.s}});
  } catch {return json(res,502,{error:"ai_failed"});}
}

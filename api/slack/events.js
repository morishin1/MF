import { json, methodNotAllowed } from "../../lib/http.js";
import { admin } from "../../lib/supabase.js";
import { mentionEnvelope, slackTaskConfig, validSlackSignature } from "../../lib/slack-task-intake.js";

import { previewUsesLiveCalendar } from "../../lib/calendar-handoff-guard.js";

const MAX_BODY = 256 * 1024;

export default async function handler(req, res) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const config = slackTaskConfig();
  if (!config) return json(res, 503, { error: "not_configured" });

  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += bytes.length;
    if (size > MAX_BODY) return json(res, 413, { error: "payload_too_large" });
    chunks.push(bytes);
  }
  const raw = Buffer.concat(chunks);
  if (!validSlackSignature(raw, req.headers["x-slack-request-timestamp"], req.headers["x-slack-signature"], config.secret)) {
    return json(res, 401, { error: "invalid_signature" });
  }

  let payload;
  try { payload = JSON.parse(raw.toString("utf8")); }
  catch { return json(res, 400, { error: "invalid_json" }); }
  if (payload?.type === "url_verification" && typeof payload.challenge === "string") {
    return json(res, 200, { challenge: payload.challenge });
  }
  const row = mentionEnvelope(payload,config);
  if (!row) return json(res,200,{ok:true});
  if (previewUsesLiveCalendar()) return json(res,403,{error:"preview_readonly"});
  const {error}=await admin().from("gw_slack_task_inbox").upsert(row,{
    onConflict:"tenant_id,workspace,channel,message_ts",ignoreDuplicates:true
  });
  return json(res,error?503:200,error?{error:"queue_unavailable"}:{ok:true});
}
export const config={api:{bodyParser:false}};

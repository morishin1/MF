import { json, methodNotAllowed } from "../../lib/http.js";
import { admin } from "../../lib/supabase.js";
import { mentionTaskRows, slackTaskConfig, validSlackSignature } from "../../lib/slack-task-intake.js";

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
  const tasks = mentionTaskRows(payload, config);
  if (!tasks.length) return json(res, 200, { ok: true });

  const sb = admin();
  const { data: employees, error } = await sb.from("gw_employees").select("id")
    .eq("tenant_id", config.tenantId).in("status", ["active", "leaving"])
    .not("user_id", "is", null).in("id", tasks.map(t => t.assignee_id));
  if (error) return json(res, 503, { error: "employee_lookup_failed" });
  const eligible = new Set((employees || []).map(e => e.id));
  const rows = tasks.filter(t => eligible.has(t.assignee_id));
  if (rows.length) {
    const written = await sb.from("gw_tasks").upsert(rows, { onConflict: "slack_message_key", ignoreDuplicates: true });
    if (written.error) return json(res, 503, { error: "task_write_failed" });
  }
  return json(res, 200, { ok: true });
}

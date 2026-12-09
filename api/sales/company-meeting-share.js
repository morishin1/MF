// Signed server-to-server notification. Only the UUID crosses the API boundary.
import { readJson, methodNotAllowed, json } from "../../lib/http.js";
import { admin } from "../../lib/supabase.js";
import { verifyGwSignature } from "../../lib/sales-proposal-intake.js";

import { deliverCompanyMeeting } from "../../lib/company-meeting-share.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export default async function handler(req, res) {
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const secret = process.env.ENGER_SALES_SECRET;
  if (!secret || secret.length < 32) return json(res, 503, { error: "not_configured" });
  const body = await readJson(req);
  const auth = verifyGwSignature(req.headers, body, "company-meeting", { secret });
  if (!auth.ok) return json(res, auth.status, { error: auth.error });
  if (!uuid.test(body?.id || "")) return json(res, 400, { error: "invalid_id" });
  const webhook = process.env.SALES_SLACK_WEBHOOK_URL;
  if (!webhook) return json(res, 503, { error: "sales_webhook_missing" });

  const result = await deliverCompanyMeeting(admin().schema("enger"), body.id, webhook);
  return json(res, result.status, { sent: result.sent });
}

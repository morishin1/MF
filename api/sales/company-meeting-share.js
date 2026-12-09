// Signed server-to-server notification. Only the UUID crosses the API boundary.
import { readJson, methodNotAllowed, json } from "../../lib/http.js";
import { admin } from "../../lib/supabase.js";
import { verifyGwSignature } from "../../lib/sales-proposal-intake.js";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const day = value => new Date(value).toLocaleDateString("ja-JP", { timeZone: "Asia/Tokyo" });
const clean = value => String(value || "").replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "［メール省略］")
  .replace(/(?:\+81[-\s]?|0)\d{1,4}[-\s]?\d{1,4}[-\s]?\d{4}\b/g, "［電話省略］");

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

  const db = admin().schema("enger");
  const table = () => db.from("company_meeting_shares");
  const { data: row, error } = await table().select("*,companies(name),company_touchpoints(created_by,next_action,next_due)")
    .eq("id", body.id).maybeSingle();
  if (error || !row) return json(res, error ? 503 : 404, { sent: false });
  if (row.notification_state === "sent") return json(res, 200, { sent: true });
  const claim = new Date().toISOString();
  const locked = await table().update({ notification_state: "sending", claimed_at: claim })
    .eq("id", row.id).eq("notification_state", "pending").select("id").maybeSingle();
  if (locked.error || !locked.data) return json(res, locked.error ? 503 : 409, { sent: false });

  const activity = row.company_touchpoints;
  const lines = [
    "【打合せ共有】" + row.companies.name,
    day(row.occurred_at) + "　担当：" + (activity.created_by || "未設定"),
    row.overview && "会社の特徴：" + row.overview,
    row.talent && "紹介可能な人材：" + row.talent,
    row.projects && "募集中の案件：" + row.projects,
    activity.next_action && "次の対応：" + activity.next_action,
    activity.next_due && "期限：" + activity.next_due,
  ].filter(Boolean).map(clean);
  const url = "https://dx.enger.jp/companies/" + row.company_id;
  let state = "unknown";
  try {
    const response = await fetch(webhook, {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
      body: JSON.stringify({
        text: clean(lines[0]), unfurl_links: false, unfurl_media: false,
        blocks: [
          { type: "section", text: { type: "plain_text", text: lines.join("\n").slice(0, 2950) } },
          { type: "section", text: { type: "mrkdwn", text: "<" + url + "|ENGERで企業詳細を開く>" } },
        ],
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (response.ok && (await response.text()).trim() === "ok") state = "sent";
    else if (response.status >= 400 && response.status < 500) state = "pending";
  } catch {
    // Slack may have accepted the post before the response was lost.
  }
  const saved = await table().update({ notification_state: state, sent_at: state === "sent" ? claim : null })
    .eq("id", row.id).eq("claimed_at", claim);
  return json(res, !saved.error && state === "sent" ? 200 : 503, { sent: !saved.error && state === "sent" });
}

import { setTimeout as wait } from "node:timers/promises";
import { isDone } from "./nippo.js";

// This webhook is bound to a single private channel. Never fall back to Sales.
export function nippoSlackEnabled(ctx, env = process.env) {
  return env.VERCEL_ENV === "production" && !!env.NIPPO_SLACK_TENANT_ID
    && ctx.tenantId === env.NIPPO_SLACK_TENANT_ID
    && ctx.employee?.tenant_id === ctx.tenantId
    && /^https:\/\/hooks\.slack\.com\/services\/T[A-Z0-9]+\/[A-Z0-9]+\/[a-zA-Z0-9_-]{20,}$/.test(env.NIPPO_SLACK_WEBHOOK_URL || "");
}

const oneLine = value => String(value ?? "").replace(/\s+/g, " ").trim()
  .replace(/https?:\/\/\S+/gi, "［リンク省略］")
  .replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi, "［メール省略］")
  .replace(/(?:\+81[- ]?|0)\d{1,4}[- ]?\d{1,4}[- ]?\d{4}\b/g, "［電話省略］")
  .replace(/@/g, "＠").replace(/</g, "＜").replace(/>/g, "＞");

// Only the explicit fields below leave GW. Never serialize the report or task details.
export function nippoSlackMessage({ user_name, work_date, work_items, tomorrow_plan }) {
  const items = (work_items || []).filter(w => w?.task);
  const done = items.filter(w => w.schedule_event_id
    ? w.schedule_work_status === "done" : !w.undone_reason && isDone(w)).length;
  const name = oneLine(user_name).slice(0, 80) || "メンバー";
  const plan = oneLine(tomorrow_plan).slice(0, 200);
  const date = new Date(work_date + "T00:00:00+09:00").toLocaleDateString("ja-JP", {
    timeZone: "Asia/Tokyo", year: "numeric", month: "long", day: "numeric", weekday: "short",
  });
  const title = `${name}さんが日報を提出しました（${date}）`;
  const body = [title, `業務 ${items.length}件　うち完了 ${done}件`,
    plan && `明日の最優先　${plan}`].filter(Boolean).join("\n");
  const url = "https://gw.8grp.co.jp/nippo.html?date=" + encodeURIComponent(work_date) + "#team";
  return {
    text: title, mrkdwn: false, unfurl_links: false, unfurl_media: false,
    blocks: [
      { type: "section", text: { type: "plain_text", text: body } },
      { type: "section", text: { type: "mrkdwn", text: `<${url}|GWで提出状況を確認する>` } },
    ],
  };
}

export async function notifyNippo(ctx, row, { env = process.env, send = fetch } = {}) {
  if (!nippoSlackEnabled(ctx, env) || !row.submitted_at) return "disabled";
  try {
    const options = {
      method: "POST", headers: { "Content-Type": "application/json" }, redirect: "error",
      body: JSON.stringify(nippoSlackMessage(row)), signal: AbortSignal.timeout(4500),
    };
    const post = () => send(env.NIPPO_SLACK_WEBHOOK_URL, options);
    let response = await post();
    // Only retry an explicit rate-limit rejection. A timeout can follow a successful post.
    if (response.status === 429) {
      const delay = Number(response.headers.get("retry-after") || 1);
      if (Number.isInteger(delay) && delay >= 0 && delay <= 2) {
        await wait(delay * 1000, undefined, { signal: options.signal });
        response = await post();
      }
    }
    if (response.ok && (await response.text()).trim() === "ok") return "sent";
    console.warn("[nippo] Slack notification not confirmed", response.status);
    return response.status >= 400 && response.status < 500 ? "failed" : "unknown";
  } catch {
    // Fetch errors can contain the webhook URL. Do not log or return them.
    console.warn("[nippo] Slack notification not confirmed");
    return "unknown";
  }
}

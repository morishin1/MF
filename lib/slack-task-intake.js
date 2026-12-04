import { createHash, createHmac, timingSafeEqual } from "node:crypto";

export const SLACK_TASK_CATEGORY = "Slack依頼";
const USER = /^[UW][A-Z0-9]{3,31}$/;
const UUID = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const MESSAGE_TS = /^\d{10}\.\d{6}$/;

export function slackTaskConfig(env = process.env) {
  const { SLACK_TASK_SIGNING_SECRET: secret, SLACK_TASK_TEAM_ID: teamId,
    SLACK_TASK_APP_ID: appId, SLACK_TASK_TENANT_ID: tenantId, SLACK_TASK_WORKSPACE_DOMAIN: workspace } = env;
  const channels = new Set(String(env.SLACK_TASK_CHANNEL_IDS || "").split(",").map(s => s.trim()).filter(Boolean));
  if (!secret || !/^T[A-Z0-9]+$/.test(teamId || "") || !/^A[A-Z0-9]+$/.test(appId || "") ||
      !/^([a-z0-9][a-z0-9-]{0,62})\.slack\.com$/.test(workspace || "") || !UUID.test(tenantId || "") || !channels.size || [...channels].some(id => !/^C[A-Z0-9]+$/.test(id))) return null;
  let members;
  try {
    const data = JSON.parse(env.SLACK_TASK_MEMBERS || "{}");
    members = new Map(Object.entries(data));
  } catch { return null; }
  if (!members.size || [...members].some(([user, employee]) => !USER.test(user) || !UUID.test(String(employee)))) return null;
  return { secret, teamId, appId, workspace, tenantId: tenantId.toLowerCase(), channels,
    members: new Map([...members].map(([id, employee]) => [id, employee.toLowerCase()])),
  };
}

export function validSlackSignature(raw, timestamp, signature, secret, now = Date.now()) {
  if (typeof timestamp !== "string" || !/^\d{10}$/.test(timestamp) ||
      typeof signature !== "string" || !/^v0=[a-f0-9]{64}$/.test(signature) ||
      Math.abs(now / 1000 - Number(timestamp)) > 300) return false;
  const expected = createHmac("sha256", secret).update("v0:" + timestamp + ":").update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(3), "hex"));
}

export function mentionTaskRows(payload, config) {
  const event = payload?.event;
  if (payload?.type !== "event_callback" || payload.team_id !== config.teamId ||
      payload.api_app_id !== config.appId || payload.is_ext_shared_channel ||
      event?.type !== "message" || event.channel_type !== "channel" || event.subtype ||
      event.bot_id || (event.team && event.team !== config.teamId) ||
      !USER.test(event.user || "") || !config.channels.has(event.channel) ||
      !MESSAGE_TS.test(event.ts || "") || typeof event.text !== "string") return [];

  // Slack encloses code examples with backticks. Treat their contents as text.
  const text = event.text.replace(/```[\s\S]*?```|``[\s\S]*?``|`[^`\n]*`/g, "");
  const ids = new Set();
  for (const match of text.matchAll(/<@([UW][A-Z0-9]{3,31})(?:\|[^>]+)?>/g)) {
    const member = match[1];
    if (member !== event.user && config.members.has(member)) ids.add(config.members.get(member));
  }
  const link = new URL("/archives/" + event.channel + "/p" + event.ts.replace(".", ""), "https://" + config.workspace);
  if (MESSAGE_TS.test(event.thread_ts || "") && event.thread_ts !== event.ts) {
    link.searchParams.set("thread_ts", event.thread_ts);
    link.searchParams.set("cid", event.channel);
  }
  return [...ids].map(assigneeId => ({
    tenant_id: config.tenantId,
    assignee_id: assigneeId,
    title: "Slackのメンションに対応する",
    done_condition: "元の投稿を確認し、必要な対応を終える",
    category: SLACK_TASK_CATEGORY,
    link: link.href,
    slack_message_key: createHash("sha256")
      .update([config.teamId, event.channel, event.ts, assigneeId].join("/")).digest("hex"),
  }));
}

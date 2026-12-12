import { json, methodNotAllowed, readJson } from "../../lib/http.js";
import { requireUser } from "../../lib/auth.js";
import { accessOf, gwContext } from "../../lib/gw.js";
import { admin } from "../../lib/supabase.js";
import { LP_TABLE, UUID, publicConfig, publicUrl } from "../../lib/marketing-lp.js";
import { sites } from "../../js/marketing-lp-sites.js";
import { pressKey, pressPage } from "../../js/marketing-campaign-links.js";
import { pageTitle, publicPage, readPressDaily, readPressViews } from "../../lib/marketing-campaigns.js";
import { fetchCampaignDaily, fetchCampaignOutcomes } from "../../lib/ga4.js";

const TABLE = "gw_marketing_pr_drafts";
const SUMMARY = "id,version,updated_at,press:payload->press_record,meta:payload->list_meta,draft_title:payload->draft->>title";
const PAGE_SIZE = 100;
const conflict = { error: "conflict", hint: "他のメンバーが更新しました。詳細を開き直してください。" };

function summary(row, linkedUrl) {
  const meta = row.meta || {};
  const pressUrl = pressPage(row.press?.url);
  const lpUrl = meta.lp_url === "" ? null : publicPage(meta.lp_url) || linkedUrl || null;
  return { id: row.id, version: row.version, archived: meta.archived === true, pressUrl, lpUrl,
    title: meta.display_title || row.draft_title || pressUrl || lpUrl || "無題", updatedAt: row.updated_at };
}

// Retain the published LP already attached to an older PR. A private draft or template has no public URL.
async function withLinkedLPs(sb, tenant, rows) {
  const ids = rows.filter(row => row.meta?.lp_url == null).map(row => row.id);
  const enabled = Object.keys(sites).filter(site => publicConfig(site)?.tenant === tenant);
  const linked = new Map();
  let partial = false;
  if (ids.length && enabled.length) {
    const result = await sb.from(LP_TABLE).select("pr_id,site_id,slug").eq("tenant_id", tenant)
      .in("pr_id", ids).in("site_id", enabled).eq("state", "live").not("verified_at", "is", null)
      .order("is_default", { ascending: false }).order("updated_at", { ascending: false }).order("id").limit(1000);
    partial = !!result.error || result.data?.length === 1000;
    for (const row of result.data || []) {
      const href = publicUrl(publicConfig(row.site_id), row.slug);
      if (href && !linked.has(row.pr_id)) linked.set(row.pr_id, href);
    }
  }
  return { items: rows.map(row => summary(row, linked.get(row.id))), partial };
}

async function lpProperties(sb, tenant, items) {
  const hosts = [...new Set(items.filter(row => row.lpUrl).map(row => new URL(row.lpUrl).hostname))];
  const properties = new Map();
  if (!hosts.length) return properties;
  const projects = await sb.from("gw_web_projects").select("domain,ga4_property_id").eq("tenant_id", tenant)
    .eq("enabled", true).in("domain", hosts).not("ga4_property_id", "is", null);
  if (projects.error) return null;
  for (const project of projects.data || []) {
    properties.set(project.domain, properties.has(project.domain) ? null : project.ga4_property_id);
  }
  return properties;
}

async function dailyTrend(sb, tenant, item) {
  const end = new Date(Date.now() + 9 * 3600_000);
  const days = Array.from({ length: 30 }, (_, i) => ({
    date: new Date(end.getTime() - (29 - i) * 86400_000).toISOString().slice(0, 10),
    prViews: null, visits: null, registrations: null, inquiries: null,
  }));
  const range = { startDate: days[0].date, endDate: days.at(-1).date };
  const page = item.lpUrl && new URL(item.lpUrl);
  async function lpReport() {
    if (!page) return { state: "no_url" };
    const properties = await lpProperties(sb, tenant, [item]);
    if (!properties) return { state: "unavailable" };
    return fetchCampaignDaily(properties.get(page.hostname), page, item.pressUrl, range);
  }
  const [lp, press] = await Promise.all([lpReport(), item.pressUrl
    ? readPressDaily(tenant, item.pressUrl, range) : { state: "no_url" }]);
  const byDate = new Map(days.map(day => [day.date, day]));
  for (const source of [lp, press]) {
    for (const { date, metric, value } of source.values || []) {
      const day = byDate.get(date);
      if (day) day[metric] = value;
    }
  }
  return { days, sources: { lp: lp.state, press: press.state } };
}

async function metrics(sb, tenant, items) {
  const [properties, pressViews] = await Promise.all([
    lpProperties(sb, tenant, items),
    items.some(row => row.pressUrl) ? readPressViews(tenant) : new Map(),
  ]);
  return Promise.all(items.map(async row => {
    const page = row.lpUrl && new URL(row.lpUrl);
    const property = page && properties?.get(page.hostname);
    const counts = property ? await fetchCampaignOutcomes(property, page, row.pressUrl) : {};
    return { id: row.id, version: row.version, prViews: row.pressUrl ? pressViews.get(pressKey(row.pressUrl)) ?? null : null,
      visits: counts.visits ?? null, registrations: counts.registrations ?? null, inquiries: counts.inquiries ?? null };
  }));
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (!["GET", "POST"].includes(req.method)) return methodNotAllowed(res, ["GET", "POST"]);
  const user = await requireUser(req, res);
  if (!user) return;
  const ctx = await gwContext(user.id);
  if (!ctx.tenantId || !accessOf(ctx).marketing) return json(res, 403, { error: "forbidden" });
  const sb = admin(), tenant = ctx.tenantId;
  const scoped = query => query.eq("tenant_id", tenant);
  const canSave = process.env.VERCEL_ENV !== "preview";
  const fail = () => json(res, 503, { error: "unavailable", hint: "施策の保存先に接続できません。時間をおいて再度お試しください。" });

  if (req.method === "GET") {
    const q = new URL(req.url, "https://localhost").searchParams;
    const query = scoped(sb.from(TABLE).select(SUMMARY));
    if (q.has("trend")) {
      const id = q.get("trend");
      if (!UUID.test(id)) return json(res, 400, { error: "invalid_id" });
      const { data, error } = await query.eq("id", id);
      if (error) return fail();
      if (!data.length) return json(res, 404, { error: "not_found" });
      const { items, partial } = await withLinkedLPs(sb, tenant, data);
      const trend = await dailyTrend(sb, tenant, items[0]);
      if (partial && !items[0].lpUrl) trend.sources.lp = "unavailable";
      return json(res, 200, { id, version: items[0].version, ...trend });
    }
    if (q.has("metrics")) {
      const ids = [...new Set(q.get("metrics").split(","))];
      if (ids.length > 10 || ids.some(id => !UUID.test(id))) return json(res, 400, { error: "invalid_ids" });
      const { data, error } = await query.in("id", ids);
      if (error) return fail();
      const { items } = await withLinkedLPs(sb, tenant, data);
      return json(res, 200, { metrics: await metrics(sb, tenant, items) });
    }
    const page = Number(q.get("page") || 0);
    if (!Number.isSafeInteger(page) || page < 0 || page > 10000) return json(res, 400, { error: "invalid_page" });
    const { data, error } = await query.order("updated_at", { ascending: false }).order("id")
      .range(page * PAGE_SIZE, (page + 1) * PAGE_SIZE);
    if (error) return fail();
    const list = await withLinkedLPs(sb, tenant, data.slice(0, PAGE_SIZE));
    return json(res, 200, { ...list, canSave, more: data.length > PAGE_SIZE });
  }

  if (!canSave) return json(res, 403, { error: "preview_read_only", hint: "プレビュー環境は閲覧専用です。" });
  const body = await readJson(req);
  const creating = body?.version === null;
  const changeLinks = creating || body?.pressUrl !== undefined || body?.lpUrl !== undefined;
  if (!UUID.test(body?.id || "") || (!creating && !(Number.isSafeInteger(body.version) && body.version > 0)) ||
      (changeLinks && (typeof body.pressUrl !== "string" || typeof body.lpUrl !== "string")) ||
      (!changeLinks && typeof body.archived !== "boolean") ||
      (body.archived !== undefined && typeof body.archived !== "boolean")) return json(res, 400, { error: "invalid_request" });
  const pressUrl = pressPage(body.pressUrl), lpUrl = publicPage(body.lpUrl);
  if (changeLinks && ((body.pressUrl && !pressUrl) || (body.lpUrl && !lpUrl) || (!pressUrl && !lpUrl))) {
    return json(res, 422, { error: "invalid_url", hint: "PR TIMESの記事URL、またはhttpsで始まるLPの公開URLを入力してください。" });
  }
  const read = () => scoped(sb.from(TABLE).select("id,version,created_by,payload")).eq("id", body.id).maybeSingle();
  const { data: old, error } = await read();
  if (error) return fail();
  // The client retains its UUID until a create succeeds, even if the response was lost.
  const matches = row => row?.created_by === user.id && row.version === 1 &&
    pressPage(row.payload?.press_record?.url) === pressUrl && publicPage(row.payload?.list_meta?.lp_url) === lpUrl;
  if (creating && old) return matches(old) ? json(res, 200, { id: old.id }) : json(res, 409, conflict);
  if (!creating && (!old || old.version !== body.version)) return json(res, 409, conflict);
  const payload = old?.payload || { draft: { title: "", images: [], features: [] }, media: {}, body_override: "" };
  const meta = { ...payload.list_meta };
  if (changeLinks) {
    const previous = pressPage(payload.press_record?.url) || publicPage(meta.lp_url);
    if ((pressUrl || lpUrl) !== previous || !meta.display_title) {
      const title = await pageTitle(pressUrl || lpUrl);
      if (title) meta.display_title = title;
      else if (previous !== (pressUrl || lpUrl)) delete meta.display_title;
    }
    if (pressUrl || payload.press_record?.date) payload.press_record = { ...payload.press_record, url: pressUrl || "" };
    else delete payload.press_record;
    if (lpUrl || !creating) meta.lp_url = lpUrl || "";
  }
  if (typeof body.archived === "boolean") meta.archived = body.archived;
  payload.list_meta = meta;
  if (Buffer.byteLength(JSON.stringify(payload)) > 120000) return json(res, 422, { error: "payload_too_large" });
  const result = creating
    ? await sb.from(TABLE).insert({ id: body.id, tenant_id: tenant, created_by: user.id, updated_by: user.id, payload })
      .select("id").single()
    : await scoped(sb.from(TABLE).update({ payload, updated_by: user.id, updated_at: new Date().toISOString(), version: old.version + 1 }))
      .eq("id", body.id).eq("version", old.version).select("id").maybeSingle();
  if (creating && result.error?.code === "23505") {
    const prior = await read();
    return matches(prior.data) ? json(res, 200, { id: body.id }) : json(res, 409, conflict);
  }
  if (result.error) return fail();
  return result.data ? json(res, 200, { id: result.data.id }) : json(res, 409, conflict);
}

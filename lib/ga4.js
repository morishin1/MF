// Google アナリティクス（GA4）Data API。
//
// Vercel の Web Analytics と違い、こちらは公式に公開されていて仕様も安定している。
// 数字の根拠をここに置ける。
//
// 認証は Drive・カレンダーと同じサービスアカウント。鍵を増やさずに済む。
// 必要なのは、その サービスアカウントのメールアドレスを
// 各 GA4 プロパティの「閲覧者」に追加しておくことだけ。
//
// 事前の準備（これをしないと 403 になる）:
//   1. Google Cloud で「Google Analytics Data API」を有効にする
//   2. GA4 → 管理 → プロパティのアクセス管理 → サービスアカウントを「閲覧者」で追加
//   3. 管理画面でプロパティID（数字の羅列）を登録する
//
// プロパティID と 測定ID（G-XXXXXXX）は別物。
//   プロパティID … ここで数字を引くときの宛先
//   測定ID       … サイトに貼るタグに書く方

import { campaignCode } from "../js/marketing-campaign-links.js";
import { getAccessToken, hasCredentials } from "./gdrive.js";

const API = "https://analyticsdata.googleapis.com/v1beta";
const SCOPE = "https://www.googleapis.com/auth/analytics.readonly";

export function isConfigured() {
  return hasCredentials();
}

async function runReport(propertyId, body) {
  const token = await getAccessToken(SCOPE);
  const r = await fetch(`${API}/properties/${encodeURIComponent(propertyId)}:runReport`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20000),
  });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) {
    const detail = data.error?.message || `HTTP ${r.status}`;
    const err = new Error(detail);
    err.status = r.status;
    throw err;
  }
  return data;
}

/** Explicit read of one verified public URL. No visitor data is sent from the LP. */
export async function fetchLpPageviews(propertyId, page) {
  if (!isConfigured() || !/^\d+$/.test(propertyId || "")) return { state: "unconfigured" };
  const exact = (fieldName, value) => ({
    filter: { fieldName, stringFilter: { matchType: "EXACT", caseSensitive: true, value } },
  });
  try {
    const data = await runReport(propertyId, {
      dateRanges: [{ startDate: "29daysAgo", endDate: "today" }],
      dimensions: [{ name: "hostName" }, { name: "pagePath" }],
      dimensionFilter: { andGroup: { expressions: [
        exact("hostName", page.hostname), exact("pagePath", page.pathname),
      ] } },
      metrics: [{ name: "screenPageViews" }],
      limit: 1,
    });
    if (data.metadata?.subjectToThresholding) return { state: "unmeasured" };
    const row = data.rows?.find(r => r.dimensionValues?.[0]?.value === page.hostname &&
      r.dimensionValues?.[1]?.value === page.pathname);
    const value = row?.metricValues?.[0]?.value;
    if (!/^\d+$/.test(value ?? "") || !Number.isSafeInteger(Number(value))) return { state: "unmeasured" };
    return { state: "measured", pageviews: Number(value) };
  } catch {
    return { state: "unavailable" };
  }
}

const campaignEvents = { session_start: "visits", sign_up: "registrations", generate_lead: "inquiries" };

async function campaignReport(propertyId, page, press, dateRange, daily) {
  if (!isConfigured() || !/^\d+$/.test(propertyId || "")) return { state: "unconfigured" };
  if (/^#[!/]/.test(page.hash)) return { state: "hash_route" };
  const filter = (fieldName, value, matchType = "EXACT") => ({
    filter: { fieldName, stringFilter: { matchType, value, caseSensitive: true } },
  });
  const conditions = [filter("hostName", page.hostname), filter("landingPage", page.pathname)];
  // Query-routed LPs can share a pathname. Match each content parameter as a whole pair.
  for (const [key, value] of page.searchParams) {
    if (/^utm_|^(gclid|fbclid)$/.test(key)) continue;
    const pair = new URLSearchParams([[key, value]]).toString().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    conditions.push(filter("landingPagePlusQueryString", "[?&]" + pair + "(&|$)", "PARTIAL_REGEXP"));
  }
  if (press) {
    const path = new URL(press).pathname;
    const campaign = campaignCode(press);
    conditions.push({ orGroup: { expressions: [
      filter("pageReferrer", "https://prtimes[.](jp|com)" + path.replaceAll(".", "[.]") + "([?#].*)?", "FULL_REGEXP"),
      { andGroup: { expressions: [filter("sessionManualSource", "prtimes"), filter("sessionManualCampaignName", campaign)] } },
    ] } });
  } else {
    for (const [param, field] of [["utm_campaign", "sessionManualCampaignName"], ["utm_source", "sessionManualSource"]]) {
      if (page.searchParams.get(param)) conditions.push(filter(field, page.searchParams.get(param)));
    }
  }
  conditions.push({ filter: { fieldName: "eventName", inListFilter: { values: Object.keys(campaignEvents) } } });
  try {
    const data = await runReport(propertyId, {
      dateRanges: [dateRange],
      dimensions: daily ? [{ name: "eventName" }, { name: "date" }] : [{ name: "eventName" }],
      metrics: [{ name: "sessions" }, { name: "eventCount" }],
      dimensionFilter: { andGroup: { expressions: conditions } }, keepEmptyRows: true,
    });
    if (data.metadata?.subjectToThresholding || data.metadata?.dataLossFromOtherRow ||
        data.metadata?.samplingMetadatas?.length) return { state: "restricted" };
    const values = [];
    for (const row of data.rows || []) {
      const name = row.dimensionValues?.[0]?.value;
      if (!Object.hasOwn(campaignEvents, name)) continue;
      const raw = row.metricValues?.[name === "session_start" ? 0 : 1]?.value;
      if (!/^\d+$/.test(raw ?? "") || !Number.isSafeInteger(Number(raw))) continue;
      const date = daily ? toIsoDate(row.dimensionValues?.[1]?.value) : null;
      if (daily && !date) continue;
      values.push({ date, metric: campaignEvents[name], value: Number(raw) });
    }
    return { state: "ok", values };
  } catch (err) {
    return { state: err.status === 403 ? "no_access" : "unavailable" };
  }
}

export async function fetchCampaignOutcomes(propertyId, page, press) {
  const counts = { visits: null, registrations: null, inquiries: null };
  const report = await campaignReport(propertyId, page, press, { startDate: "29daysAgo", endDate: "today" }, false);
  for (const { metric, value } of report.values || []) counts[metric] = value;
  return counts;
}

export function fetchCampaignDaily(propertyId, page, press, dateRange) {
  return campaignReport(propertyId, page, press, dateRange, true);
}

const rows = (data) => data.rows || [];
const dim = (row, i) => row.dimensionValues?.[i]?.value ?? "";
const met = (row, i) => Number(row.metricValues?.[i]?.value ?? 0) || 0;

/**
 * 日別・人気ページ・流入元をまとめて取る。
 * 取れなければ例外を投げず、理由を添えて返す（画面は出したいので）。
 *
 * @returns {Promise<{days:object[], pages:object[], referrers:object[]}|{unavailable:string}>}
 */
export async function fetchAll(propertyId, { from, to }) {
  if (!isConfigured()) return { unavailable: "no_service_account" };

  const range = [{ startDate: from, endDate: to }];
  try {
    // 3本まとめて投げる。1本でも通れば残りも通るので、失敗はまとめて扱ってよい
    const [daily, pages, refs] = await Promise.all([
      runReport(propertyId, {
        dateRanges: range,
        dimensions: [{ name: "date" }],
        metrics: [{ name: "screenPageViews" }, { name: "totalUsers" }],
        limit: 400,
      }),
      runReport(propertyId, {
        dateRanges: range,
        dimensions: [{ name: "pagePath" }],
        metrics: [{ name: "screenPageViews" }],
        orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
        limit: 25,
      }),
      runReport(propertyId, {
        dateRanges: range,
        // sessionSource は "google" "(direct)" "t.co" のように入る。
        // 参照元URLそのものより、こちらのほうが集計に使いやすい
        dimensions: [{ name: "sessionSource" }],
        metrics: [{ name: "screenPageViews" }],
        orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
        limit: 25,
      }),
    ]);

    return {
      days: rows(daily).map((r) => ({
        // GA4 は "20260905" の形で返す
        date: toIsoDate(dim(r, 0)),
        pageviews: met(r, 0),
        visitors: met(r, 1),
      })).filter((d) => d.date),

      pages: rows(pages).map((r) => ({ path: dim(r, 0) || "/", pageviews: met(r, 0) })),

      referrers: rows(refs).map((r) => ({
        referrer: normalizeSource(dim(r, 0)),
        pageviews: met(r, 0),
      })),
    };
  } catch (e) {
    // 403 は「このプロパティを見る権限が無い」。いちばん多い間違いなので、
    // そのまま出しても分かるように理由を残す
    if (e.status === 403) {
      return { unavailable: "サービスアカウントがGA4プロパティの閲覧者に追加されていません" };
    }
    if (e.status === 404) return { unavailable: "プロパティIDが見つかりません" };
    return { unavailable: String(e.message || e) };
  }
}

function toIsoDate(v) {
  const s = String(v || "");
  return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : null;
}

// 計測タグ側（api/collect.js）と同じ見え方に寄せる。
// 2つの出どころで「google」と「google.com」が並ぶと比べにくいため
function normalizeSource(v) {
  const s = String(v || "").trim().toLowerCase();
  if (!s || s === "(direct)" || s === "(none)") return "direct";
  if (s.startsWith("google")) return "google";
  if (s.startsWith("yahoo")) return "yahoo";
  if (s.startsWith("bing")) return "bing";
  if (s === "t.co" || s === "x.com" || s === "twitter" || s === "twitter.com") return "x";
  return s.replace(/^www\./, "").slice(0, 200);
}

import { lookup } from "node:dns";
import { get } from "node:https";
import { isIP } from "node:net";
import { decodeEntities, decodeHtml, isPrivateAddress } from "./sales-lookup.js";
import { pressKey, pressPage } from "../js/marketing-campaign-links.js";
import { getAccessToken } from "./gdrive.js";

export function publicPage(value) {
  if (typeof value !== "string" || value.length > 1900 || /\s/.test(value)) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.port || url.username || url.password ||
        !url.hostname.includes(".") || url.hostname.endsWith(".local") || url.hostname.endsWith(".localhost") ||
        (isIP(url.hostname) && isPrivateAddress(url.hostname))) return null;
    return url.href;
  } catch { return null; }
}

// Use the validated address for the connection itself, including after a redirect.
function publicLookup(hostname, options, done) {
  lookup(hostname, { all: true, family: 4 }, (error, addresses) => {
    if (error || !addresses.length || addresses.some(({ address }) => isPrivateAddress(address))) {
      return done(error || new Error("Public address required"));
    }
    if (options.all) done(null, addresses);
    else done(null, addresses[0].address, 4);
  });
}

function readHead(url, signal) {
  return new Promise((resolve, reject) => {
    const request = get(url, { lookup: publicLookup, signal, family: 4,
      headers: { Accept: "text/html", "Accept-Encoding": "identity" } }, async response => {
      try {
        if ([301, 302, 303, 307, 308].includes(response.statusCode) && response.headers.location) {
          return resolve({ next: publicPage(new URL(response.headers.location, url).href) });
        }
        const type = response.headers["content-type"] || "";
        if (response.statusCode !== 200 || !/text\/html|application\/xhtml\+xml/i.test(type)) return resolve({});
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
          chunks.push(chunk.subarray(0, 98304 - size));
          size += chunk.length;
          if (size >= 98304 || chunk.includes("</head>")) break;
        }
        resolve({ html: decodeHtml(Buffer.concat(chunks), type) });
      } catch (err) { reject(err); }
      finally { response.destroy(); }
    });
    request.on("error", reject);
  });
}

export async function pageTitle(url) {
  try {
    const signal = AbortSignal.timeout(3500);
    let href = publicPage(url);
    for (let hop = 0; href && hop < 3; hop++) {
      const { next, html } = await readHead(href, signal);
      if (html) {
        const title = html.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1];
        return decodeEntities(title || "").replace(/[\s\p{Cc}\p{Cs}]+/gu, " ").trim().slice(0, 120).replace(/[\uD800-\uDBFF]$/, "");
      }
      href = next;
    }
  } catch { /* Title lookup is optional. The public URL remains usable. */ }
  return "";
}

// The first tab contains article totals. The optional 日別 tab contains daily counts.
async function pressReport(tenant, range) {
  const id = process.env.MARKETING_PRTIMES_REPORT_SHEET_ID;
  if (tenant !== process.env.GDRIVE_MARKETING_TENANT_ID || !/^[\w-]+$/.test(id || "")) return { state: "unconfigured" };
  try {
    const token = await getAccessToken("https://www.googleapis.com/auth/spreadsheets.readonly");
    const response = await fetch("https://sheets.googleapis.com/v4/spreadsheets/" + id +
      "/values/" + encodeURIComponent(range) + "?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER", {
      headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(5000),
    });
    if (response.status === 400 && range.includes("!")) return { state: "missing_tab" };
    if (response.status === 403) return { state: "no_access" };
    if (!response.ok) return { state: "unavailable" };
    const { values = [] } = await response.json();
    return { state: "ok", values };
  } catch { return { state: "unavailable" }; }
}

function readCount(pv) {
  return /^\d+$/.test(String(pv)) && Number.isSafeInteger(Number(pv)) ? Number(pv) : null;
}

export async function readPressViews(tenant) {
  const report = await pressReport(tenant, "A1:B10000");
  const views = new Map();
  for (const [url, pv] of report.values || []) {
    const press = pressPage(url);
    if (!press) continue;
    const key = pressKey(press);
    views.set(key, views.has(key) ? null : readCount(pv));
  }
  return views;
}

export async function readPressDaily(tenant, article, dateRange) {
  const report = await pressReport(tenant, "日別!A:C");
  if (report.state !== "ok") return report;
  const counts = new Map(), key = pressKey(article);
  for (const [day, url, pv] of report.values) {
    const press = pressPage(url);
    if (!press || pressKey(press) !== key) continue;
    // Google Sheets returns typed dates as days since 1899-12-30.
    const date = Number.isInteger(day) && day >= 0 && day < 100000
      ? new Date(Date.UTC(1899, 11, 30 + day)).toISOString().slice(0, 10) : day;
    if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) ||
        date < dateRange.startDate || date > dateRange.endDate) continue;
    counts.set(date, counts.has(date) ? null : readCount(pv));
  }
  return { state: "ok", values: Array.from(counts, ([date, value]) => ({ date, metric: "prViews", value })) };
}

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

// Only linked, tenant-owned report data can supply PR TIMES pageviews.
export async function readPressViews(tenant) {
  const id = process.env.MARKETING_PRTIMES_REPORT_SHEET_ID;
  const views = new Map();
  if (tenant !== process.env.GDRIVE_MARKETING_TENANT_ID || !/^[\w-]+$/.test(id || "")) return views;
  try {
    const token = await getAccessToken("https://www.googleapis.com/auth/spreadsheets.readonly");
    const response = await fetch("https://sheets.googleapis.com/v4/spreadsheets/" + id +
      "/values/A1:B10000?valueRenderOption=UNFORMATTED_VALUE", {
      headers: { Authorization: "Bearer " + token }, signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return views;
    const { values } = await response.json();
    for (const [url, pv] of values || []) {
      const press = pressPage(url);
      if (!press) continue;
      const key = pressKey(press);
      const count = Number(pv);
      views.set(key, !views.has(key) && /^\d+$/.test(String(pv)) &&
        Number.isSafeInteger(count) ? count : null);
    }
  } catch { /* An unavailable report has no measured values. */ }
  return views;
}

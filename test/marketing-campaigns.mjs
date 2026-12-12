// URL registration, authorized report reads and attribution without live services.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { EventEmitter } from "node:events";
import { mock } from "node:test";
import { createMemDb } from "./_memdb.mjs";

const tenant = randomUUID(), otherTenant = randomUUID(), user = randomUUID();
const table = "gw_marketing_pr_drafts";
const mem = createMemDb({ schema: { [table]: { unique: [["id"]], defaults: () => ({ version: 1, status: "draft" }) } } });
const database = mem.admin();
const sb = { from(name) {
  const query = database.from(name);
  // The in-memory DB supports flat columns. Apply the same PostgREST JSON projections.
  const select = query.select.bind(query), then = query.then.bind(query);
  let projected = false;
  query.select = (columns, options) => {
    projected = columns.includes("press:payload->press_record");
    return select(projected ? "id,version,payload,updated_at" : columns, options);
  };
  query.then = (ok, fail) => then(result => {
    if (projected && result.data) result.data = result.data.map(r => ({ ...r, press: r.payload.press_record,
      meta: r.payload.list_meta, draft_title: r.payload.draft?.title }));
    return ok(result);
  }, fail);
  return query;
} };
let who = tenant, authorized = true, titleOK = true, gotReport;
const press = "https://prtimes.jp/main/html/rd/p/000000012.000000321.html";
const lp = "https://example.jp/apply?event=ai", title = "地域で学ぶ & 働く";
const file = name => new URL("../lib/" + name + ".js", import.meta.url).href;
mock.module(file("auth"), { namedExports: { requireUser: async () => ({ id: user }) } });
mock.module(file("gw"), { namedExports: { gwContext: async () => ({ tenantId: who }), accessOf: () => ({ marketing: authorized }) } });
mock.module(file("supabase"), { namedExports: { admin: () => sb } });
mock.module(file("gdrive"), { namedExports: { getAccessToken: async () => "fixture", hasCredentials: () => true } });
mock.module("node:https", { namedExports: { get(url, opts, cb) {
  assert.equal(typeof opts.lookup, "function");
  const response = Readable.from([Buffer.from("<head><title>地域で学ぶ &amp; 働く</title></head>")]);
  response.statusCode = titleOK ? 200 : 404; response.headers = { "content-type": "text/html" };
  queueMicrotask(() => cb(response)); return new EventEmitter();
} } });
let report = { rows: [
  { dimensionValues: [{ value: "session_start" }], metricValues: [{ value: "13" }, { value: "18" }] },
  { dimensionValues: [{ value: "sign_up" }], metricValues: [{ value: "2" }, { value: "3" }] },
  { dimensionValues: [{ value: "generate_lead" }], metricValues: [{ value: "0" }, { value: "0" }] },
] };
let sheetDaily = [], dailySheetStatus = 200;
globalThis.fetch = async (url, options) => {
  if (decodeURIComponent(url).includes("日別!A:C")) return Response.json({ values: sheetDaily }, { status: dailySheetStatus });
  if (url.startsWith("https://sheets.googleapis.com/")) return Response.json({ values: [["URL", "PV"], [press, 0]] });
  assert.match(url, /^https:\/\/analyticsdata.googleapis.com\/v1beta\/properties\/123:runReport$/);
  gotReport = JSON.parse(options.body); return Response.json(report);
};
Object.assign(process.env, { VERCEL_ENV: "production", MARKETING_LP_ENABLED_SITES: "corp",
  MARKETING_SITE_PUBLISH_TENANT_ID: tenant, GDRIVE_MARKETING_TENANT_ID: tenant, MARKETING_PRTIMES_REPORT_SHEET_ID: "mock-report" });
const { default: handler } = await import("../api/marketing/campaigns.js");
const { publicPage } = await import("../lib/marketing-campaigns.js");
const { pressPage, trackingLink } = await import("../js/marketing-campaign-links.js");
async function call(body, query = "") {
  const res = { setHeader() {}, end(text) { this.data = JSON.parse(text); } };
  await handler({ method: body ? "POST" : "GET", url: "/api/marketing/campaigns" + query, body }, res);
  return [res.statusCode, res.data];
}
const id = randomUUID(), a = { id, version: null, pressUrl: press, lpUrl: "" };
assert.equal(publicPage("https://127.0.0.1/"), null);
assert.equal(pressPage("https://example.jp/"), null);
assert.equal(pressPage(press + "?ref=share#top"), press);
assert.equal(pressPage(press.replace(".jp/", ".com/")), press.replace(".jp/", ".com/"));
authorized = false; assert.equal((await call(a))[0], 403); authorized = true;
process.env.VERCEL_ENV = "preview"; assert.equal((await call(a))[0], 403);
assert.equal((await call())[1].canSave, false); process.env.VERCEL_ENV = "production";
for (const invalid of [{ pressUrl: "", lpUrl: "" }, { pressUrl: lp }, { lpUrl: "javascript:alert(1)" }]) {
  assert.equal((await call({ ...a, ...invalid }))[0], 422);
}
assert.equal((await call(a))[0], 200); assert.equal((await call(a))[0], 200);
assert.equal(mem.rows[table].length, 1);
const saved = mem.rows[table][0];
assert.equal(saved.payload.list_meta.display_title, title); assert.equal(saved.payload.press_record.date, undefined);
saved.payload.file_assets = { word: { id: "retained" } }; saved.payload.press_record.date = "2026-12-01";
assert.equal((await call({ ...a, version: 1, lpUrl: lp }))[0], 200);
assert.equal((await call({ ...a, version: 1, lpUrl: lp }))[0], 409);
assert.deepEqual(mem.rows[table][0].payload.file_assets, { word: { id: "retained" } });
assert.equal(mem.rows[table][0].payload.press_record.date, "2026-12-01");
const legacy = randomUUID();
mem.rows[table].push({ id: legacy, version: 4, tenant_id: tenant, payload: { draft: { title: "旧施策", summary: "非公開本文" } } });
mem.rows.gw_marketing_lps = [{ pr_id: legacy, site_id: "corp", tenant_id: tenant, state: "live", verified_at: "2026-12-01", slug: "known-lp" }];
let list = (await call())[1].items;
assert.equal(list.find(r => r.id === legacy).lpUrl, "https://8grp.co.jp/lp/known-lp");
assert.equal(list.find(r => r.id === id).lpUrl, lp); assert.ok(!JSON.stringify(list).includes("非公開本文"));
titleOK = false;
const second = randomUUID();
assert.equal((await call({ id: second, version: null, lpUrl: lp, pressUrl: "" }))[0], 200);
assert.equal((await call())[1].items.find(r => r.id === second).title, lp);
mem.rows.gw_web_projects = [{ tenant_id: tenant, domain: "example.jp", enabled: true, ga4_property_id: "123" }];
const measure = async key => (await call(null, "?metrics=" + key))[1].metrics[0];
assert.deepEqual(await measure(id), { id, version: 2, prViews: 0, visits: 13, registrations: 3, inquiries: 0 });
const request = JSON.stringify(gotReport.dimensionFilter);
const referrals = gotReport.dimensionFilter.andGroup.expressions.find(item => item.orGroup).orGroup.expressions[0].filter;
const referrer = new RegExp("^" + referrals.stringFilter.value + "$");
assert.ok(referrer.test(press) && referrer.test(press.replace(".jp/", ".com/") + "?ref=social"));
assert.ok(!referrer.test(press + "/other") && request.includes("prtimes-000000012.000000321"));
assert.ok(request.includes("landingPagePlusQueryString") && request.includes("event=ai"));
assert.ok(request.includes("sessionManualSource") && request.includes("pageReferrer"));
await measure(second); assert.ok(!JSON.stringify(gotReport).includes("pageReferrer"));
const tagged = new URL(trackingLink(press, lp));
assert.equal(tagged.searchParams.get("event"), "ai"); assert.equal(tagged.searchParams.get("utm_campaign"), "prtimes-000000012.000000321");
report = { rows: [] }; assert.equal((await measure(id)).inquiries, null);
report = { metadata: { subjectToThresholding: true }, rows: [{ dimensionValues: [{ value: "sign_up" }], metricValues: [{ value: "3" }, { value: "4" }] }] };
assert.equal((await measure(id)).registrations, null);
const trend = async key => call(null, "?trend=" + key);
const day = offset => new Date(Date.now() + 9 * 3600000 - offset * 86400000).toISOString().slice(0, 10);
const gaDay = (offset, event, sessions, events) => ({
  dimensionValues: [{ value: event }, { value: day(offset).replaceAll("-", "") }],
  metricValues: [{ value: String(sessions) }, { value: String(events) }],
});
report = { rows: [gaDay(2, "session_start", 4, 8), gaDay(0, "sign_up", 1, 2), gaDay(0, "generate_lead", 0, 0)] };
const serial = (Date.parse(day(1)) - Date.UTC(1899, 11, 30)) / 86400000;
sheetDaily = [[serial, press, 0], [day(0), press, 9], [day(2), press, 3], [day(2), press, 7],
  [day(0), press.replace("000000012", "000000099"), 80], [day(31), press, 5]];
const [success, daily] = await trend(id);
assert.equal(success, 200);
assert.equal(daily.days.length, 30);
assert.deepEqual(daily.sources, { press: "ok", lp: "ok" });
assert.equal(daily.days[0].date, day(29));
assert.deepEqual(daily.days.at(-1), { date: day(0), prViews: 9, visits: null, registrations: 2, inquiries: 0 });
assert.equal(daily.days.at(-2).prViews, 0);
assert.equal(daily.days.at(-3).prViews, null);
assert.equal(daily.days.at(-3).visits, 4);
assert.equal(daily.days.at(-2).visits, null);
assert.deepEqual(gotReport.dateRanges, [{ startDate: day(29), endDate: day(0) }]);
assert.ok(gotReport.dimensions.some(field => field.name === "date"));
assert.equal(JSON.stringify(gotReport.dimensionFilter), request);
assert.equal((await trend("bad"))[0], 400);
assert.equal((await trend(second))[1].sources.press, "no_url");
report = { metadata: { subjectToThresholding: true } };
dailySheetStatus = 400;
assert.deepEqual((await trend(id))[1].sources, { press: "missing_tab", lp: "restricted" });
authorized = false; assert.equal((await trend(id))[0], 403); authorized = true;
mem.rows.gw_web_projects = [];
assert.equal((await trend(id))[1].sources.lp, "unconfigured");
delete process.env.MARKETING_PRTIMES_REPORT_SHEET_ID; assert.equal((await measure(id)).prViews, null);
assert.equal((await call({ ...a, version: 2, lpUrl: lp, archived: true }))[0], 200);
assert.equal((await call())[1].items.find(r => r.id === id).archived, true);
assert.equal((await call({ id: legacy, version: 4, archived: true }))[0], 200);
assert.equal((await call())[1].items.find(r => r.id === legacy).lpUrl, "https://8grp.co.jp/lp/known-lp");
assert.equal((await trend(id))[1].sources.press, "unconfigured");
who = otherTenant;
assert.equal((await trend(id))[0], 404);
assert.deepEqual((await call())[1].items, []); assert.equal(await measure(id), undefined);
assert.equal((await call({ ...a, version: 3 }))[0], 409);
console.log("Campaign URL registration, title fallback, retries, shared history, attribution, measured zero and tenant isolation passed");

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { BASE, launch } from "../_browser.mjs";

const fixture = `
window.API = {
  isLoggedIn:()=>true, rememberedMe:()=>null, rememberMe(){}, perfMark(){}, swr:async()=>({}),
  me:async()=>({appRole:'owner',gw:{employee:{display_name:'テスト'}},access:{marketing:true}}),
  config:async()=>({}),
  api:async (url,options={}) => {
    if (!url.startsWith('/api/marketing/campaigns')) return {items:[],sources:[]};
    const store = JSON.parse(sessionStorage.getItem('campaign-fixture') || '[]');
    if (url.includes('?metrics=')) return {metrics:store.map(r=>({id:r.id,version:r.version,prViews:r.pressUrl?0:null,
      visits:r.lpUrl?17:null,registrations:null,inquiries:r.lpUrl?2:null}))};
    if (options.method==='POST') {
      const {id,version,archived} = options.body;
      const old=store.find(r=>r.id===id);
      const pressUrl=options.body.pressUrl??old?.pressUrl, lpUrl=options.body.lpUrl??old?.lpUrl;
      const row={id,version:(version||0)+1,pressUrl,lpUrl,archived:archived||false,title:pressUrl?'地域AI研修の発表':lpUrl};
      sessionStorage.setItem('campaign-fixture',JSON.stringify([row,...store.filter(x=>x.id!==id)]));return {id};
    }
    return {items:store,canSave:true};
  }
};
`;
const press = "https://prtimes.jp/main/html/rd/p/000000012.000000321.html", lp = "https://example.jp/lp/ai";
const browser = await launch();
try {
  for (const width of [1280, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } });
    await context.route("**/js/api-client.js*", r => r.fulfill({ contentType: "application/javascript", body: fixture }));
    await context.route(/^https:\/\/fonts\./, r => r.fulfill({ contentType: "text/css", body: "" }));
    const page = await context.newPage(), errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.goto(BASE + "/marketing/");
    const create = page.locator("#campaign-create"), register = create.getByRole("button", {name:"URLを登録"});
    await register.click();
    assert.match(await page.locator("#campaign-notice").innerText(), /どちらか一方/);
    for (const id of ["marketing-upload-top", "marketing-pr-md-open", "mkt-tab-analytics", "mkt-resume-pr"]) {
      assert.equal(await page.locator("#" + id).isVisible(), false);
    }
    const download = page.waitForEvent("download");
    await page.getByRole("link", {name:"プレスリリースのWordひな形をダウンロード"}).click();
    const word = await download;
    assert.equal(word.suggestedFilename(), "プレスリリースひな形.docx");
    assert.deepEqual(await readFile(await word.path()), await readFile(new URL("../../marketing/press-release-template.docx", import.meta.url)));
    await create.getByLabel("PR TIMESの公開URL").fill(press);
    await register.click();
    const row = page.locator(".campaign-table tbody tr");
    await row.locator('[data-metric=prViews]').filter({hasText:/^0$/}).waitFor();
    assert.equal(await row.locator('[data-metric=visits]').innerText(), "未計測");
    await row.getByRole("button", {name:"地域AI研修の発表"}).click();
    const detail = page.getByRole("dialog");
    await detail.getByLabel("LPの公開URL").fill(lp);
    assert.match(await detail.getByLabel("PR本文用の計測リンク").inputValue(), /utm_campaign=prtimes-000000012.000000321/);
    await detail.getByRole("button", {name:"保存",exact:true}).click();
    await row.locator('[data-metric=visits]').filter({hasText:/^17$/}).waitFor();
    assert.equal(await row.count(), 1);
    assert.equal(await row.getByRole("link", {name:"LP",exact:true}).getAttribute("href"), lp);
    assert.equal(await row.locator('[data-metric=registrations]').innerText(), "未計測");
    await page.goto(BASE + "/marketing/?step=analytics");
    await row.first().waitFor();
    assert.equal(await page.locator("#mkt-tab-list").getAttribute("aria-selected"), "true");
    await row.getByRole("button").click();
    await detail.getByLabel("一覧で非表示にする").check();
    await detail.getByRole("button", {name:"保存",exact:true}).click();
    await detail.waitFor({state:"hidden"});
    assert.equal(await page.locator("#campaign-filter").inputValue(), "hidden");
    await page.locator("#campaign-filter").selectOption("public");
    await row.waitFor({state:"detached"});
    await create.getByLabel("LPの公開URL").fill("https://example.jp/other");
    await register.click();
    await row.getByRole("button", {name:"https://example.jp/other"}).waitFor();
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.deepEqual(errors, []);
    await context.close(); console.log(width + "px URL registration, edit, metrics, archive, deep link and Word download passed");
  }
} finally { await browser.close(); }

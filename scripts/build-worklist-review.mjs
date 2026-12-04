// Generate isolated, browser-only review assets. No server credentials or operational data.
import { readFile, writeFile, cp, mkdir, readdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { calendarBase } from "../test/fixtures/calendar-work-db.mjs";
import { workBase } from "../test/fixtures/task-worklist-db.mjs";
const out=resolve(process.argv[2]||"review/worklist"),pg=resolve("node_modules/@electric-sql/pglite/dist");
await mkdir(join(out,"pg"),{recursive:true});
for(const name of await readdir(pg)){
  if(/^(index\.js|chunk-[\w-]+\.js|pglite\.(?:js|wasm|data)|initdb\.(?:js|wasm))$/.test(name))await cp(join(pg,name),join(out,"pg",name));
}
const sql=async name=>readFile("supabase/migrations/"+name,"utf8");
await writeFile(join(out,"schema.sql"),[calendarBase,await sql("20261203032319_calendar_team_handoffs.sql"),workBase,await sql("20261204090000_task_worklist.sql")].join("\n"));
for(const [from,to] of [["test/fixtures/worklist-review.mjs","review.mjs"],["test/fixtures/worklist-session.mjs","session.mjs"],["js/work-task-list.js","work-task-list.js"],["css/work-task-list.css","work-task-list.css"]])await cp(from,join(out,to));
await writeFile(join(out,"index.html"),`<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self' blob:; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'">
<title>タスク管理の操作確認｜エイト</title><link href="/review/worklist/work-task-list.css" rel="stylesheet">
<style>*{box-sizing:border-box}body{background:#f6f7f4;color:#1c3144;font:15px system-ui,sans-serif;margin:0}header,main,#loading{max-width:1050px;margin:auto;padding:14px 20px}header{display:flex;align-items:center;justify-content:space-between;gap:15px;flex-wrap:wrap}header h1{font-size:24px;margin:6px 0}p{line-height:1.5}select,button,input{font:inherit}summary{cursor:pointer;font-weight:650}main>details{margin:12px 0;background:#fff;padding:12px;border:1px solid #dae2e9;border-radius:10px}.scroll{overflow:auto}table{width:100%;border-collapse:collapse;font-size:12px;margin-top:10px}td,th{border:1px solid #dce4e7;padding:3px;min-width:68px;height:26px}td span{color:#086561}main[hidden]{display:none}header p{font-size:13px;margin:0;color:#526377}</style>
<header><div><h1>ダッシュボード</h1><p>操作確認用のサンプルです。ページを更新すると初期状態に戻ります。</p></div><label>操作する社員 <select id="member"></select></label></header>
<p role="status" id="loading">確認用データを読み込み中…</p><main hidden><div id="metrics" class="wt-metrics"></div><details id="week"><summary>週間カレンダー</summary><div class="scroll"><table aria-label="週間カレンダー"></table></div></details><section id="tasks" class="wt-desk"></section>
<details><summary>担当者への通知 <span id="notices"></span>・今日の日報下書き</summary><ul id="reports"></ul></details></main><script src="/review/worklist/work-task-list.js"></script><script type="module" src="/review/worklist/review.mjs"></script></html>`);

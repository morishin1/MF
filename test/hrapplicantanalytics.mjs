// HR応募分析：既存応募者のデータだけを集計。応募動機などの未記録を推測しない。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext, Script } from "node:vm";
const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
const js=read("js/hr-applicant-analytics.js");
const window={};
runInNewContext(js,{window,URL,Date,Map,Set,Math,Number,String});
const A=window.HRApplicantAnalytics;
const people=[
 {createdAt:"2026-10-23T00:15:00+09:00",source:"Wantedly",jobTitle:"AIまち運営",status:"todo",stage:"applied",interviewCount:0},
 {createdAt:"2026-10-01T14:00:00+09:00",source:"Wantedly",jobTitle:"エンジニア",status:"passed",stage:"casual_interview",interviewCount:1},
 {createdAt:"2026-09-24T00:01:00+09:00",source:"紹介",jobTitle:"AIまち運営",status:"declined",stage:"ceo_interview",interviewCount:1},
 {createdAt:"2026-09-23T23:59:00+09:00",source:"紹介",jobTitle:"営業",status:"accepted",stage:"offer",interviewCount:2},
 {createdAt:"2026-08-10T10:00:00+09:00",source:"SNS",jobTitle:"営業",status:"todo",stage:"applied",interviewCount:0}
];
const d30=A.summarize(people,30,"2026-10-23");
assert.equal(d30.total,3,"30日コホートの日付境界はJST");
assert.equal(d30.interviewRecords,2,"面談記録のある人を集計する");
assert.equal(d30.offerStage,0,"過去の内定者を現在の内定段階として誤認しない");
assert.equal(d30.statusCounts.passed,1);
assert.equal(d30.statusCounts.declined,1);
assert.equal(d30.sources.find(x=>x[0]==="Wantedly")[1],2);
assert.equal(d30.jobs.find(x=>x[0]==="AIまち運営")[1],2);
const view=A.render(d30);
assert.match(view.kpi,/対象期間の応募/);
assert.match(view.outcomes,/見送り・不採用/);
assert.doesNotMatch(JSON.stringify(view),/応募理由：.+確定/,"理由を創作しない");
assert.equal(A.escapeText("<img onerror=alert(1)>"),"&lt;img onerror=alert(1)&gt;");
// 締めた月と今月では比較範囲が異なる。新着・終了や既読状態に左右されない。
const rec=(createdAt,extra={})=>({createdAt,source:"自社サイト",...extra});
const entries=[
  rec("2026-10-20T12:00:00Z"),
  rec("2026-11-01T00:00:00+09:00"),
  rec("2026-11-11T14:59:59Z"),
  rec("2026-11-11T15:00:00Z"),
  rec("2026-11-30T15:00:00Z",{status:"declined",attribution:{first:{
    landing_page:"https://jobs.example.jp/lp/?utm_source=search&token=secret#id",source_url:"https://jobs.example.jp/apply?a=private",utm_medium:"cpc",utm_campaign:"design"}}}),
  rec("2026-12-05T00:00:00Z",{attribution:{first:{referrer:"https://example.com/private",landing_page:"https://jobs.example.jp/lp"}}}),
  rec("2026-12-07T00:00:00Z",{attribution:{last:{landing_page:"https://jobs.example.jp/sales"}}}),
  rec("2026-12-10T00:00:00Z",{attribution:{first:{source_url:"https://example.jp/apply?token=private"}}}),
  rec("2026-12-11T14:59:59Z",{status:"passed",source:"Wantedly"}),
  rec("2026-12-11T15:00:00Z"),
  rec("2026-12-01T00:00:00Z",{source:"TEST・動作確認（採用集計対象外）"}),
  rec("2026-12-01T00:00:00Z",{leadCategory:"mugendojo",attribution:{first:{landing_page:"https://mugendojo.jp/",source_url:"https://mugendojo.jp/counseling"}}})
];
const now=A.insights(entries,"2026-12-11");
assert.equal(now.count,5);
assert.equal(now.total,9);
assert.equal(now.known,3);
assert.equal(now.leadCount,1);
assert.equal(now.months.length,6);
assert.equal(now.months[0].known,false);
assert.equal(now.delta,"+3件（+150%）");
assert.equal(A.insights(entries,"2026-12-11","2026-11").delta,"+2件（+200%）");
assert.equal(A.summarize(entries,11,"2026-12-11").total,5);
const paths=JSON.stringify(now.selectedPaths);
assert.match(paths,/search \/ cpc \/ design → jobs.example.jp\/lp → 申込 jobs.example.jp\/apply/);
assert.match(paths,/example.com → jobs.example.jp\/lp/);
assert.match(paths,/最終記録 jobs.example.jp\/sales/);
assert.match(paths,/LP未記録 → 申込 example.jp\/apply/);
assert.doesNotMatch(paths,/secret|private|#id|mugendojo/);
assert.match(now.leadPaths[0].path,/mugendojo.jp → 申込 mugendojo.jp\/counseling/);
assert.equal(A.insights(entries,"2027-01-01").delta,"-1件（-100%）");
assert.equal(A.insights(entries,"2027-02-01").delta,"0件");
assert.equal(A.insights([],"2027-03-31").delta,"");
assert.equal(A.insights([rec("2028-02-29T00:00:00Z")],"2028-03-31").delta,"-1件（-100%）");
const el={};
A.mount(el,[rec("2026-12-01T00:00:00Z",{source:"<img>",utmSource:"<script>"})],"2026-12-11");
assert.doesNotMatch(el.innerHTML,/<img>|<script>/);
assert.match(el.innerHTML,/&lt;img&gt;/);
const page=read("hr/index.html"),nav=read("js/hr-nav-analytics.js"),apps=read("hr/applicants.html");
for(const src of page.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g))
 if(src[1].trim())new Script(src[1]);
assert.match(page,/HRApplicantAnalytics\.summarize/);
assert.match(page,/応募動機・応募経路の詳しい理由：未収集/);
assert.match(nav,/applicant\.innerHTML/);
assert.match(nav,/oldDashboard\.innerHTML/);
assert.match(nav,/nav\.insertBefore\(applicant,oldDashboard\)/);
assert.match(page,/hr-nav-analytics\.js\?v=20261114portal2/);
assert.match(apps,/<h1 class="hr-title">応募者管理<\/h1>/);
console.log("HR応募分析：JST・期間・媒体・職種・段階・未記録・XSS・ナビ 静的チェック OK");

// Never insert uploaded markup into the management DOM. The sandbox is opaque.
(function(root){
"use strict";
const MAX_BYTES=10*1024*1024;
const innerCSP="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob: https://fonts.gstatic.com; connect-src blob:; frame-src blob: data:; base-uri 'none'; form-action 'none'; object-src 'none'";
function protectHtml(html){
 return '<!doctype html><meta http-equiv="Content-Security-Policy" content="'+innerCSP+'"><meta name="referrer" content="no-referrer">'+String(html).replace(/^\uFEFF?\s*<!doctype\s+html[^>]*>/i,"");
}
function titleFromHtml(text,name){
 const m=String(text).slice(0,200000).match(/<title[^>]*>([^<]{1,400})<\/title\s*>/i);
 return ((m?.[1]||String(name).replace(/\.html?$/i,"")).replace(/&amp;/g,"&").replace(/&quot;/g,'"').replace(/[\u0000-\u001f]/g," ").trim()).slice(0,120);
}
function warnings(html){
 const issues=[];
 if(/\[(?:運営事業者名|人材紹介事業に関する表示)\]|(?:公開前に入力|公開不可)/.test(html))issues.push("未確定の事業者表記があります。");
 if(/self\.setState\(\{\s*errs:\s*\{\},\s*sent:\s*true\s*\}\)/.test(html))issues.push("問い合わせ送信が画面上の模擬処理です。実際の受付先に接続してください。");
 return issues;
}
function frameHtml(frame,html){
 frame.setAttribute("sandbox","allow-scripts");
 frame.setAttribute("referrerpolicy","no-referrer");
 frame.srcdoc=protectHtml(html);
}
root.MarketingHTMLUpload=Object.freeze({MAX_BYTES,innerCSP,protectHtml,titleFromHtml,warnings,frameHtml});
})(typeof window==="undefined"?globalThis:window);

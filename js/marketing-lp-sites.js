// Only these brand origins can be used to build or verify a public URL.
export const sites = Object.freeze({
 corp: {name:"エイト公式サイト", origin:"https://8grp.co.jp", adapter:true},
 space: {name:"EIGHT SPACE", origin:"https://8sp.jp", adapter:true},
 enger: {name:"ENGER", origin:"https://enger.jp", adapter:true},
 mugen: {name:"無限道場", origin:"https://mugendojo.jp", adapter:true},
 machi: {name:"AIまち", origin:"https://ai-machi.jp", adapter:true}
});
const reserved = new Set(["index","index-html","admin","api","assets","preview","feed","news","food","robots","sitemap","published"]);
export function validSlug(value) {
 return typeof value==="string" && /^(?=.{3,80}$)[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && !reserved.has(value);
}
export function plannedUrl(site,slug) {
 return Object.hasOwn(sites,site) && validSlug(slug) ? sites[site].origin+"/lp/"+slug : null;
}
export function productionSettings(value) {
 if(!value || typeof value!=="object" || !["both","press","lp"].includes(value.outputs) ||
   !Object.hasOwn(sites,value.site_id) || !["service","career","event"].includes(value.template) ||
   (value.slug!==""&&!validSlug(value.slug)) || typeof value.cta!=="string" || value.cta.length>50)return null;
 return {outputs:value.outputs,site_id:value.site_id,slug:value.slug,template:value.template,cta:value.cta};
}

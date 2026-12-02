import {sites} from "./marketing-lp-sites.js?v=20261203md1";
export const states={archived:"アーカイブ済み",draft:"下書き",review:"確認待ち",verifying:"公開確認中",live:"公開済み",failed:"公開確認失敗",stopping:"停止確認中",stop_failed:"停止確認失敗",stopped:"公開停止"};
export function mountList(root){
 if(root.dataset.mounted)return;
 root.dataset.mounted="true";
 const $=id=>root.querySelector("#lp-list-"+id),site=$("site");
 for(const [id,brand] of Object.entries(sites))site.add(new Option(brand.name,id));
 let page=0,seq=0;
 async function load(){
  const token=++seq;
  $("status").textContent="LP一覧を読み込んでいます…";$("rows").replaceChildren();$("more").hidden=true;
  $("prev").hidden=page===0;
  const q=new URLSearchParams({list:"1",page,site:site.value,state:$("filter").value,search:$("search").value});
  try{
   const result=await API.api("/api/marketing/lps?"+q);
   if(token!==seq)return;
   for(const row of result.items){
    const box=document.createElement("article"),title=document.createElement("strong"),detail=document.createElement("span"),link=document.createElement("a");
    box.className="mk-item";title.textContent=row.title||"無題";detail.textContent=[sites[row.site]?.name,states[row.state],row.hasChanges?"下書き更新あり":"",row.updatedAt?.slice(0,10)].filter(Boolean).join(" ／ ");
    link.href="lp.html?"+new URLSearchParams({pr:row.pr,id:row.id});link.textContent="編集・確認";
    box.append(title,detail,link);if(row.url){const publicLink=document.createElement("a");publicLink.href=row.url;publicLink.textContent="公開LP";publicLink.target="_blank";publicLink.rel="noopener noreferrer";box.append(publicLink);}
    $("rows").append(box);
   }
   $("status").textContent=result.items.length?(page+1)+"ページ目・"+result.items.length+"件":"該当するLPはありません。";
   $("more").hidden=!result.more;
  }catch{if(token===seq)$("status").textContent="一覧を取得できません。保存先・権限を確認してください。";}
 }
 const reset=()=>{page=0;load();};$("form").onsubmit=e=>{e.preventDefault();reset();};site.onchange=reset;$("filter").onchange=reset;
 $("more").onclick=()=>{page++;load();};$("prev").onclick=()=>{if(page>0)page--;load();};
 load();
}

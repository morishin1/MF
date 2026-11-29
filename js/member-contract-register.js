(function(){
  "use strict";
  function el(tag,text){const n=document.createElement(tag);if(text!=null)n.textContent=text;return n;}
  async function mount(root,retired=false) {
    if(!root)return;
    const route=retired?"/api/retiree/contract-register":"/api/sign/contract-register";
    async function render(){
      try{
        const d=await API.api(route), rows=d.rows||[];
        root.hidden=!rows.length;root.replaceChildren();if(!rows.length)return;
        root.append(el("h2",retired?"Officeからの退職書類":"Officeからの契約書"));
        for(const r of rows){
          const group=el("article"), heading=el("h3",r.title);group.append(heading);
          const labels=[];
          if(r.state==="sent")labels.push(d.preview?"署名待ち（プレビュー）":"署名待ち。LegalSignから届いたメールを開いて署名してください。");
          if(r.state==="signed")labels.push("締結済み");if(r.state==="done")labels.push("確認完了");
          if(r.due_on && !["signed","done"].includes(r.state)){
            labels.push("対応期日 "+r.due_on.replaceAll("-","/"));
            if(r.due_on<d.today){labels.push("期限超過");group.classList.add("cr-member-overdue");}
          }
          if(labels.length)group.append(el("p",labels.join("　")));
          for(const file of [...r.files].reverse()){
            const b=el("button",(file.kind==="signed"?"締結済みPDF　":"PDF　")+file.name);b.type="button";
            b.onclick=async()=>{
              const w=window.open("about:blank","_blank");if(w)w.opener=null;
              try{const f=await API.api(route+"?case="+encodeURIComponent(r.id)+"&file="+encodeURIComponent(file.id));
                if(w)w.location.replace(f.url);else location.assign(f.url);}
              catch(e){w?.close();group.querySelector('[role="alert"]')?.remove();const msg=el("p",e.hint||"PDFを開けませんでした。");msg.setAttribute("role","alert");group.append(msg);}
            };group.append(b);
          }root.append(group);
        }
      }catch(e){
        root.replaceChildren();root.hidden=false;const p=el("p",e.hint||"契約書を取得できませんでした。");
        const retry=el("button","再読み込み");retry.type="button";retry.onclick=render;root.append(p,retry);
      }
    }
    await render();
  }
  window.MemberContractRegister={mount};
})();

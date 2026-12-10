// HR応募分析：既存の応募者APIだけを使用する読み取り専用の集計。
// 既存のstageは「現在いる段階」。過去に通過した事実として扱わない。
// 面談は interviewCount（予約・キャンセルも含み得る）なので「面談記録あり」表記。
// 理由情報が無い場合は推測せず「未収集」と表示する。
(function(root){
  "use strict";
  const CLOSED=new Set(["passed","declined","position_closed"]);
  const LABELS={passed:"見送り・不採用",declined:"本人辞退",position_closed:"募集終了"};
  const STAGES=[
    ["applied","新規応募"],["casual_interview","カジュアル面談"],
    ["ceo_recommend","社長推薦"],["ceo_interview","社長面談"],
    ["offer","内定"],["joining_scheduled","入社予定"]
  ];
  const escapeText=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const jstDay=v=>{const t=Date.parse(v);return Number.isFinite(t)?new Date(t+9*3600000).toISOString().slice(0,10):"";};
  const jstMonth=v=>jstDay(v).slice(0,7);
  const defaultSource=v=>String(v||"未記録").trim()||"未記録";
  const defaultJob=v=>String(v||"未記録").trim()||"未記録";
  const dateRange=(today,days)=>{
    const base=new Date(today+"T00:00:00Z");
    base.setUTCDate(base.getUTCDate()-(days-1));
    return base.toISOString().slice(0,10);
  };
  const percent=(part,total)=>total?Math.round(part/total*100)+"%":"—";
  function period(applicants,days,today){
    const since=dateRange(today,days);
    return (applicants||[]).filter(a=>{
      const date=jstDay(a.createdAt);
      return date&&date>=since&&date<=today;
    });
  }
  function groups(rows,key){
    const map=new Map();
    for(const r of rows)map.set(key(r),(map.get(key(r))||0)+1);
    return [...map.entries()].sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],"ja"));
  }
  function summarize(applicants,days,today){
    applicants=applicants.filter(recruitment);
    const cohort=period(applicants,days,today);
    const statuses=Object.fromEntries([...CLOSED].map(x=>[x,cohort.filter(a=>a.status===x).length]));
    const active=cohort.filter(a=>!CLOSED.has(a.status)&&!["accepted","done"].includes(a.status));
    const interviewRecords=cohort.filter(a=>Number(a.interviewCount)>0).length;
    const offerStage=cohort.filter(a=>["offer","joining_scheduled"].includes(a.stage)&&!CLOSED.has(a.status)).length;
    const todayMonth=today.slice(0,7);
    const months=[];
    const md=new Date(today.slice(0,7)+"-15T12:00:00+09:00");
    for(let i=5;i>=0;i--){
      const d=new Date(md.getTime());
      d.setUTCMonth(md.getUTCMonth()-i);
      const month=new Date(d.getTime()+9*3600000).toISOString().slice(0,7);
      months.push({name:month,count:cohort.filter(a=>jstMonth(a.createdAt)===month).length});
    }
    return {
      period:days,total:cohort.length,active:active.length,interviewRecords,offerStage,
      statusCounts:statuses,stage:STAGES.map(([id,label])=>({id,label,n:cohort.filter(a=>a.stage===id).length})),
      sources:groups(cohort,a=>defaultSource(a.source)),
      jobs:groups(cohort,a=>defaultJob(a.jobTitle)),
      trend:months,currentMonth:todayMonth,
      share:percent(interviewRecords,cohort.length),
      limited:applicants.length>=1000,
      hasMotivation:false,hasRejectionReasons:false,
    };
  }
  function bars(rows,maxRows=8){
    if(!rows.length)return '<p class="ha-empty">対象データはありません。</p>';
    const max=Math.max(1,...rows.map(r=>r[1]));
    const total=rows.reduce((v,r)=>v+r[1],0);
    return rows.slice(0,maxRows).map(([label,n])=>
      '<div class="ha-bar-row"><div class="ha-bar-label">'+escapeText(label)+'</div>'+
      '<div class="ha-bar-track"><div class="ha-bar-value" style="width:'+(n?Math.max(n/max*100,3):0)+'%"></div></div>'+
      '<b>'+n+'件</b><span class="ha-bar-pct">'+percent(n,total)+'</span></div>'
    ).join("");
  }
  function render(data){
    const states=Object.entries(LABELS).map(([id,label])=>[label,data.statusCounts[id]||0]);
    const stageMax=Math.max(1,...data.stage.map(x=>x.n));
    const trends=data.trend, trendMax=Math.max(1,...trends.map(x=>x.count));
    return {
      kpi:
        '<div class="ha-kpi"><span>対象期間の応募</span><strong>'+data.total+'</strong><small>名</small></div>'+
        '<div class="ha-kpi"><span>面談記録あり</span><strong>'+data.interviewRecords+'</strong><small>名（記録率 '+data.share+'）</small></div>'+
        '<div class="ha-kpi"><span>内定段階にいる人数</span><strong>'+data.offerStage+'</strong><small>名（現在の状態）</small></div>'+
        '<div class="ha-kpi"><span>選考中・対応中</span><strong>'+data.active+'</strong><small>名</small></div>',
      source:bars(data.sources),
      jobs:bars(data.jobs),
      outcomes:bars(states,3),
      stages:data.stage.map(x=>
        '<div class="ha-stage-row"><span>'+escapeText(x.label)+'</span><div class="ha-bar-track"><div class="ha-bar-value" style="width:'+(x.n?Math.max(3,x.n/stageMax*100):0)+'%"></div></div><b>'+x.n+'人</b></div>'
      ).join(""),
      trend:trends.map(x=>
        '<div class="ha-trend-col"><b>'+x.count+'</b><div class="ha-trend-track"><i style="height:'+(x.count?Math.max(4,x.count/trendMax*100):0)+'%"></i></div><small>'+escapeText(x.name.slice(5))+'月</small></div>'
      ).join(""),
      note:(data.limited
        ? '応募者APIは現在、最大1000件を取得します。1000件以上の全期間集計は集計専用APIが必要です。'
        : '応募者の登録日を基準とした対象期間の集計です。')+
        ' 面談記録には予約・キャンセルが含まれる場合があります。段階は現在の値であり、過去の通過者数ではありません。'
    };
  }
  // 応募の母集団には終了者も含める。無限道場の相談受付は別集計。
  const counted=a=>!String(a.source||"").includes("採用集計対象外");
  const recruitment=a=>counted(a)&&a.leadCategory!=="mugendojo";
  function monthAt(today,offset){
    const [year,month]=today.split("-").map(Number);
    return new Date(Date.UTC(year,month-1+offset,1)).toISOString().slice(0,7);
  }
  const monthLabel=m=>Number(m.slice(5))+"月";
  function pageInfo(value){
    try{
      const u=new URL(value);
      if(!["http:","https:"].includes(u.protocol)||u.username||u.password)return null;
      return {site:u.host,page:u.host+u.pathname.replace(/\/+$/,""),query:u.searchParams};
    }catch{return null;}
  }
  function route(a){
    const attr=a.attribution||{}, first=attr.first||{}, last=attr.last||{};
    const initial=pageInfo(first.landing_page);
    const lp=initial||pageInfo(last.landing_page);
    const touch=lp&&!initial?last:first;
    const form=pageInfo(touch.source_url);
    const origin=touch.utm_source||lp?.query.get("utm_source")||(touch===first&&a.utmSource)||pageInfo(touch.referrer)?.site;
    const medium=touch.utm_medium||lp?.query.get("utm_medium")||(touch===first&&a.utmMedium);
    const campaign=touch.utm_campaign||lp?.query.get("utm_campaign")||(touch===first&&a.utmCampaign);
    const via=[origin,medium,campaign].filter(Boolean).join(" / ");
    const path=lp?(initial?"":"最終記録 ")+lp.page:"LP未記録";
    const steps=[via||(lp||form?"流入元未記録":""),path,form&&form.page!==lp?.page?"申込 "+form.page:""].filter(Boolean);
    return {source:defaultSource(a.source),lp:lp?.page||"",path:steps.join(" → ")};
  }
  function insights(applicants,today,selected=today.slice(0,7)){
    const all=applicants.filter(counted).map(a=>({a,date:jstDay(a.createdAt)})).filter(r=>r.date&&r.date<=today);
    const jobs=all.filter(r=>recruitment(r.a));
    const first=jobs.reduce((d,r)=>r.date<d?r.date:d,today).slice(0,7);
    const months=Array.from({length:7},(_,i)=>{
      const key=monthAt(today,i-6);
      return {key,known:key>=first,rows:jobs.filter(r=>r.date.startsWith(key))};
    });
    const current=months.slice(1).find(m=>m.key===selected)||months[6];
    const prev=months[months.indexOf(current)-1], partial=current===months[6];
    const day=Number(today.slice(8));
    const end=partial?Math.min(day,new Date(Date.parse(current.key+"-01T00:00:00Z")-86400000).getUTCDate()):31;
    const before=prev.rows.filter(r=>Number(r.date.slice(8))<=end).length;
    const count=current.rows.length, diff=count-before;
    const delta=prev.known?(diff>0?"+":"")+diff+"件"+(before?"（"+(diff>0?"+":"")+Number((diff/before*100).toFixed(1))+"%）":""):"";
    const previous=monthLabel(prev.key)+(partial?"1〜"+end+"日":"");
    const compare=prev.known?previous+" "+before+"件比　"+delta:"比較できる前月の記録がありません";
    const routes=rows=>groups(rows,r=>JSON.stringify(route(r.a))).map(([key,n])=>({...JSON.parse(key),n}));
    const recent=all.filter(r=>r.date>=months[1].key);
    const six=recent.filter(r=>recruitment(r.a));
    const paths=routes(six), leads=recent.filter(r=>r.a.leadCategory==="mugendojo");
    return {months:months.slice(1).map(m=>({key:m.key,count:m.rows.length,known:m.known})),
      key:current.key,count,compare,partial,day,delta,diff,paths,total:six.length,
      selectedPaths:routes(current.rows),known:paths.reduce((n,r)=>n+(r.lp?r.n:0),0),
      leadPaths:routes(leads),leadCount:leads.length,limited:applicants.length>=1000};
  }
  function pathRows(rows){
    if(!rows.length)return '<p>応募の記録はありません。</p>';
    return rows.map(r=>`<div class="hi-row"><span><b>${escapeText(r.source)}</b><small>${escapeText(r.path)}</small></span><strong>${r.n}件</strong></div>`).join("");
  }
  function byLandingPage(paths){
    const byPage=new Map();
    for(const r of paths){
      if(!byPage.has(r.lp))byPage.set(r.lp,[]);
      byPage.get(r.lp).push(r);
    }
    return [...byPage].sort(([a],[b])=>Number(!a)-Number(!b)||a.localeCompare(b)).map(([lp,rows])=>{
      const n=rows.reduce((sum,r)=>sum+r.n,0);
      return `<h3>${escapeText(lp||"LP未記録")}　${n}件</h3>${pathRows(rows)}`;
    }).join("")||"<p>応募の記録はありません。</p>";
  }
  function mount(el,applicants,today){
    function draw(key){
      const d=insights(applicants,today,key);
      const max=Math.max(1,...d.months.map(m=>m.count));
      const label=monthLabel(d.key)+(d.partial?"1〜"+d.day+"日":"");
      const chart=d.months.map(m=>`<button type="button" data-month="${m.key}" aria-pressed="${m.key===d.key}"
        aria-label="${m.key} ${m.known?m.count+'件':'記録なし'}" ${m.known?'':'disabled'}>
        <b>${m.known?m.count:'—'}</b><i style="height:${m.count?Math.max(4,64*m.count/max):2}px"></i>
        <span>${monthLabel(m.key)}</span></button>`).join("");
      el.innerHTML=`<h2>応募分析<a href="/hr/">詳しい分析を見る →</a></h2>
        <div class="hi-grid"><div>
        <div aria-live="polite" class="hi-summary"><strong>${label}　${d.count}件</strong>
        <span class="${d.diff>0&&d.delta?'hi-up':''}">${d.compare}</span></div>
        <div class="hi-chart" role="group" aria-label="月を選んで流入経路を表示">${chart}</div>
        <p>月を選ぶと流入経路が切り替わります。今月は前月の同じ日までと比較します。</p></div>
        <div><h3>${label}の応募媒体・流入経路</h3><div class="hi-routes">${pathRows(d.selectedPaths)}</div></div></div>
        <details><summary>直近6か月のLP別内訳　LP記録あり ${d.known}件 ／ 未記録 ${d.total-d.known}件</summary>
        ${byLandingPage(d.paths)}</details>
        ${d.leadCount?`<details><summary>無限道場の面談申込　直近6か月 ${d.leadCount}件（応募数に含めません）</summary>${pathRows(d.leadPaths)}</details>`:""}
        <p class="hi-note">応募者の登録日（日本時間）で集計。選考終了を含み、集計対象外のテストを除きます。— は初回記録より前の月です。${d.limited?" 取得上限の1,000件に達したため、一部の応募が含まれない場合があります。":""}</p>`;
    }
    el.onclick=e=>{
      const btn=e.target.closest("button[data-month]");
      if(!btn)return;
      const key=btn.dataset.month;
      draw(key);
      el.querySelector('button[aria-pressed="true"]').focus({preventScroll:true});
    };
    draw();
  }
  root.HRApplicantAnalytics={summarize,render,escapeText,period,insights,mount};
})(typeof window!=="undefined"?window:globalThis);

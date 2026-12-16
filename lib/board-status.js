// Boardへの通信は読み取りだけ。金額、顧客情報、明細をGWに返さない。
const states = new Map([[1,"未請求"],[4,"請求OK"],[2,"請求済"],[5,"一部入金済"],[3,"入金済"],[9,"回収不能"]]);
export async function boardStatus(tenant,month,env=process.env,read=fetch){
  const {BOARD_TENANT_ID,BOARD_API_KEY,BOARD_API_TOKEN,BOARD_PROJECT_MAP,BOARD_MONTH_OFFSET}=env;
  if(!tenant || BOARD_TENANT_ID!==tenant) return {note:"Board未接続",get:()=>null};
  try{
    if(!BOARD_API_KEY||!BOARD_API_TOKEN||!["0","1"].includes(BOARD_MONTH_OFFSET)) throw Error();
    const map=JSON.parse(BOARD_PROJECT_MAP);
    if(!map||Array.isArray(map)||typeof map!=="object")throw Error();
    const start=new Date(month+"-01T00:00:00Z");
    start.setUTCMonth(start.getUTCMonth()+Number(BOARD_MONTH_OFFSET));
    const from=start.toISOString().slice(0,10);
    start.setUTCMonth(start.getUTCMonth()+1,0);
    const to=start.toISOString().slice(0,10);
    const projects=new Map();
    const signal=AbortSignal.timeout(8000);
    for(let page=1;;page++){
      if(page>20)throw Error();
      const params=new URLSearchParams({invoice_date_gteq:from,invoice_date_lteq:to,per_page:100,page});
      const res=await read("https://api.the-board.jp/v1/invoices?"+params,{
        method:"GET",redirect:"error",signal,cache:"no-store",
        headers:{"x-api-key":BOARD_API_KEY,Authorization:"Bearer "+BOARD_API_TOKEN}
      });
      if(!res.ok)throw Error();
      const rows=await res.json();
      if(!Array.isArray(rows))throw Error();
      for(const r of rows){
        const id=String(r.project_id);
        if(!/^\d+$/.test(id)||!r.invoice_date||r.invoice_date<from||r.invoice_date>to)continue;
        projects.set(id,projects.has(id)?null:states.get(r.invoice_status)||null);
      }
      if(rows.length<100)break;
    }
    return {note:"Board参照中（請求月 "+from.slice(0,7)+"）",get:contract=>{
      const id=String(map[contract]);
      return /^\d+$/.test(id)?projects.get(id)||"要照合":"未照合";
    }};
  }catch{
    console.error("board_status_unavailable");
    return {note:"Board取得失敗。接続設定と権限を確認してください。",get:()=>"取得失敗"};
  }
}
export function workflow(r){
  if(["回収不能","取得失敗","要照合","未照合"].includes(r.board))return "確認待ち";
  if(["請求済","一部入金済","入金済"].includes(r.board))return "請求済";
  if(r.sent)return ["未請求","請求OK"].includes(r.board)?"確認待ち":"送付記録あり";
  if(r.waiting)return "受諾待ち";
  if(r.task?.status==="done"||r.created||[r.candidate?.created,r.candidate?.sent].includes("済"))return "確認待ち";
  return r.task?"対応中":"未対応";
}

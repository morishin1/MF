import { requireUser } from "../../lib/auth.js";
import { gwContext } from "../../lib/gw.js";
import { admin } from "../../lib/supabase.js";
import { json,methodNotAllowed } from "../../lib/http.js";
import { HANDOFFS,pages } from "../../lib/office-legalsign.js";

export function createHandler(deps={}) {
  const D={requireUser,gwContext,admin,preview:process.env.VERCEL_ENV==="preview",...deps};
  return async (req,res)=>{
    res.setHeader("Cache-Control","private, no-store");
    if (req.method!=="GET") return methodNotAllowed(res,["GET"]);
    const user=await D.requireUser(req,res); if(!user) return;
    const ctx=await D.gwContext(user.id), employee=ctx.employee;
    if(!ctx.tenantId || !employee?.id) return json(res,403,{error:"not_enrolled"});
    try {
      const sb=D.admin();
      const own=(table,cols)=>sb.from(table).select(cols).eq("tenant_id",ctx.tenantId).eq("employee_id",employee.id);
      const {data:eligible,error}=await own("gw_office_contract_review_roster","employee_id").maybeSingle();
      if(error) throw error;
      const [external,native]=await Promise.all([
        eligible ? pages(()=>own(HANDOFFS,D.preview?"id,title,due_on":"id,title,due_on,signing_url").eq("status","sent").order("id"),D.preview) : [],
        pages(()=>own("gw_sign_requests","id,title,due_on").eq("doc_kind","employment").eq("status","sent").is("signed_at",null).order("id")),
      ]);
      const pending=[
        ...external.map(row=>({id:row.id,title:row.title,dueOn:row.due_on,provider:"legalsign",url:D.preview?null:row.signing_url})),
        ...native.map(row=>({id:row.id,title:row.title,dueOn:row.due_on,provider:"gw",url:D.preview?null:"/contracts.html?id="+encodeURIComponent(row.id)})),
      ];
      return json(res,200,{pending,readOnly:D.preview});
    } catch {return json(res,503,{hint:"契約書の署名依頼を取得できませんでした。"});}
  };
}
export default createHandler();

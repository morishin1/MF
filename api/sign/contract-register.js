import { requireUser } from "../../lib/auth.js";
import { gwContext } from "../../lib/gw.js";
import { admin } from "../../lib/supabase.js";
import { json,methodNotAllowed } from "../../lib/http.js";
import { resources,memberResult,handleError } from "../../lib/office-contract-register.js";

export function createHandler(deps={}) {
  const D={requireUser,gwContext,admin,resources,...deps};
  return async(req,res)=>{
    res.setHeader("Cache-Control","private, no-store");
    if(req.method!=="GET") return methodNotAllowed(res,["GET"]);
    const user=await D.requireUser(req,res);
    if(!user) return;
    const ctx=await D.gwContext(user.id);
    if(!ctx.tenantId || !ctx.employee?.id) return json(res,403,{hint:"本人のアカウントでログインしてください。"});
    try {return json(res,200,await memberResult(D.admin(),D.resources(),ctx.tenantId,ctx.employee.id,new URL(req.url,"http://localhost").searchParams));}
    catch(e){return handleError(res,json,e);}
  };
}
export default createHandler();

import { requireRetiree } from "../../lib/retiree-gate.js";
import { admin } from "../../lib/supabase.js";
import { json,methodNotAllowed } from "../../lib/http.js";
import { resources,memberResult,handleError } from "../../lib/office-contract-register.js";

export default async function handler(req,res) {
  res.setHeader("Cache-Control","private, no-store");
  if(req.method!=="GET") return methodNotAllowed(res,["GET"]);
  const who=await requireRetiree(req,res);
  if(!who) return;
  const {id,tenant_id}=who.employee;
  try {return json(res,200,await memberResult(admin(),resources(),tenant_id,id,new URL(req.url,"http://localhost").searchParams,true));}
  catch(e){return handleError(res,json,e);}
}

import { requireUser } from "../../lib/auth.js";
import { gwContext, canOfficeHr, canSeeSalary } from "../../lib/gw.js";
import { admin } from "../../lib/supabase.js";
import { json, readJson, methodNotAllowed } from "../../lib/http.js";
import { gwLog } from "../../lib/gw-audit.js";
import { ymd } from "../../lib/jst.js";
import { validId, pages } from "../../lib/office-legalsign.js";
import { readOnboardingVisibility, changeOnboardingVisibility } from "../../lib/office-onboarding-visibility.js";
import { isOnboardingCase, onboardingTemplate } from "../../lib/office-onboarding-forms.js";
import { resources,rowsOf,counts,personKeyOf,ownerQuery,fileInfo,fileUrl,officeDocumentLink,writeCase,writeBatch,handleError,problem } from "../../lib/office-contract-register.js";

export function createHandler(deps={}) {
  const D={requireUser,gwContext,admin,resources,gwLog,...deps};
  return async function handler(req,res) {
    res.setHeader("Cache-Control","private, no-store");
    const user=await D.requireUser(req,res);
    if(!user) return;
    const ctx=await D.gwContext(user.id);
    if(!ctx.tenantId || !canOfficeHr(ctx)) return json(res,403,{error:"forbidden",hint:"Office人事・労務の権限が必要です。"});
    const tenant=ctx.tenantId, canFiles=canSeeSalary(ctx), r=D.resources(), sb=D.admin();
    try {
      if(req.method==="POST") {
        const body=await readJson(req);
        if(body.action==="onboardingVisibility"){
          const result=await changeOnboardingVisibility(sb,r,tenant,user.id,body);
          if(!r.preview)await D.gwLog({tenantId:tenant,actorId:user.id,action:"office.onboarding.visibility",target:body.subjectKind+":"+body.subjectId,detail:{mode:body.mode,reason:body.reason||""}});
          return json(res,200,result);
        }
        if(body.action==="batch") {
          const result=await writeBatch(sb,r,tenant,user.id,body,canFiles);
          if(!r.preview && result.changed) await D.gwLog({tenantId:tenant,actorId:user.id,action:"office.contract_register.batch",target:"contract_register",
            detail:{operation:body.operation,fields:Object.keys(body.fields||{}),ids:body.items.map(item=>item.id),changed:result.changed}});
          return json(res,200,result);
        }
        const result=await writeCase(sb,r,tenant,user.id,body,canFiles);
        if(body.action!=="prepareFile" && !r.preview) await D.gwLog({tenantId:tenant,actorId:user.id,action:"office.contract_register."+body.action,target:"contract:"+result.id,
          detail:body.action==="onboardingCheck"?{key:body.key,checked:body.checked}:body.action==="state"?{state:body.state}:body.action==="legalLink"?{kind:body.kind,registered:!!body.url}:{fileId:body.fileId||null}});
        return json(res,200,result);
      }
      if(req.method!=="GET") return methodNotAllowed(res,["GET","POST"]);
      const q=new URL(req.url,"http://localhost").searchParams, today=ymd();
      if(q.has("onboardingForm")) {
        const form=await onboardingTemplate(sb,tenant,q.get("onboardingForm"));
        res.statusCode=200;
        res.setHeader("Content-Type","application/pdf");
        res.setHeader("Content-Disposition","attachment; filename*=UTF-8''"+encodeURIComponent(form.filename));
        return res.end(form.bytes);
      }
      if(q.has("file") || q.get("legal")==="office") {
        if(!canFiles) problem(403,"契約書類を閲覧する権限が必要です。");
        if(!validId(q.get("case")) || (q.has("file") && !validId(q.get("file")))) problem(404,"書類が見つかりません。");
        const {data,error}=await ownerQuery(sb,r,tenant).eq("id",q.get("case")).maybeSingle();
        if(error) throw error;
        if(!data) problem(404,"PDFが見つかりません。");
        if(q.get("legal")==="office") return json(res,200,officeDocumentLink(data));
        return json(res,200,await fileUrl(sb,r,data,q.get("file"),q.get("download")==="1"));
      }
      // Preview imports confirmed HR facts into its own register without installing
      // triggers on shared HR. The release migration handles consent at write time.
      if(r.preview) {
        const sync=await sb.rpc("gw_office_sync_hr_contracts_preview",{p_tenant:tenant});
        if(sync.error) throw sync.error;
      }
      const rows=await rowsOf(sb,r,tenant), summary=counts(rows,today);
      if(q.get("summary")==="1") return json(res,200,{...summary,todayDate:today});
      const personKey=personKeyOf(rows);
      const directory=await pages(()=>sb.from("gw_employees").select("id,display_name,email,user_id,status").eq("tenant_id",tenant).order("id"));
      let rosterMeta=null,visibilityReady=false;
      if(q.has("onboardingSheet")){
        try{rosterMeta=await readOnboardingVisibility(sb,r,tenant,rows);visibilityReady=true;}
        catch(e){console.error("[office/onboarding] visibility unavailable",e?.code||"unavailable");}
      }
      return json(res,200,{summary,today,preview:r.preview,canFiles,...(q.has("onboardingSheet")?{rosterMeta,visibilityReady}:{}),
        people:directory.filter(p=>p.user_id).map(p=>({id:p.id,name:p.display_name,email:canFiles?p.email:null,status:p.status})),
        rows:(q.has("onboardingSheet")?rows.filter(row=>isOnboardingCase(row)):rows).map(row=>({id:row.id,person_key:personKey(row),party_id:row.party_id,employee_id:row.employee_id,party_name:row.party_name,
          recipient_email:canFiles?row.recipient_email:null,title:row.title,category:row.category,reference:row.reference,period_from:row.period_from,period_to:row.period_to,
          renewal:row.renewal,due_on:row.due_on,state:row.state,priority:row.priority,needs_signature:row.needs_signature,
          hr_agreed_at:row.hr_agreed_at||null,hr_applicant_id:row.hr_applicant_id||null,
          note:row.note,revision:row.revision,archived_at:row.archived_at,hasOfficeLink:canFiles && !!row.legalsign_office_url,
          hasSigningLink:canFiles && !!row.legalsign_signer_url,files:canFiles?row.files.map(f=>({...fileInfo(f),onboardingPacket:!!f.contractSourceId})):[],fileCount:row.files.length,
          ...(isOnboardingCase(row)?{onboardingChecks:row.onboarding_checks||{}}:{}),
          preparing:!!row.prepared_by,myPreparation:row.prepared_by===user.id,sent_at:row.sent_at,signed_at:row.signed_at||null,sent_file_id:canFiles?row.sent_file_id:null}))});
    } catch(e) {return handleError(res,json,e);}
  };
}
export default createHandler();

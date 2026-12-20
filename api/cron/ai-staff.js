import {admin} from '../../lib/supabase.js';
import {gwContext} from '../../lib/gw.js';
import {json} from '../../lib/http.js';
import {eligible,change} from '../../lib/ai-staff.js';
import {japanDay,readKpi} from '../../lib/ai-staff-kpi.js';

export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET'||process.env.VERCEL_ENV!=='production'||!process.env.CRON_SECRET||
    req.headers.authorization!=='Bearer '+process.env.CRON_SECRET)return json(res,403,{error:'denied'});
  const today=japanDay(),ids=(process.env.AI_STAFF_EMPLOYEE_IDS||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(!ids.length)return json(res,200,{enabled:false});
  const db=admin(), table=()=>db.from('gw_ai_pilot');
  const {data,error}=await table().select('tenant_id,revision,payload');
  if(error)return json(res,503,{error:'db'});
  let failed=0;
  for(const {tenant_id,revision,payload} of data){
    const job=payload.schedule;
    if(!job||payload.lastRun?.date===today&&payload.lastRun?.ok)continue;
    let next=structuredClone(payload);
    try{
      const roster=await db.from('gw_employees').select('user_id,id').eq('tenant_id',tenant_id).in('id',[job.by,job.reviewer]);
      if(roster.error||roster.data.length!==2)throw Error();
      for(const p of roster.data){
        const c=await gwContext(p.user_id);
        if(!eligible(c,ids)||c.tenantId!==tenant_id||c.employee.id!==p.id||
          p.id===job.by&&!c.roles.includes('owner'))throw Error();
      }
      if(!payload.agents.some(a=>a.id===job.agent&&a.active))continue;
      const input=await readKpi();
      next=change(payload,{...input,action:'request',reviewer:job.reviewer,agent:job.agent},
        {id:job.by,owner:true},roster.data).s;
      next.lastRun={date:today,ok:true};
    }catch{
      next.lastRun={date:today,ok:false};
      failed++;
    }
    const saved=await table().update({payload:next,revision:revision+1,updated_at:new Date().toISOString()})
      .eq('tenant_id',tenant_id).eq('revision',revision).select('revision').maybeSingle();
    if(!saved.data)failed++;
  }
  return json(res,failed?503:200,{failed});
}

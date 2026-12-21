import {admin} from '../../lib/supabase.js';
import {gwContext,canAccessSales} from '../../lib/gw.js';
import {json} from '../../lib/http.js';
import {eligible,change} from '../../lib/ai-staff.js';
import {japanDay,readKpi} from '../../lib/ai-staff-kpi.js';
import {daily,pushReport,summary} from '../../lib/ai-staff-chat.js';

export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='GET'||process.env.VERCEL_ENV!=='production'||!process.env.CRON_SECRET||
    req.headers.authorization!=='Bearer '+process.env.CRON_SECRET)return json(res,403,{error:'denied'});
  const today=japanDay(),ids=(process.env.AI_STAFF_EMPLOYEE_IDS||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(!ids.length)return json(res,200,{enabled:false});
  const db=admin(),table=()=>db.from('gw_ai_pilot');
  const {data,error}=await table().select('tenant_id');
  if(error)return json(res,503,{error:'db'});
  let failed=0;
  for(const {tenant_id} of data){
    const roster=await db.from('gw_employees').select('user_id,id').eq('tenant_id',tenant_id).eq('status','active').in('id',ids);
    if(roster.error){failed++;continue;}
    const users=(await Promise.all(roster.data.filter(p=>p.user_id).map(async p=>{
      const c=await gwContext(p.user_id);
      if(eligible(c,ids)&&c.tenantId===tenant_id&&c.employee.id===p.id)
        return {id:p.id,owner:c.roles.includes('owner'),sales:canAccessSales(c)};
    }))).filter(Boolean);
    let result;
    const read=()=>result??=readKpi();
    for(let i=0;i<4;i++){
      const current=await table().select('revision,payload').eq('tenant_id',tenant_id).single();
      if(current.error){failed++;break;}
      const {revision,payload}=current.data, job=payload.schedule;
      let next=payload,dirty=await daily(next,users,today,read);
      if(job&&!(payload.lastRun?.date===today&&payload.lastRun.ok)&&
          payload.agents.some(a=>a.active&&a.id===job.agent)){
        try{
          const owner=users.find(u=>u.owner&&u.id===job.by);
          if(!owner||!users.some(u=>u.id===job.reviewer))throw Error();
          const input=await read();
          next=change(payload,{...input,action:'request',reviewer:job.reviewer,agent:job.agent},owner,users).s;
          next.lastRun={date:today,ok:true};
          pushReport(next,job,summary(next.tasks[0].versions[0].report)+'\n承認待ちに登録しました。',today);
        }catch{
          if(next.lastRun?.date!==today)pushReport(next,job,'作成できませんでした。接続と承認者を確認してください。',today);
          next.lastRun={date:today,ok:false};
        }
        dirty=true;
      }
      if(!dirty)break;
      const saved=await table().update({payload:next,revision:revision+1,updated_at:new Date().toISOString()})
        .eq('tenant_id',tenant_id).eq('revision',revision).select('revision').maybeSingle();
      if(saved.data){if(next.lastRun?.date===today&&!next.lastRun.ok)failed++;break;}
      if(i===3)failed++;
    }
  }
  return json(res,failed?503:200,{failed});
}

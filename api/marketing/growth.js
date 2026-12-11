import {json,methodNotAllowed} from '../../lib/http.js';
import {requireUser} from '../../lib/auth.js';
import {gwContext,canAccessMarketing} from '../../lib/gw.js';
import {userClient} from '../../lib/supabase.js';
import {fetchPostSessions} from '../../lib/ga4.js';
import {shift} from '../../js/marketing-channels-model.mjs';
import {brands,today,isDay,fromReport,combineTraffic} from '../../js/marketing-growth-model.mjs';

// No raw registrations, cross-tenant project IDs or arbitrary Analytics queries.
async function gaForBrand(db,tenant,b,from,to){
  const domain=new URL(b.host).hostname;
  try{
    const {data,error}=await db.from('gw_web_projects').select('ga4_property_id')
      .eq('tenant_id',tenant).eq('domain',domain).eq('enabled',true)
      .not('ga4_property_id','is',null).maybeSingle();
    if(error||!data)return {state:'unconfigured'};
    return await fetchPostSessions(data.ga4_property_id,domain,b.media,from,to);
  }catch{return {state:'unavailable'};}
}

export default async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  if(req.method!=='GET')return methodNotAllowed(res,['GET']);
  const user=await requireUser(req,res);
  if(!user)return;
  const ctx=await gwContext(user.id);
  if(!ctx.tenantId||!canAccessMarketing(ctx))return json(res,403,{error:'forbidden'});
  const db=userClient(req);
  const traffic=new URL(req.url,'https://localhost').searchParams.get('traffic')==='1';
  const current=today(),from=shift(current,-7),to=shift(current,-1);
  // The acquisition report rolls out separately. Keep the shared manual log usable without it.
  let report;
  try{
    const {data,error}=await db.from('gw_marketing_acquisition').select('report')
      .eq('tenant_id',ctx.tenantId).maybeSingle();
    if(!error&&Array.isArray(data?.report?.days))report=data.report;
  }catch{}
  if(!traffic){
    const days={};
    for(const row of report?.days??[]){
      const values=fromReport(row);
      if(values&&isDay(row.day)&&row.day<=to)days[row.day]=values;
    }
    return json(res,200,{days});
  }
  // Ranking code 7 is the last seven completed JST days. Never join a stale window.
  const ready=report?.days.at(-1)?.day===to&&Array.isArray(report?.ranking);
  const ga=await Promise.all(brands.map(b=>gaForBrand(db,ctx.tenantId,b,from,to)));
  const states=Object.fromEntries(ga.map((r,i)=>[brands[i].key,r.state]));
  const sessions=ga.flatMap((r,i)=>(r.rows??[]).map(item=>({...item,site:brands[i].key})));
  return json(res,200,{from,to,ready,states,rows:combineTraffic(ready?report.ranking:[],sessions)});
}

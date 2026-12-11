import { json, readJson } from '../../lib/http.js';
import { requireUser } from '../../lib/auth.js';
import { gwContext, canAccessMarketing } from '../../lib/gw.js';
import { admin } from '../../lib/supabase.js';
import { channels, validWeek, validMetrics, shift } from '../../js/marketing-channels-model.mjs';

const TABLE = 'gw_marketing_channel_weeks';
const fields = 'week_start,channel,metrics,version,updated_at';
export default async function handler(req,res) {
  res.setHeader('Cache-Control','private, no-store');
  const user = await requireUser(req,res);
  if (!user) return;
  const ctx = await gwContext(user.id);
  if (!ctx.tenantId || !canAccessMarketing(ctx)) return json(res,403,{error:'forbidden'});
  const tenant = ctx.tenantId;
  const fail = () => json(res,503,{error:'channels_unavailable'});
  const conflict = () => json(res,409,{error:'version_conflict'});
  const invalid = () => json(res,400,{error:'invalid_input'});
  try {
    if (req.method==='GET') {
      const week = new URL(req.url,'https://localhost').searchParams.get('week');
      if (!validWeek(week)) return invalid();
      const {data,error} = await admin().from(TABLE).select(fields)
        .eq('tenant_id',tenant).in('week_start',[week,shift(week,-7)]);
      return error ? fail() : json(res,200,{rows:data});
    }
    if (req.method!=='POST') return json(res,405,{error:'method_not_allowed'});
    const {week,channel,metrics,version} = await readJson(req) || {};
    if (!validWeek(week) || !channels.some(c=>c[0]===channel) ||
        !Number.isSafeInteger(version) || version<0 || !validMetrics(metrics)) return invalid();
    const patch = {metrics,version:version+1,updated_by:user.id,updated_at:new Date().toISOString()};
    const table = admin().from(TABLE);
    const query = version===0
      ? table.insert({...patch,week_start:week,tenant_id:tenant,channel})
      : table.update(patch).eq('tenant_id',tenant).eq('week_start',week)
        .eq('channel',channel).eq('version',version);
    const {data,error} = await query.select(fields).maybeSingle();
    if (error) return error.code==='23505' ? conflict() : fail();
    return data ? json(res,200,{row:data}) : conflict();
  } catch {return fail();}
}

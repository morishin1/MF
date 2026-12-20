// Slash commands only open the confirmation UI. They never run a task.
import {createHmac,timingSafeEqual} from 'node:crypto';
import {json} from '../lib/http.js';
export const config={api:{bodyParser:false}};
export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store');
  const secret=process.env.AI_STAFF_SLACK_SIGNING_SECRET;
  const timestamp=req.headers['x-slack-request-timestamp'];
  if(!secret||req.method!=='POST'||!/^\d{10}$/.test(timestamp)||Math.abs(Date.now()/1000-Number(timestamp))>300)
    return json(res,403,{error:'denied'});
  let raw='';
  for await(const chunk of req){
    raw+=chunk.toString();
    if(raw.length>16000)return json(res,413,{error:'size'});
  }
  const mac='v0='+createHmac('sha256',secret).update('v0:'+timestamp+':'+raw).digest('hex');
  const sig=Buffer.from(req.headers['x-slack-signature']||'');
  if(sig.length!==mac.length||!timingSafeEqual(sig,Buffer.from(mac)))return json(res,403,{error:'denied'});
  const params=new URLSearchParams(raw);
  const bound=(process.env.AI_STAFF_SLACK_LINKS||'').split(',').find(x=>x.split(':')[0]===params.get('user_id'))?.split(':')[1];
  if(!bound||!(process.env.AI_STAFF_EMPLOYEE_IDS||'').split(',').includes(bound)||
    params.get('team_id')!==process.env.SLACK_TASK_TEAM_ID||
    !(process.env.AI_STAFF_SLACK_CHANNELS||'').split(',').filter(Boolean).includes(params.get('channel_id')))
    return json(res,403,{error:'denied'});
  const route=params.get('text')?.trim()==='候補'?'matching':'report';
  return json(res,200,{response_type:'ephemeral',text:'<https://mf.8grp.co.jp/ai-staff.html#'+route+'|グループウェアで依頼内容を確認する>'});
}

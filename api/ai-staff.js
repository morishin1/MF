import {chats,begin,execute,complete} from '../lib/ai-staff-chat.js';
import {consult} from '../lib/ai-staff-consult.js';
import {readKpi} from '../lib/ai-staff-kpi.js';
import {json,readJson} from '../lib/http.js';
import {requireUser} from '../lib/auth.js';
import {gwContext,canAccessSales} from '../lib/gw.js';
import {admin} from '../lib/supabase.js';
import {generateText} from 'ai';
import {createAnthropic} from '@ai-sdk/anthropic';
import {MODEL,configured} from '../lib/career-coach-ai.js';
import {initial,eligible,check,view,change,finish,units} from '../lib/ai-staff.js';

async function summarize(report){
  // No employee identity, free text, source or feedback crosses this boundary.
  const result=await generateText({
    model:createAnthropic({apiKey:process.env.ANTHROPIC_API_KEY})(MODEL),
    system:'社長秘書として今日確認すべきことを日本語で3項目以内で提案。数値は再掲せず、原因を断定しない。missingは未入力。外部操作は行わない。',
    prompt:JSON.stringify(report),maxRetries:0,maxOutputTokens:650,
    abortSignal:AbortSignal.timeout(16000)
  });
  check(result.text?.trim() && result.finishReason==='stop');
  return {note:result.text.slice(0,1200),model:MODEL,tokens:result.usage?.totalTokens??null};
}

export default async function handler(req,res){
  res.setHeader('Cache-Control','private, no-store');
  try{
    const user=await requireUser(req,res);
    if(!user)return;
    check(['GET','POST'].includes(req.method),'操作を確認してください。',405);
    const ctx=await gwContext(user.id);
    const ids=(process.env.AI_STAFF_EMPLOYEE_IDS||'').split(',').map(s=>s.trim()).filter(Boolean);
    check(eligible(ctx,ids),'試験運用の参加者のみ利用できます。',403);
    const actor={sales:canAccessSales(ctx),id:ctx.employee.id,owner:ctx.roles.includes('owner')};
    const tenant=ctx.tenantId, db=admin();
    const roster=await db.from('gw_employees').select('id,display_name,user_id')
      .eq('tenant_id',tenant).eq('status','active').in('id',ids);
    if(roster.error)throw roster.error;
    const people=(await Promise.all(roster.data.filter(e=>e.user_id).map(async e=>{
      const c=await gwContext(e.user_id);
      return eligible(c,ids)&&c.tenantId===tenant&&c.employee.id===e.id?
        {id:e.id,name:e.display_name,sales:canAccessSales(c)}:null;
    }))).filter(Boolean);
    check(people.some(p=>p.id===actor.id),'在籍情報を確認できません。',403);
    const table=()=>db.from('gw_ai_pilot');
    async function load(){
      const {data,error}=await table().select('revision,payload').eq('tenant_id',tenant).maybeSingle();
      if(error)throw error;
      return data||{revision:0,payload:initial()};
    }
    async function save(s,revision){
      const row={tenant_id:tenant,payload:s,revision:revision+1,updated_at:new Date().toISOString()};
      const op=revision?table().update(row).eq('tenant_id',tenant).eq('revision',revision):table().insert(row);
      const {data,error}=await op.select('revision').maybeSingle();
      if(error && error.code!=='23505')throw error;
      return !!data;
    }
    const n=Number(process.env.AI_STAFF_MONTHLY_CALLS);
    const limit=configured()&&Number.isSafeInteger(n)&&n>0?Math.min(1000,n):0;
    const {revision,payload}=await load();
    if(req.method==='GET')return json(res,200,{revision,actor,people,units,limit,dialogs:chats(payload,actor),
      used:payload.usage[new Date(Date.now()+32400000).toISOString().slice(0,7)]||0,...view(payload,actor)});
    const b=await readJson(req);
    check(b?.revision===revision,'更新があります。再読み込みしてください。',409);
    if(b.action==='chat'||b.action==='chatRule'){
      const job=begin(payload,b,actor,limit);
      check(await save(payload,revision),'状態が変わりました。更新してください。',409);
      if(!job)return json(res,200,{ok:true});
      await execute(payload,job,actor,readKpi,consult);
      const currentCtx=await gwContext(user.id);
      check(eligible(currentCtx,ids)&&currentCtx.employee.id===actor.id&&currentCtx.tenantId===tenant,
        '権限が変更されました。',403);
      const currentActor={id:actor.id,owner:currentCtx.roles.includes('owner'),sales:canAccessSales(currentCtx)};
      for(let i=0;i<5;i++){
        const current=await load();
        check(complete(current.payload,job,currentActor),'依頼は停止または更新されました。',409);
        if(await save(current.payload,current.revision))return json(res,200,{ok:true});
      }
      check(false,'保存が競合しました。再読み込みしてください。',409);
    }
    if(b.action==='import'){
      check(actor.owner,'経営者のみ取得できます。',403);
      return json(res,200,await readKpi());
    }
    const {s,job}=change(payload,b,actor,people,undefined,limit);
    check(await save(s,revision),'更新があります。再読み込みしてください。',409);
    if(['request','resubmit','match','accepted','returned','rejected','decision'].includes(b.action)){
      const t=['request','match'].includes(b.action)?s.tasks[0]:s.tasks.find(x=>x.id===b.task);
      const recipient=t.by===actor.id?t.reviewer:t.by;
      const slack=(process.env.AI_STAFF_SLACK_LINKS||'').split(',').find(x=>x.split(':')[1]===recipient)?.split(':')[0];
      if(slack&&/^U[A-Z0-9]+$/.test(slack)&&process.env.AI_STAFF_SLACK_BOT_TOKEN&&people.some(p=>p.id===recipient)){
        try{
          const response=await fetch('https://slack.com/api/chat.postMessage',{method:'POST',
            headers:{Authorization:'Bearer '+process.env.AI_STAFF_SLACK_BOT_TOKEN,'Content-Type':'application/json'},
            body:JSON.stringify({channel:slack,text:'AI社員の依頼 '+t.id.slice(0,8)+' を更新しました。 https://mf.8grp.co.jp/ai-staff.html',unfurl_links:false}),
            signal:AbortSignal.timeout(3000)});
          if(!(await response.json()).ok)console.warn('ai_staff_notification_failed');
        }catch{console.warn('ai_staff_notification_failed');}
      }
    }
    if(job){
      let result=null;
      try{result=await summarize(job.report);}catch{ /* record failure without provider data */ }
      for(let i=0;i<4;i++){
        const current=await load();
        if(!finish(current.payload,job,result)||await save(current.payload,current.revision))
          return json(res,200,{ok:true});
      }
      check(false,'保存が競合しました。状態を確認してください。',409);
    }
    return json(res,200,{ok:true});
  }catch(e){
    return json(res,e.pilotStatus||503,{error:'ai_staff',hint:e.pilotStatus?e.message:'接続設定とデータベースの準備状況を確認してください。'});
  }
}

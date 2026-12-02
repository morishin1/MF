import crypto from 'node:crypto';
import {json,readJson,methodNotAllowed} from '../lib/http.js';
import {requireUser} from '../lib/auth.js';
import {gwContext,canOfficeHr,canAccessOffice,canOfficeFinance} from '../lib/gw.js';
import {admin} from '../lib/supabase.js';
import {isDay,addDays,jstDay,monday,quarter,validShift,reconcile,MONTH,UUID} from '../lib/weekly-work-pay.js';
const BUCKET='gw-contractor-intake',MAX=10485760;
const TYPES=['アルバイト','業務委託'];
const fail=(status,hint)=>{throw Object.assign(new Error(hint),{status});};
async function must(p){const {data,error}=await p;if(error)throw error;return data;}
const now=()=>new Date().toISOString();
const str=(v,n)=>typeof v==='string'?v.trim().slice(0,n):'';
const positive=n=>Number.isSafeInteger(n)&&n>0&&n<=999999999;
const eligible=e=>e&&TYPES.includes(e.employment_type)&&['active','leaving'].includes(e.status);
export default async function handler(req,res){
 if(!['GET','POST'].includes(req.method))return methodNotAllowed(res,['GET','POST']);
 const user=await requireUser(req,res);if(!user)return;
 res.setHeader('Cache-Control','no-store');
 try{
 const ctx=await gwContext(user.id),tenant=ctx.tenantId,me=ctx.employee;
 if(!tenant||!me)return json(res,403,{error:'forbidden',hint:'名簿に登録された本人のみ利用できます'});
 const shiftOffice=canOfficeHr(ctx),invoiceOffice=canAccessOffice(ctx)||canOfficeFinance(ctx);
 const sb=admin(), q=new URL(req.url,'http://localhost').searchParams;
 const body=req.method==='POST'?await readJson(req):{};
 const office=req.method==='GET'?q.get('office')==='1':body.office===true;
 const mode=req.method==='GET'?q.get('mode'):body.mode;
 if(!['shifts','invoices'].includes(mode))fail(400,'不明な画面です');
 if(office&&!(mode==='shifts'?shiftOffice:invoiceOffice))fail(403,'Officeの担当権限が必要です');
 if(!office&&(!eligible(me)||mode==='invoices'&&me.employment_type!=='業務委託'))fail(403,'対象の雇用形態ではありません');
 if(req.method==='GET'&&q.get('eligible')==='1')return json(res,200,{eligible:true});
 const roster=office?await must(sb.from('gw_employees').select('id,display_name,employment_type,status').eq('tenant_id',tenant).in('employment_type',mode==='invoices'?['業務委託']:TYPES).in('status',['active','leaving']).order('display_name').limit(1000)):[{id:me.id,display_name:me.display_name,employment_type:me.employment_type,status:me.status}];
 const ids=roster.map(r=>r.id);
 const target=office?body.employeeId:me.id;
 const own=q=>q.eq('tenant_id',tenant).eq('employee_id',target);
 const table=(name)=>sb.from(name);
 const byId=(name,id)=>own(table(name).select('*')).eq('id',id).maybeSingle();
 if(req.method==='GET'){
  if(q.get('file')){
   if(mode!=='invoices'||!UUID.test(q.get('file')))fail(400,'ファイル指定が不正です');
   const row=await must(table('gw_contractor_invoice_intake').select('employee_id,file_path').eq('tenant_id',tenant).eq('id',q.get('file')).maybeSingle());
   if(!row||!ids.includes(row.employee_id))fail(404,'請求書が見つかりません');
   const signed=await must(sb.storage.from(BUCKET).createSignedUrl(row.file_path,60));
   return json(res,200,{url:signed.signedUrl});
  }
  if(!ids.length)return json(res,200,{roster,days:[],requests:[],invoices:[]});
  if(mode==='invoices'){
   const month=q.get('month');if(!MONTH.test(month||''))fail(400,'対象月が不正です');
   const invoices=await must(table('gw_contractor_invoice_intake').select('id,employee_id,target_month,total_amount,file_name,status,submitted_at,decided_at,decision_note').eq('tenant_id',tenant).in('employee_id',ids).eq('target_month',month).order('submitted_at',{ascending:false}));
   return json(res,200,{roster,invoices});
  }
  const week=q.get('week');if(!monday(week))fail(400,'月曜日を指定してください');
  const last=addDays(week,6);
  const scoped=name=>table(name).select('*').eq('tenant_id',tenant).in('employee_id',ids).gte('work_date',week).lte('work_date',last);
  const [shifts,entries,requests]=await Promise.all([must(scoped('gw_weekly_shift_days')),must(scoped('gw_time_entries')),must(scoped('gw_extra_work_requests'))]);
  const days=roster.flatMap(r=>Array.from({length:7},(_,i)=>{const date=addDays(week,i),match=x=>x.employee_id===r.id&&x.work_date===date;
   const shift=shifts.find(match)||null;
   return {employee_id:r.id,date,shift,...reconcile(date,shift,entries.filter(match),requests.filter(match))};}));
  return json(res,200,{roster,days,requests});
 }
 if(!UUID.test(target||'')||!ids.includes(target))fail(403,'対象者の操作権限がありません');
 if(mode==='shifts'){
  if(body.action==='save_week'){
   if(!monday(body.week)||!Array.isArray(body.days)||body.days.length!==7)fail(400,'1週間分の予定を入力してください');
   const rows=body.days.map((s,i)=>{const row={tenant_id:tenant,employee_id:target,work_date:addDays(body.week,i),start_min:s.start_min,end_min:s.end_min,break_min:s.break_min,status:office?'confirmed':'submitted',submitted_by:user.id,decided_by:office?user.id:null,updated_at:now()};
    if(!validShift(row))fail(400,'勤務時間と休憩は15分単位で入力してください（翌日跨ぎはOfficeへ相談）');return row;});
   const prev=await must(own(table('gw_weekly_shift_days').select('work_date,status')).gte('work_date',body.week).lte('work_date',addDays(body.week,6)));
   if(!office&&prev.some(x=>x.status==='confirmed'))fail(409,'確認済みの週はOfficeに変更を依頼してください');
   // Member cannot overwrite any existing rows. Changes after initial submission go via Office.
   if(!office&&prev.length)fail(409,'提出済みの週はOfficeへ変更を依頼してください');
   if(office)await must(table('gw_weekly_shift_days').upsert(rows,{onConflict:'tenant_id,employee_id,work_date'}));
   else await must(table('gw_weekly_shift_days').insert(rows));
   return json(res,200,{ok:true});
  }
  if(body.action==='request_extra'&&!office){
   if(!isDay(body.date)||!quarter(body.start)||!quarter(body.end)||body.start>=body.end||!str(body.reason,1000))fail(400,'日時と理由を入力してください');
   await must(table('gw_extra_work_requests').insert({tenant_id:tenant,employee_id:target,work_date:body.date,start_min:body.start,end_min:body.end,reason:str(body.reason,1000),submitted_by:user.id}));
   return json(res,200,{ok:true});
  }
  if(body.action==='decide_extra'&&office){
   if(!UUID.test(body.id||'')||!['approved','returned'].includes(body.status)||body.status==='returned'&&!str(body.note,1000))fail(400,'差戻し理由を入力してください');
   const row=await must(own(table('gw_extra_work_requests').update({status:body.status,decision_note:str(body.note,1000)||null,decided_by:user.id,decided_at:now()})).eq('id',body.id).eq('status','pending').select('id').maybeSingle());
   if(!row)fail(409,'申請は処理済みです');return json(res,200,{ok:true});
  }
 }else{
  if(body.action==='upload'&&!office){
   if(!Number.isInteger(body.size)||body.size<5||body.size>MAX)fail(400,'10MB以下のPDFを選択してください');
   const id=crypto.randomUUID(),path=tenant+'/'+me.id+'/'+id+'.pdf';
   const signed=await must(sb.storage.from(BUCKET).createSignedUploadUrl(path));
   return json(res,200,{id,uploadUrl:signed.signedUrl});
  }
  if(body.action==='submit'&&!office){
   if(!UUID.test(body.id||'')||!MONTH.test(body.month||'')||!positive(body.total))fail(400,'対象月と税込請求金額を入力してください');
   const path=tenant+'/'+me.id+'/'+body.id+'.pdf';
   const file=await must(sb.storage.from(BUCKET).download(path));const bytes=Buffer.from(await file.arrayBuffer());
   if(bytes.length>MAX||bytes.length<5||bytes.subarray(0,5).toString()!=='%PDF-')fail(400,'10MB以下の正しいPDFを選択してください');
   const name=str(body.name,160).replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_')||'invoice.pdf';
   await must(table('gw_contractor_invoice_intake').insert({id:body.id,tenant_id:tenant,employee_id:target,target_month:body.month,total_amount:body.total,file_path:path,file_name:name,file_size:bytes.length,file_sha256:crypto.createHash('sha256').update(bytes).digest('hex'),submitted_by:user.id}));
   return json(res,200,{ok:true});
  }
  if(body.action==='decide_invoice'&&office){
   if(!UUID.test(body.id||'')||!['accepted','returned'].includes(body.status)||body.status==='returned'&&!str(body.note,1000))fail(400,'差戻し理由を入力してください');
   const row=await must(own(table('gw_contractor_invoice_intake').update({status:body.status,decision_note:str(body.note,1000)||null,decided_by:user.id,decided_at:now()})).eq('id',body.id).eq('status','submitted').select('id').maybeSingle());
   if(!row)fail(409,'請求書は処理済みです');return json(res,200,{ok:true});
  }
 }
 fail(400,'操作が不正です');
 }catch(e){if(e.code==='23505')return json(res,409,{error:'duplicate',hint:'同じ対象月または申請が登録済みです'});if(e.code==='42P01'||e.code==='PGRST205')return json(res,503,{error:'not_ready',hint:'Officeの新機能はDB設定後に利用できます'});if(Number.isInteger(e.status)&&e.status>=400&&e.status<=599)return json(res,e.status,{error:'work_pay',hint:e.message});console.error('work-pay',e.code||e.name);return json(res,500,{error:'work_pay_failed',hint:'保存または読み込みに失敗しました。Officeに連絡してください。'});}
}

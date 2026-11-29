-- Run with psql -v ON_ERROR_STOP=1 against a disposable, empty database.
begin;
create schema auth;
create table auth.users(id uuid primary key);
create role anon;
create role authenticated;
create role service_role bypassrls;
create table public.tenants(id uuid primary key);
create table public.gw_employees(id uuid primary key, tenant_id uuid, display_name text, status text default 'active',
  user_id uuid, employee_kind text default 'proper', employment_type text default '正社員', joined_on date, left_on date);
create table public.gw_contracts(id uuid primary key, tenant_id uuid, employee_id uuid, status text, contract_type text,
  period_from date, period_to date, fixed_term boolean, confirmed_at timestamptz, created_at timestamptz default now());
create table public.gw_contract_milestones(tenant_id uuid, employee_id uuid, contract_id uuid, kind text, decision text, dismissed_at timestamptz);
create table public.gw_procedures(tenant_id uuid, employee_id uuid, kind text, status text, target_on date);
create table public.gw_sign_requests(id uuid primary key, tenant_id uuid, employee_id uuid, doc_kind text, status text,
  contract_id uuid, order_id uuid, due_on date, sent_at timestamptz, resent_at timestamptz, signed_at timestamptz, created_at timestamptz default now());
create table public.gw_doc_orders(id uuid primary key, tenant_id uuid, employee_id uuid, doc_kind text, status text,
  contract_id uuid, sign_request_id uuid, due_on date, requested_at timestamptz, uploaded_at timestamptz, created_at timestamptz default now());

\ir ../../supabase/migrations/20261129205653_office_contract_reviews.sql

do $$
declare
  t uuid := gen_random_uuid(); t2 uuid := gen_random_uuid(); e uuid := gen_random_uuid();
  k uuid := gen_random_uuid(); s uuid := gen_random_uuid(); d date := (now() at time zone 'Asia/Tokyo')::date;
begin
  insert into tenants values (t), (t2);
  insert into gw_employees(id,tenant_id,display_name) values(e,t,'テスト社員');
  assert (select count(*)=1 and count(bucket)=0 from gw_office_contract_review_roster), 'unrecorded alone is not delayed';
  insert into gw_office_contract_reviews(employee_id,tenant_id,queue,next_action) values(e,t,'verify','原本で確認');
  assert (select bucket='verify' from gw_office_contract_review_roster), 'reference is separate';
  update gw_office_contract_reviews set queue='priority';
  insert into gw_contracts(id,tenant_id,employee_id,status,period_from,period_to)
    values (k,t,e,'active',d-180,d), (gen_random_uuid(),t,e,'superseded',d-365,d-180);
  insert into gw_sign_requests(id,tenant_id,employee_id,doc_kind,status,contract_id,due_on,sent_at)
    values (s,t,e,'employment','sent',k,d-1,now()-interval '10 days');
  assert (select count(*)=1 and min(bucket)='action' and min(step)='signature' from gw_office_contract_review_roster), 'same person has one alert';
  update gw_office_contract_reviews set completed_at=now();
  update gw_sign_requests set status='signed',signed_at=now();
  assert (select bucket='action' and step is null from gw_office_contract_review_roster), 'signature for old period cannot clear renewal';
  update gw_contracts set period_to=d+30 where id=k;
  assert (select bucket='upcoming' from gw_office_contract_review_roster), '30 days is upcoming';
  update gw_contracts set period_to=d+31 where id=k;
  assert (select bucket='done' from gw_office_contract_review_roster), 'resolved manual review';
  update gw_contracts set period_to=d-2 where id=k;
  insert into gw_contract_milestones values(t,e,k,'renewal_decision','end',null);
  assert (select bucket='done' from gw_office_contract_review_roster), 'recorded nonrenewal';
  delete from gw_contract_milestones;
  update gw_contracts set status='superseded';
  update gw_sign_requests set status='sent', signed_at=null;
  insert into gw_contracts(id,tenant_id,employee_id,status,fixed_term,period_from) values(gen_random_uuid(),t,e,'active',false,d);
  assert (select bucket='done' from gw_office_contract_review_roster), 'latest indefinite term excludes superseded period and signature';
  delete from gw_contracts;
  delete from gw_sign_requests;
  insert into gw_doc_orders(id,tenant_id,employee_id,doc_kind,status,requested_at,created_at)
    values(gen_random_uuid(),t,e,'employment','requested',now()-interval '7 days',now()-interval '7 days');
  assert (select bucket='action' and step='prepare' from gw_office_contract_review_roster), 'day seven';
  update gw_doc_orders set status='uploaded', uploaded_at=now()-interval '6 days';
  assert (select bucket='done' from gw_office_contract_review_roster), 'new step restarts clock';
  update gw_doc_orders set uploaded_at=now()-interval '7 days';
  assert (select step='send' from gw_office_contract_review_roster), 'received file still needs sending';
  update gw_doc_orders set status='cancelled';
  insert into gw_sign_requests(id,tenant_id,employee_id,doc_kind,status,due_on,sent_at)
    values (s,t,e,'pledge','sent',d-3,now()-interval '14 days');
  assert (select bucket='done' from gw_office_contract_review_roster), 'only employment documents';
  update gw_sign_requests set doc_kind='employment',due_on=d+1;
  assert (select bucket='done' from gw_office_contract_review_roster), 'explicit future deadline wins';
  update gw_sign_requests set due_on=d;
  insert into gw_procedures values(t,e,'onboarding','in_progress',d);
  assert (select bucket='done' from gw_office_contract_review_roster), 'legacy onboarding signature is separate';
  delete from gw_procedures;
  update gw_sign_requests set tenant_id=t2;
  assert (select bucket='done' from gw_office_contract_review_roster), 'no cross-tenant source';
  update gw_employees set status='leaving';
  assert not exists(select from gw_office_contract_review_roster), 'leaving excluded';
  update gw_employees set status='active', employee_kind='bp';
  assert not exists(select from gw_office_contract_review_roster), 'external partner excluded';
  update gw_employees set employee_kind='proper',employment_type='業務委託';
  assert not exists(select from gw_office_contract_review_roster), 'contractors excluded';
  update gw_employees set employment_type='契約社員';
  insert into gw_procedures values(t,e,'offboarding','in_progress',d);
  assert not exists(select from gw_office_contract_review_roster), 'pending resignation excluded';
  assert not has_table_privilege('authenticated','gw_office_contract_review_roster','select')
    and not has_table_privilege('anon','gw_office_contract_reviews','select'), 'no direct client access';
end $$;
\ir ../../supabase/migrations/20261129213122_office_legalsign_handoffs.sql
do $$
declare
  t uuid:=gen_random_uuid(); other_t uuid:=gen_random_uuid(); emp uuid:=gen_random_uuid(); actor uuid:=gen_random_uuid();
  item uuid:=gen_random_uuid(); second_id uuid:=gen_random_uuid(); third_id uuid:=gen_random_uuid();
  cmd text;
begin
  insert into tenants values(t),(other_t);
  insert into auth.users values(actor);
  insert into gw_employees(id,tenant_id,display_name) values(emp,t,'確認用');
  insert into gw_office_contract_reviews(employee_id,tenant_id,queue,next_action) values(emp,t,'priority','書面を確認');
  assert gw_office_legalsign_act(other_t,emp,actor,'share',item,null,1,'書面','https://sign.example.test/doc',null,null,null)='not_found','cross tenant';
  assert gw_office_legalsign_act(t,emp,actor,'share',item,null,1,'書面','https://sign.example.test/doc',null,null,null)='no_account','no GW account';
  update gw_employees set user_id=actor where id=emp;
  for i in 1..2 loop
    cmd:=gw_office_legalsign_act(t,emp,actor,'share',item,null,1,'書面','https://sign.example.test/doc',null,null,null);
    assert cmd='ok','idempotent send';
  end loop;
  assert (select count(*)=1 from gw_office_legalsign_handoffs where employee_id=emp and status='sent'),'once';
  assert gw_office_legalsign_act(t,emp,actor,'share',second_id,item,1,'別書面','https://sign.example.test/b',null,null,null)='conflict','no duplicate';
  assert gw_office_legalsign_act(t,emp,actor,'confirm',item,item,1,null,null,null,'締結済みPDF','doc-1',true)='ok';
  assert gw_office_legalsign_act(t,emp,actor,'confirm',item,item,1,null,null,null,'締結済みPDF','doc-1',true)='ok';
  assert (select revision=2 and completed_at is not null from gw_office_contract_reviews where employee_id=emp),'complete follow-up once';
  assert (select status='signed' and document_ref='doc-1' and closed_by=actor from gw_office_legalsign_handoffs where id=item);
  update gw_office_contract_reviews set completed_at=null,revision=3 where employee_id=emp;
  assert gw_office_legalsign_act(t,emp,actor,'share',second_id,item,3,'次の書面','https://sign.example.test/new',null,null,null)='ok';
  assert gw_office_legalsign_act(t,emp,actor,'withdraw',second_id,second_id,3,null,null,null,null,null)='ok';
  assert not exists(select 1 from gw_office_legalsign_handoffs where employee_id=emp and status='sent');
  assert gw_office_legalsign_act(t,emp,actor,'file',third_id,second_id,3,'既存の原本',null,null,'署名済み原本を確認','doc-2')='ok';
  assert (select count(*)=3 from gw_office_legalsign_handoffs where employee_id=emp),'keep all versions';
  assert (select completed_at is null from gw_office_contract_reviews where employee_id=emp),'unrelated follow-up stays open';
  assert not has_table_privilege('authenticated','public.gw_office_legalsign_handoffs','select');
  assert not has_function_privilege('anon','public.gw_office_legalsign_act(uuid,uuid,uuid,text,uuid,uuid,integer,text,text,date,text,text,boolean)','execute');
end $$;
rollback;

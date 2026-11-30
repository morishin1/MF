-- Disposable database, psql -v ON_ERROR_STOP=1.
begin;
create role anon;
create role authenticated;
create role service_role bypassrls;
create schema storage;
create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
create table public.tenants(id uuid primary key);
create table public.gw_employees(id uuid primary key,tenant_id uuid);
create table public.gw_office_contract_review_roster(employee_id uuid,tenant_id uuid,display_name text,queue text,completed_at timestamptz,follow_up_on date,context text,next_action text);
create table public.gw_hr_applicants(id uuid primary key,tenant_id uuid,name text,offer_type text,employee_id uuid);
create table public.gw_hr_pdf_flows(id uuid primary key,tenant_id uuid,applicant_id uuid,terms_doc_id uuid,phase text);
create table public.gw_hr_pdf_docs(id uuid primary key,tenant_id uuid,flow_id uuid,kind text,response_mode text,response_action text,responded_at timestamptz,delivery_state text,superseded_at timestamptz,revoked_at timestamptz);
create table public.gw_hr_offers(id uuid primary key,tenant_id uuid,applicant_id uuid,offer_type text,accepted_at timestamptz,accept_text text,sent_at timestamptz,declined_at timestamptz,revoked_at timestamptz,join_date date,contract_end_date date,formal_contract_required boolean);
grant select on public.gw_hr_applicants,public.gw_hr_offers,public.gw_hr_pdf_docs,public.gw_hr_pdf_flows,public.gw_employees to service_role;
\ir ../../supabase/migrations/20261129215750_office_contract_register.sql
\ir ../../supabase/migrations/20261129225352_office_contract_case_controls.sql

-- An applicant with real consent before the migration, and one prepared Office row.
insert into public.tenants values ('00000000-0000-4000-8000-000000000001');
insert into public.gw_employees values ('00000000-0000-4000-8000-000000000002','00000000-0000-4000-8000-000000000001');
insert into public.gw_hr_applicants select gen_random_uuid(),tenant_id,'同意済み試験','part_time',id from public.gw_employees;
insert into public.gw_hr_offers(id,tenant_id,applicant_id,offer_type,accepted_at,accept_text,sent_at)
  select gen_random_uuid(),tenant_id,id,'part_time',now(),'上記の条件通知書の内容を確認し、この条件に同意します',now() from public.gw_hr_applicants;
insert into public.gw_office_contract_cases(tenant_id,employee_id,party_name,category,title,note,due_on)
  select tenant_id,employee_id,name,'parttime','手入力の入社書類','担当者の記録','2026-12-05' from public.gw_hr_applicants;
\ir ../../supabase/migrations/20261130000027_office_contract_hr_agreement.sql
\ir ../../supabase/migrations/20261130000135_office_contract_bulk_edit.sql

do $$
declare
  t uuid:='00000000-0000-4000-8000-000000000001'; a uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
  f uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); doc2 uuid:=gen_random_uuid(); other_t uuid:=gen_random_uuid();
  actor uuid:=gen_random_uuid(); legacy uuid:=gen_random_uuid(); ag uuid:=gen_random_uuid(); o uuid:=gen_random_uuid();
  cid uuid; selected_id uuid; v integer; selected_v integer; items jsonb; failed boolean:=false;
begin
  assert (select count(*)=1 and bool_and(hr_agreed_at is not null and note='担当者の記録' and due_on='2026-12-05') from public.gw_office_contract_cases), 'adopt existing verified record without rewriting it';
  insert into public.tenants values(other_t);
  insert into public.gw_hr_applicants values(a,t,'同名の候補者','executive_employee',null),(legacy,t,'同名の候補者','part_time',null),(ag,t,'委託先','contractor',null);
  insert into public.gw_hr_pdf_flows values(f,t,a,d,'terms_waiting');
  insert into public.gw_hr_pdf_docs values(d,t,f,'terms','receipt','receipt',now(),'sent',null,null);
  insert into public.gw_hr_pdf_docs values(gen_random_uuid(),t,f,'offer','offer_accept','offer_accept',now(),'sent',null,null);
  insert into public.gw_hr_pdf_docs values(gen_random_uuid(),t,f,'terms','contract_agree','contract_agree',now(),'sent',null,null);
  insert into public.gw_hr_offers(id,tenant_id,applicant_id,offer_type,accepted_at,sent_at)
    values(gen_random_uuid(),t,legacy,'part_time',now(),now());
  insert into public.gw_hr_offers(id,tenant_id,applicant_id,offer_type,accepted_at,accept_text,sent_at)
    values(gen_random_uuid(),t,legacy,'part_time',now(),'内定を承諾します',now());
  insert into public.gw_hr_offers(id,tenant_id,applicant_id,offer_type,accepted_at,accept_text,sent_at,revoked_at)
    values(gen_random_uuid(),t,legacy,'part_time',now(),'上記の条件通知書の内容を確認し、この条件に同意します',now(),now());
  assert (select count(*)=1 from public.gw_office_contract_cases), 'receipt, offer acceptance, previous doc, no evidence and revoked agreement excluded';
  update public.gw_hr_pdf_flows set terms_doc_id=doc2 where id=f;
  insert into public.gw_hr_pdf_docs values(doc2,t,f,'terms','contract_agree',null,null,'sent',null,null);
  update public.gw_hr_pdf_docs set responded_at=now(),response_action='contract_agree' where id=doc2;
  select id, revision into cid,v from public.gw_office_contract_cases where hr_applicant_id=a;
  assert cid is not null and v=1 and (select state='new' and files='[]' and needs_signature and due_on is null and signed_at is null from public.gw_office_contract_cases where id=cid),'consent triggers one unsigned work item';
  perform public.gw_office_sync_hr_contracts(t);
  assert (select revision=v from public.gw_office_contract_cases where id=cid),'replay is a no-op';
  insert into public.gw_employees values(e,t);
  update public.gw_hr_applicants set employee_id=e where id=a;
  assert (select employee_id=e and revision=v+1 from public.gw_office_contract_cases where id=cid),'later HR identity linked';
  insert into public.gw_hr_offers(id,tenant_id,applicant_id,offer_type,sent_at,revoked_at) values (o,t,ag,'contractor',now(),null);
  update public.gw_hr_offers set accepted_at=now(),accept_text='上記の条件通知書の内容を確認し、この条件に同意します' where id=o;
  assert (select category='contractor' and state='new' from public.gw_office_contract_cases where hr_applicant_id=ag),'legacy consent hands off in its correct category';
  update public.gw_office_contract_cases set archived_at=now(),archived_by=actor where hr_applicant_id=ag;
  perform public.gw_office_sync_hr_contracts(t);
  assert (select count(*)=1 and bool_and(archived_at is not null) from public.gw_office_contract_cases where hr_applicant_id=ag),'deleted record not recreated';
  insert into public.gw_hr_offers(id,tenant_id,applicant_id,offer_type,sent_at,accepted_at,accept_text) values (gen_random_uuid(),other_t,legacy,'part_time',now(),now(),'上記の条件通知書の内容を確認し、この条件に同意します');
  assert public.gw_office_sync_hr_contracts(other_t)=0 and (select count(*)=0 from public.gw_office_contract_cases where tenant_id=other_t),'cross-tenant source rejected';

  select id,revision into selected_id,selected_v from public.gw_office_contract_cases where note='担当者の記録';
  select revision into v from public.gw_office_contract_cases where id=cid;
  items:=jsonb_build_array(jsonb_build_object('id',cid,'revision',v,'patch',jsonb_build_object('due_on','2026-12-11','renewal','yes')),
                           jsonb_build_object('id',selected_id,'revision',selected_v,'patch',jsonb_build_object('due_on',null,'state','checking')));
  assert public.gw_office_apply_contract_batch(t,actor,items)=2;
  assert (select due_on='2026-12-11' and renewal='yes' from public.gw_office_contract_cases where id=cid);
  assert (select due_on is null and note='担当者の記録' from public.gw_office_contract_cases where id=selected_id);
  begin
    perform public.gw_office_apply_contract_batch(t,actor,jsonb_build_array(
      jsonb_build_object('id',least(cid,selected_id),'revision',(select revision from public.gw_office_contract_cases where id=least(cid,selected_id)),'patch',jsonb_build_object('renewal','no')),
      jsonb_build_object('id',greatest(cid,selected_id),'revision',-1,'patch','{}'::jsonb)));
  exception when serialization_failure then failed:=true; end;
  assert failed and not exists(select 1 from public.gw_office_contract_cases where renewal='no'),'conflict rolls every selected row back';
  assert not has_function_privilege('anon','public.gw_office_apply_contract_batch(uuid,uuid,jsonb)','execute');
  assert not has_function_privilege('authenticated','public.gw_office_sync_hr_contracts(uuid,uuid)','execute');
  assert not has_table_privilege('authenticated','public.gw_office_hr_contract_agreements','select');
end $$;
set local role service_role;
select public.gw_office_sync_hr_contracts('00000000-0000-4000-8000-000000000001');
rollback;

-- Each row represents one document/version shown on one employee's dashboard.
create table public.gw_office_legalsign_handoffs (
  id uuid primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  employee_id uuid not null references public.gw_employees(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 120),
  signing_url text check (signing_url ~ '^https://[^[:space:]]+' and length(signing_url) <= 2000),
  due_on date,
  status text not null check (status in ('sent','signed','withdrawn')),
  evidence text,
  document_ref text,
  review_revision integer not null check (review_revision >= 0),
  created_at timestamptz not null default clock_timestamp(),
  created_by uuid not null references auth.users(id),
  closed_at timestamptz,
  closed_by uuid references auth.users(id),
  check (status <> 'sent' or signing_url is not null),
  check (status <> 'signed' or coalesce(length(trim(evidence)), 0) between 1 and 1000)
);
create unique index gw_office_legalsign_pending on public.gw_office_legalsign_handoffs(tenant_id,employee_id) where status='sent';
create index gw_office_legalsign_history on public.gw_office_legalsign_handoffs(tenant_id,employee_id,created_at desc,id);
alter table public.gw_office_legalsign_handoffs enable row level security;
revoke all on public.gw_office_legalsign_handoffs from public, anon, authenticated;
grant select,insert,update on public.gw_office_legalsign_handoffs to service_role;

create function public.gw_office_legalsign_act(p_tenant uuid,p_employee uuid,p_actor uuid,p_action text,
  p_request uuid,p_previous uuid,p_revision integer,p_title text,p_url text,p_due date,p_evidence text,p_ref text,p_complete_review boolean default false)
returns text language plpgsql security invoker set search_path = '' as $$
declare
  account_id uuid;
  current_rev integer;
  last_row public.gw_office_legalsign_handoffs%rowtype;
begin
  select e.user_id into account_id from public.gw_employees e
    where e.id=p_employee and e.tenant_id=p_tenant for update;
  if not found then return 'not_found'; end if;
  -- Serialize handoffs for this employee, including retries and new renewal cycles.
  select * into last_row from public.gw_office_legalsign_handoffs
    where tenant_id=p_tenant and employee_id=p_employee order by created_at desc,id desc limit 1 for update;
  perform 1 from public.gw_office_contract_reviews where tenant_id=p_tenant and employee_id=p_employee for update;
  select r.revision into current_rev from public.gw_office_contract_review_roster r
    where r.tenant_id=p_tenant and r.employee_id=p_employee;
  if not found then return 'not_found'; end if;
  if p_action in ('share','file') and last_row.id=p_request and last_row.created_by=p_actor
    and last_row.title=p_title and ((p_action='share' and last_row.status='sent' and last_row.signing_url=p_url)
      or (p_action='file' and last_row.status='signed' and last_row.evidence=p_evidence)) then return 'ok'; end if;
  if p_action in ('confirm','withdraw') and last_row.id=p_request and last_row.closed_by=p_actor
    and last_row.status=(case when p_action='confirm' then 'signed' else 'withdrawn' end) then return 'ok'; end if;
  if last_row.id is distinct from p_previous or current_rev is distinct from p_revision then return 'conflict'; end if;
  if p_action in ('share','file') then
    if last_row.status='sent' then return 'conflict'; end if;
    if p_action='share' and account_id is null then return 'no_account'; end if;
    insert into public.gw_office_legalsign_handoffs
      (id,tenant_id,employee_id,title,signing_url,due_on,status,review_revision,created_by,closed_at,closed_by,evidence,document_ref)
      values(p_request,p_tenant,p_employee,p_title,case when p_action='share' then p_url end,p_due,
        case when p_action='share' then 'sent' else 'signed' end,current_rev,p_actor,
        case when p_action='file' then now() end,case when p_action='file' then p_actor end,p_evidence,p_ref);
  elsif p_action in ('confirm','withdraw') then
    if last_row.id is distinct from p_request or last_row.status is distinct from 'sent' then return 'conflict'; end if;
    update public.gw_office_legalsign_handoffs set status=case when p_action='confirm' then 'signed' else 'withdrawn' end,
      evidence=p_evidence,document_ref=p_ref,closed_at=now(),closed_by=p_actor
      where id=p_request and tenant_id=p_tenant and employee_id=p_employee;
  else return 'invalid'; end if;
  -- A later/different follow-up must survive confirmation of an older request.
  if p_complete_review and (p_action='file' or (p_action='confirm' and current_rev=last_row.review_revision)) then
    update public.gw_office_contract_reviews set completed_at=now(),updated_by=p_actor,revision=revision+1
      where employee_id=p_employee and tenant_id=p_tenant and revision=p_revision and completed_at is null;
  end if;
  return 'ok';
exception when unique_violation then return 'conflict';
end $$;
revoke all on function public.gw_office_legalsign_act(uuid,uuid,uuid,text,uuid,uuid,integer,text,text,date,text,text,boolean) from public,anon,authenticated;
grant execute on function public.gw_office_legalsign_act(uuid,uuid,uuid,text,uuid,uuid,integer,text,text,date,text,text,boolean) to service_role;

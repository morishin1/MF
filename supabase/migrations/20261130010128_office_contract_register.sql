-- Each entry follows one agreement or offboarding procedure. Files stay in private storage.
create table public.gw_office_contract_cases (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  party_id uuid not null default gen_random_uuid(),
  employee_id uuid references public.gw_employees(id) on delete restrict,
  party_name text not null check (length(trim(party_name)) between 1 and 120),
  category text not null check (category in ('renewal','promotion','original','onboarding','parttime','return','corporation','contractor','ses','offboarding')),
  title text not null check (length(trim(title)) between 1 and 150),
  recipient_email text,
  reference text not null default '',
  period_from date, period_to date, due_on date,
  renewal text not null default 'unknown' check (renewal in ('unknown','yes','no','na')),
  state text not null default 'checking' check (state in ('new','checking','sent','signed','done')),
  priority boolean not null default false,
  needs_signature boolean not null default false,
  note text not null default '',
  files jsonb not null default '[]' check (jsonb_typeof(files) = 'array'),
  prepared_by uuid, prepared_at timestamptz, sent_file_id uuid, sent_at timestamptz, signed_at timestamptz,
  revision integer not null default 1 check (revision > 0),
  updated_by uuid, updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  check (period_from is null or period_to is null or period_from <= period_to),
  check (state <> 'sent' or needs_signature),
  check (state <> 'signed' or (needs_signature and signed_at is not null))
);
alter table public.gw_office_contract_cases enable row level security;
revoke all on public.gw_office_contract_cases from public, anon, authenticated;
grant select, insert, update on public.gw_office_contract_cases to service_role;
create index on public.gw_office_contract_cases (tenant_id,employee_id);
create index on public.gw_office_contract_cases (tenant_id,due_on) where state not in ('done','signed');

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('office-contract-register','office-contract-register',false,10485760,array['application/pdf']);

-- Carry the existing Office review queue forward. A completed review is not evidence of signature.
insert into public.gw_office_contract_cases
  (id, tenant_id, party_id, employee_id, party_name, category, title, state, priority, due_on, note)
select r.employee_id, r.tenant_id, r.employee_id, r.employee_id, r.display_name,
       case when r.queue = 'verify' then 'original' else 'renewal' end,
       case when r.queue = 'verify' then '現契約書の原本照合' else '雇用契約の見直し' end,
       case when r.completed_at is null then 'checking' else 'done' end,
       r.queue = 'priority', r.follow_up_on, concat_ws('　',nullif(r.context,''),nullif(r.next_action,''))
  from public.gw_office_contract_review_roster r where r.queue is not null;
notify pgrst, 'reload schema';

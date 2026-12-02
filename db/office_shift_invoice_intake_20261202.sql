-- GW: weekly shift and contractor invoice intake. Apply only to an approved environment.
begin;
create table if not exists public.gw_weekly_shift_days (
 tenant_id uuid not null, employee_id uuid not null references public.gw_employees(id),
 work_date date not null, start_min integer, end_min integer, break_min integer not null default 0,
 status text not null default 'submitted' check(status in ('submitted','confirmed')),
 submitted_by uuid not null, decided_by uuid, updated_at timestamptz not null default now(),
 primary key(tenant_id,employee_id,work_date),
 check ((start_min is null and end_min is null and break_min=0) or
 (start_min is not null and end_min is not null and start_min between 0 and 1425 and end_min between 15 and 1440
 and start_min%15=0 and end_min%15=0 and end_min>start_min and break_min>=0 and break_min%15=0 and break_min<end_min-start_min))
);
create table if not exists public.gw_extra_work_requests (
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null,
 employee_id uuid not null references public.gw_employees(id), work_date date not null,
 start_min integer not null check(start_min between 0 and 1425 and start_min%15=0),
 end_min integer not null check(end_min between 15 and 1440 and end_min%15=0 and end_min>start_min),
 reason text not null check(length(reason) between 1 and 1000),
 status text not null default 'pending' check(status in ('pending','approved','returned')),
 submitted_by uuid not null, decided_by uuid, decision_note text, created_at timestamptz not null default now(), decided_at timestamptz
);
create unique index if not exists gw_extra_work_one_pending on public.gw_extra_work_requests(tenant_id,employee_id,work_date,start_min,end_min) where status in ('pending','approved');
create table if not exists public.gw_contractor_invoice_intake (
 id uuid primary key default gen_random_uuid(), tenant_id uuid not null,
 employee_id uuid not null references public.gw_employees(id), target_month text not null check(target_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
 total_amount numeric(14,0) not null check(total_amount>0), file_path text not null unique,
 file_name text not null, file_size integer not null check(file_size between 5 and 10485760), file_sha256 text not null,
 status text not null default 'submitted' check(status in ('submitted','returned','accepted')),
 submitted_by uuid not null, submitted_at timestamptz not null default now(), decided_by uuid, decided_at timestamptz, decision_note text
);
create unique index if not exists gw_contractor_invoice_one_active on public.gw_contractor_invoice_intake(tenant_id,employee_id,target_month) where status in ('submitted','accepted');
create index if not exists gw_contractor_invoice_month on public.gw_contractor_invoice_intake(tenant_id,target_month);
create index if not exists gw_extra_work_date on public.gw_extra_work_requests(tenant_id,work_date);
alter table public.gw_weekly_shift_days enable row level security;
alter table public.gw_extra_work_requests enable row level security;
alter table public.gw_contractor_invoice_intake enable row level security;
revoke all on public.gw_weekly_shift_days,public.gw_extra_work_requests,public.gw_contractor_invoice_intake from public,anon,authenticated;
grant select,insert,update,delete on public.gw_weekly_shift_days,public.gw_extra_work_requests,public.gw_contractor_invoice_intake to service_role;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types) values
 ('gw-contractor-intake','gw-contractor-intake',false,10485760,array['application/pdf'])
 on conflict(id) do nothing;
-- Restrictive policies also protect this bucket against any broad existing permissive policies.
create policy gw_contractor_intake_private on storage.objects as restrictive for all to anon,authenticated
 using(bucket_id <> 'gw-contractor-intake') with check(bucket_id <> 'gw-contractor-intake');
commit;

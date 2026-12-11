-- Weekly aggregates only. Tenant and access are checked in the marketing API.
create table public.gw_marketing_channel_weeks (
 tenant_id uuid not null references public.tenants(id) on delete cascade,
 week_start date not null check (extract(isodow from week_start)=1),
 channel text not null check (channel ~ '^[a-z_]{1,32}$'),
 metrics jsonb not null check (jsonb_typeof(metrics)='object' and octet_length(metrics::text)<12000),
 version integer not null default 1 check(version>0),
 updated_by uuid not null,
 updated_at timestamptz not null default now(),
 primary key (tenant_id, week_start, channel)
);
alter table public.gw_marketing_channel_weeks enable row level security;
revoke all on public.gw_marketing_channel_weeks from public, anon, authenticated, service_role;
grant select, insert, update on public.gw_marketing_channel_weeks to service_role;

-- Pilot only. One optimistic lock per tenant. No browser grants.
begin;
create table if not exists public.gw_ai_pilot (
  tenant_id uuid primary key,
  revision bigint not null default 0 check (revision >= 0),
  payload jsonb not null check (jsonb_typeof(payload)='object'),
  updated_at timestamptz not null default now()
);
alter table public.gw_ai_pilot enable row level security;
revoke all on public.gw_ai_pilot from public, anon, authenticated;
grant select,insert,update on public.gw_ai_pilot to service_role;
commit;

-- Proposal: apply only after review/approval on the intended GW database.
begin;
create table public.gw_marketing_lps (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null references public.tenants(id) on delete cascade,
 pr_id uuid not null unique references public.gw_marketing_pr_drafts(id) on delete cascade,
 created_by uuid not null references auth.users(id),
 version integer not null default 1 check(version >= 1),
 draft jsonb not null check(jsonb_typeof(draft)='object' and octet_length(draft::text)<=1100000),
 published jsonb check(published is null or (jsonb_typeof(published)='object' and octet_length(published::text)<=1100000)),
 published_at timestamptz,
 published_version integer check(published_version>=1),
 updated_at timestamptz not null default now(),
 check ((published is null and published_at is null and published_version is null) or
 (published is not null and published_at is not null and published_version is not null and published_version<=version))
);
create index gw_marketing_lps_owner_idx on public.gw_marketing_lps(tenant_id,created_by);
alter table public.gw_marketing_lps enable row level security;
revoke all on public.gw_marketing_lps from public, anon, authenticated;
grant select,insert,update on public.gw_marketing_lps to service_role;
comment on table public.gw_marketing_lps is 'Private LP drafts and explicitly approved public snapshots; public rendering via server only.';
commit;

-- Apply once, after reviewing the target database. No existing PR row is modified.
begin;
create unique index if not exists gw_pr_tenant_author_id_uq
 on public.gw_marketing_pr_drafts(tenant_id,created_by,id);
create table public.gw_marketing_lps (
 id uuid primary key default gen_random_uuid(),
 tenant_id uuid not null, created_by uuid not null, pr_id uuid not null,
 foreign key (tenant_id,created_by,pr_id) references public.gw_marketing_pr_drafts(tenant_id,created_by,id) on delete cascade,
 site_id text not null check(site_id in ('corp','space','enger','mugen','machi')),
 slug text not null check(length(slug) between 3 and 80 and slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
 unique(site_id,slug),
 is_default boolean not null default true,
 version integer not null default 1 check(version >= 1),
 draft_version integer not null default 1 check(draft_version between 1 and version),
 draft jsonb not null check(jsonb_typeof(draft)='object' and octet_length(draft::text)<=1100000),
 published jsonb check(published is null or (jsonb_typeof(published)='object' and octet_length(published::text)<=1100000)),
 published_at timestamptz, published_version integer check(published_version>=1), approved_by uuid references auth.users(id),
 state text not null default 'draft' check(state in ('draft','review','verifying','live','failed','stopping','stopped','stop_failed','archived')),
 verified_at timestamptz, updated_at timestamptz not null default now(),
 check ((published is null and published_at is null and published_version is null and state in ('draft','review','stopping','stopped','stop_failed','archived')) or
 (published is not null and published_at is not null and published_version is not null and published_version<=version and state in ('verifying','live','failed')))
);
create unique index gw_lp_default_idx on public.gw_marketing_lps(pr_id,site_id) where is_default;
create index gw_marketing_lps_owner_idx on public.gw_marketing_lps(tenant_id,created_by,updated_at desc);
alter table public.gw_marketing_lps enable row level security;
revoke all on public.gw_marketing_lps from public, anon, authenticated, service_role;
grant select,insert,update on public.gw_marketing_lps to service_role;
create table public.gw_marketing_lp_publication_log (
 lp_id uuid not null references public.gw_marketing_lps(id) on delete cascade,
 version integer not null, site_id text not null, slug text not null, state text not null,
 actor uuid not null references auth.users(id), recorded_at timestamptz not null default now(),
 primary key(lp_id,version)
);
alter table public.gw_marketing_lp_publication_log enable row level security;
revoke all on public.gw_marketing_lp_publication_log from public, anon, authenticated, service_role;
grant select,insert on public.gw_marketing_lp_publication_log to service_role;
create function public.gw_log_lp_state() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 insert into public.gw_marketing_lp_publication_log(lp_id,version,site_id,slug,state,actor)
 values(new.id,new.version,new.site_id,new.slug,new.state,new.created_by);
 return new;
end;
$$;
revoke all on function public.gw_log_lp_state() from public,anon,authenticated;
create trigger gw_marketing_lp_state after update on public.gw_marketing_lps
 for each row when (old.state is distinct from new.state or old.published_at is distinct from new.published_at)
 execute function public.gw_log_lp_state();
commit;

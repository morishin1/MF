-- Production: apply after review and release approval. Only list visibility, no source record changes.
create table if not exists public.gw_office_onboarding_visibility (
  tenant_id uuid not null references public.tenants(id),
  subject_kind text not null check(subject_kind in ('case','procedure')),
  subject_id uuid not null,
  mode text not null check(mode in ('excluded','included','default')),
  reason text not null default '' check(reason in ('','辞退','不採用','応募なし','入社済み','重複・誤登録','その他')),
  revision integer not null default 1 check(revision>0),
  updated_at timestamptz not null default now(),
  updated_by uuid not null,
  primary key(tenant_id,subject_kind,subject_id),
  check ((mode='excluded')=(reason<>''))
);
alter table public.gw_office_onboarding_visibility enable row level security;
revoke all on public.gw_office_onboarding_visibility from public,anon,authenticated;
grant select,insert,update on public.gw_office_onboarding_visibility to service_role;
notify pgrst,'reload schema';

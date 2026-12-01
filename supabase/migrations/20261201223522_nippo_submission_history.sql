-- Archive the previous submission in the same transaction as its replacement.
create table public.gw_nippo_revisions (
  id bigint generated always as identity primary key,
  nippo_id uuid not null references public.tc_nippo(id) on delete cascade,
  user_id uuid not null,
  snapshot jsonb not null
);

create index gw_nippo_revisions_report_idx
  on public.gw_nippo_revisions (nippo_id, user_id, id desc);

alter table public.gw_nippo_revisions enable row level security;
revoke all on public.gw_nippo_revisions from public, anon, authenticated, service_role;
grant select on public.gw_nippo_revisions to service_role;

-- Legacy and current app versions can resubmit with their existing permissions.
-- Only the trigger can write the archive.
create schema if not exists gw_nippo_internal;
revoke all on schema gw_nippo_internal from public, anon, authenticated, service_role;

create function gw_nippo_internal.archive_submission() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.gw_nippo_revisions (nippo_id, user_id, snapshot)
    values (old.id, old.user_id, pg_catalog.to_jsonb(old));
  return new;
end;
$$;
revoke all on function gw_nippo_internal.archive_submission() from public, anon, authenticated, service_role;

create trigger gw_nippo_archive_submission
  after update of submitted_at on public.tc_nippo
  for each row
  when (old.submitted_at is not null and new.submitted_at is not null
        and old.submitted_at is distinct from new.submitted_at)
  execute function gw_nippo_internal.archive_submission();

notify pgrst, 'reload schema';

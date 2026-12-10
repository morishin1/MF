-- Only internal ENGER accounts with verified GW identities may receive proposal alerts.
create table public.gw_proposal_alert_skips (
  proposal_id uuid not null, event_key text not null, reason text not null,
  recorded_at timestamptz not null default now(), primary key(proposal_id,event_key)
);
alter table public.gw_proposal_alert_skips enable row level security;
revoke all on public.gw_proposal_alert_skips from public, anon, authenticated;
grant select on public.gw_proposal_alert_skips to service_role;

create function public.gw_emit_proposal_alert(
  p enger.proposals, recipient text, event_key text, heading text, note text
) returns void language plpgsql security definer set search_path='' as $$
declare
  tenant constant uuid := '4c19bc4d-ad43-4e6a-9d93-9e6091d0dbac';
  recipients uuid[];
begin
  if nullif(btrim(recipient),'') is null or p.deleted_at is not null or
     p.partner_organization_id is not null or p.disqualified is true or
     p.stage is null or p.stage not in ('未対応','所属確認','提案中','確認中','面談','面談調整','クロージング中','合格','面談合格') then
    return;
  end if;
  -- Legacy proposals store an ENGER label. Reject ambiguity before matching
  -- the account through verified Auth email, user ID and tenant grants.
  with accounts as (
    select email, count(*) over () as matches from enger.app_users
    where name=recipient and role in ('admin','agent') and status='active'
  )
  select array_agg(e.id) into recipients
    from accounts a join auth.users u on lower(u.email)=lower(a.email)
    join public.gw_employees e on e.user_id=u.id and e.tenant_id=tenant
    where a.matches=1 and u.email_confirmed_at is not null and u.deleted_at is null
      and (u.banned_until is null or u.banned_until<=now()) and e.status='active'
      and (exists(select 1 from public.gw_app_grants g where g.employee_id=e.id and g.tenant_id=tenant and g.app_key='sales')
        or exists(select 1 from public.gw_role_grants g where g.employee_id=e.id and g.tenant_id=tenant and g.role='owner'));
  if coalesce(cardinality(recipients),0)<>1 then
    insert into public.gw_proposal_alert_skips(proposal_id,event_key,reason)
      values(p.id,event_key||':'||md5(recipient),'unresolved_or_unauthorized') on conflict do nothing;
    return;
  end if;
  insert into public.gw_notifications(tenant_id,employee_id,kind,title,body,link,dedupe_key)
    values(tenant,recipients[1],'sales','【ENGER】'||heading,
      coalesce(nullif(p.job_title,''),p.code,'提案')||' ／ '||note,
      'https://dx.enger.jp/proposals/'||p.id,'enger:proposal:'||p.id||':'||event_key)
    on conflict(employee_id,dedupe_key) do nothing;
end $$;

create function public.gw_proposal_deadlines(p enger.proposals, local_day date)
returns void language plpgsql security definer set search_path='' as $$
declare item record; recipient text;
begin
  for item in select deadline,string_agg(label,'・' order by label) labels
    from (values (p.dx2_decision_due,'決定'),(p.dx2_job_reply_due,'案件側回答'),(p.dx2_cand_reply_due,'人材側回答')) d(deadline,label)
    where deadline in (local_day,local_day+1) group by deadline
  loop
    for recipient in select distinct label from unnest(array[p.closer,p.proposer,p.owner]) t(label)
    loop
      perform public.gw_emit_proposal_alert(p,recipient,'due:'||item.deadline||':'||local_day,
        case when item.deadline=local_day then '本日が提案の期限です' else '明日が提案の期限です' end,
        item.labels||'期限 '||to_char(item.deadline,'YYYY/MM/DD'));
    end loop;
  end loop;
end $$;

create function public.gw_proposal_change_bell() returns trigger
language plpgsql security definer set search_path='' as $$
declare local_now timestamp := statement_timestamp() at time zone 'Asia/Tokyo';
begin
  if new.closer is not null and (tg_op='INSERT' or old.closer is distinct from new.closer) then
    perform public.gw_emit_proposal_alert(new,new.closer,'closer:'||gen_random_uuid(),
      'クロージング担当に設定されました',to_char(local_now,'YYYY/MM/DD HH24:MI')||' 担当変更');
  end if;
  if local_now::time >= time '09:00' then
    perform public.gw_proposal_deadlines(new,local_now::date);
  end if;
  return new;
end $$;

create function public.gw_proposal_morning_bell() returns void
language plpgsql security definer set search_path='' as $$
declare p enger.proposals; local_day date := (statement_timestamp() at time zone 'Asia/Tokyo')::date;
begin
  for p in select * from enger.proposals where deleted_at is null and partner_organization_id is null
    and (dx2_decision_due in(local_day,local_day+1) or dx2_job_reply_due in(local_day,local_day+1)
      or dx2_cand_reply_due in(local_day,local_day+1)) order by id for share
  loop
    perform public.gw_proposal_deadlines(p,local_day);
  end loop;
end $$;

revoke all on function public.gw_emit_proposal_alert(enger.proposals,text,text,text,text),
  public.gw_proposal_deadlines(enger.proposals,date), public.gw_proposal_change_bell(),
  public.gw_proposal_morning_bell() from public,anon,authenticated,service_role;

create trigger gw_proposal_change_bell after insert or update of closer,proposer,owner,dx2_decision_due,dx2_job_reply_due,dx2_cand_reply_due,stage
  on enger.proposals for each row execute function public.gw_proposal_change_bell();

-- pg_cron runs in UTC. Retry within the hour using the same employee/event keys.
select cron.schedule('gw-enger-proposal-bell','0,15,30,45 0 * * *','select public.gw_proposal_morning_bell()');

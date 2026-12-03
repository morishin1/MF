-- Human work requests. Only the authenticated application calls the service-role RPC.
alter table public.gw_tasks add column box_duration bigint, add column box_visibility text
  check (box_visibility in ('private','busy','shared'));
create table public.gw_task_handoffs (
  id uuid primary key,
  tenant_id uuid not null references public.tenants(id),
  task_id uuid not null references public.gw_tasks(id) on delete cascade,
  sender_id uuid not null references public.gw_employees(id),
  recipient_id uuid not null references public.gw_employees(id),
  title text not null, due_on date, done_condition text, purpose text, estimated_ms bigint,
  note text not null default '', reply text not null default '',
  kind text not null check (kind in ('handoff','return')),
  state text not null default 'pending' check (state in ('pending','countered','accepted','declined','cancelled')),
  starts_at timestamptz, ends_at timestamptz,
  task_version timestamptz not null, revision integer not null default 1,
  last_op uuid not null, last_actor uuid not null, last_action text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (sender_id <> recipient_id),
  check ((starts_at is null and ends_at is null) or (starts_at is not null and ends_at > starts_at and ends_at is not null))
);
create unique index gw_task_one_open_handoff on public.gw_task_handoffs(task_id) where state in ('pending','countered');
create index gw_task_handoffs_inbox on public.gw_task_handoffs(tenant_id,recipient_id,updated_at desc);
create index gw_task_handoffs_outbox on public.gw_task_handoffs(tenant_id,sender_id,updated_at desc);
alter table public.gw_task_handoffs enable row level security;
revoke all on public.gw_task_handoffs from public, anon, authenticated, service_role;
grant select, insert, update on public.gw_task_handoffs to service_role;

-- A simultaneous personal calendar save and an acceptance see the same slot order.
create function public.gw_lock_employee_schedule() returns trigger language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.employee_id::text,1));
  return new;
end $$;
create trigger gw_handoff_lock_calendar before insert or update of employee_id,starts_at,ends_at on public.gw_calendar_events
for each row execute function public.gw_lock_employee_schedule();

-- Old endpoints, or direct writes via RLS, cannot change the owner of a manual task.
-- Generated system work and recurring templates have their own assignment semantics.
create function public.gw_calendar_task_guard() returns trigger language plpgsql
set search_path='' as $$
begin
  if new.planned_starts_at is not null and (tg_op='INSERT' or
      (new.assignee_id,new.planned_starts_at,new.planned_ends_at) is distinct from (old.assignee_id,old.planned_starts_at,old.planned_ends_at)) then
    perform pg_advisory_xact_lock(hashtextextended(new.assignee_id::text,1));
  end if;
  if tg_op='UPDATE' and current_user='authenticated' and
    (old.tenant_id,old.created_by,old.occ_key,old.template_id) is distinct from (new.tenant_id,new.created_by,new.occ_key,new.template_id) then
    raise exception 'invalid_task_identity';
  end if;
  if tg_op='UPDATE' and current_user='authenticated' and new.accepted_at is distinct from old.accepted_at
      and old.assignee_id is distinct from public.gw_employee_id(old.tenant_id) then raise exception 'consent_required'; end if;
  if tg_op='UPDATE' and old.planned_starts_at is not null and new.planned_starts_at is null then
    new.box_duration := extract(epoch from old.planned_ends_at-old.planned_starts_at)*1000;
    new.box_visibility := old.calendar_visibility;
  end if;
  if tg_op='UPDATE' and new is distinct from old and new.updated_at is not distinct from old.updated_at then
    new.updated_at := clock_timestamp();
  end if;
  if tg_op='UPDATE' and old.assignee_id is distinct from new.assignee_id
      and old.created_by is not null and not old.is_template
      and not (new.assignee_id is null and pg_trigger_depth()>1 and not exists (select from public.gw_employees e where e.id=old.assignee_id))
      and (old.assignee_id is not null or new.assignee_id is distinct from public.gw_employee_id(old.tenant_id))
      and (old.occ_key is null or old.template_id is not null) then
    if current_user <> 'service_role' or current_setting('gw.handoff_task',true) is distinct from old.id::text then
      raise exception 'consent_required' using errcode='P0001';
    end if;
  end if;
  if tg_op='INSERT' and new.assignee_id is not null and not new.is_template and new.focus_date is null and new.occ_key is null and
      (new.planned_starts_at is not null or new.accepted_at is not null) then
    if not exists (select from public.gw_employees e where e.tenant_id=new.tenant_id and e.id=new.assignee_id
         and e.user_id=case when current_user='authenticated' then auth.uid() else new.created_by end) then
      raise exception 'consent_required' using errcode='P0001';
    end if;
  end if;
  if tg_op='UPDATE' and current_user='authenticated' and
      (new.planned_starts_at,new.planned_ends_at) is distinct from (old.planned_starts_at,old.planned_ends_at)
      and old.assignee_id is distinct from public.gw_employee_id(old.tenant_id) then
    raise exception 'consent_required' using errcode='P0001';
  end if;
  return new;
end $$;
create trigger gw_calendar_task_consent before insert or update on public.gw_tasks
for each row execute function public.gw_calendar_task_guard();

create function public.gw_calendar_handoff(p_tenant uuid,p_user uuid,p_action text,p_id uuid,p_op uuid,p_data jsonb)
returns uuid language plpgsql security invoker set search_path='' as $$
declare
  actor public.gw_employees%rowtype;
  t public.gw_tasks%rowtype;
  r public.gw_task_handoffs%rowtype;
  target uuid; start_time timestamptz; end_time timestamptz;
  memo text := trim(coalesce(p_data->>'note',''));
  next_state text;
begin
  select * into actor from public.gw_employees where tenant_id=p_tenant and user_id=p_user and (status='active' or (status='leaving' and (left_on is null or left_on >= (now() at time zone 'Asia/Tokyo')::date)));
  if not found then raise exception 'forbidden'; end if;
  if length(memo)>1000 then raise exception 'invalid_terms'; end if;
  if p_action in ('request','counter') then
    start_time := (p_data->>'startsAt')::timestamptz;
    end_time := (p_data->>'endsAt')::timestamptz;
    if (start_time is null) <> (end_time is null) or end_time<=start_time
       or end_time-start_time>interval '366 days' then raise exception 'invalid_terms'; end if;
  end if;
  -- Serialize a client retry even before a new request or its source task exists.
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  select * into r from public.gw_task_handoffs where id=p_id and tenant_id=p_tenant for update;
  if r.id is not null and actor.id not in (r.sender_id,r.recipient_id) then raise exception 'forbidden'; end if;
  if r.id is not null and r.last_op=p_op and r.last_actor=actor.id and r.last_action=p_action then return r.id; end if;
  if p_action='request' then
    if r.id is not null then raise exception 'conflict'; end if;
    target := (p_data->>'recipient')::uuid;
    if target=actor.id or not exists (select from public.gw_employees where tenant_id=p_tenant and id=target and (status='active' or (status='leaving' and (left_on is null or left_on >= (now() at time zone 'Asia/Tokyo')::date))) and user_id is not null)
      then raise exception 'invalid_recipient'; end if;
    if p_data->>'task' is null then
      if length(trim(coalesce(p_data->>'title',''))) not between 1 and 200 then raise exception 'invalid_terms'; end if;
      insert into public.gw_tasks(tenant_id,assignee_id,created_by,title,category,due_on)
        values(p_tenant,actor.id,p_user,trim(p_data->>'title'),'work',(p_data->>'due')::date) returning * into t;
    else
      select * into t from public.gw_tasks where id=(p_data->>'task')::uuid and tenant_id=p_tenant for update;
      if not found or t.assignee_id is distinct from actor.id then raise exception 'forbidden'; end if;
      if t.updated_at is distinct from (p_data->>'expected')::timestamptz then raise exception 'conflict'; end if;
    end if;
    if t.status not in ('todo','doing') or t.is_template or t.category='private' or
       (t.occ_key is not null and t.template_id is null) or
       (t.created_by is distinct from p_user and t.accepted_at is null) then raise exception 'not_transferable'; end if;
    if t.planned_starts_at < now() and t.planned_ends_at > now() then raise exception 'in_progress'; end if;
    if p_data->>'kind'='return' and target is distinct from (select sender_id from public.gw_task_handoffs
       where task_id=t.id and state='accepted' and recipient_id=actor.id order by updated_at desc limit 1) then raise exception 'invalid_recipient'; end if;
    insert into public.gw_task_handoffs(id,tenant_id,task_id,sender_id,recipient_id,title,due_on,done_condition,purpose,estimated_ms,note,
      kind,starts_at,ends_at,task_version,last_op,last_actor,last_action)
      values(p_id,p_tenant,t.id,actor.id,target,t.title,t.due_on,t.done_condition,t.purpose,coalesce(extract(epoch from t.planned_ends_at-t.planned_starts_at)*1000,t.box_duration),memo,
        coalesce(p_data->>'kind','handoff'),start_time,end_time,t.updated_at,p_op,actor.id,p_action) returning * into r;
  else
    if r.id is null then raise exception 'not_found'; end if;
    if r.revision is distinct from (p_data->>'revision')::integer or r.state not in ('pending','countered') then raise exception 'conflict'; end if;
    if p_action='cancel' and actor.id=r.sender_id then next_state:='cancelled';
    elsif p_action='decline' and actor.id=r.recipient_id then next_state:='declined';
    elsif p_action='counter' and actor.id=r.recipient_id and r.state='pending' then next_state:='countered';
    elsif p_action='accept' and actor.id=(case when r.state='pending' then r.recipient_id else r.sender_id end) then
      perform id from public.gw_employees where id in (r.sender_id,r.recipient_id) order by id for update;
      if (select count(*) from public.gw_employees where tenant_id=p_tenant and id in (r.sender_id,r.recipient_id) and (status='active' or (status='leaving' and (left_on is null or left_on >= (now() at time zone 'Asia/Tokyo')::date))) and user_id is not null)<>2 then raise exception 'invalid_recipient'; end if;
      select * into t from public.gw_tasks where id=r.task_id and tenant_id=p_tenant for update;
      if not found or t.assignee_id is distinct from r.sender_id or t.updated_at<>r.task_version
        or t.status not in ('todo','doing') then raise exception 'conflict'; end if;
      if t.planned_starts_at < now() and t.planned_ends_at > now() then raise exception 'in_progress'; end if;
      if r.starts_at is not null then perform pg_advisory_xact_lock(hashtextextended(r.recipient_id::text,1)); end if;
      if r.starts_at is not null and (r.starts_at < now() or exists(
        select from public.gw_calendar_events where tenant_id=p_tenant and employee_id=r.recipient_id
          and starts_at<r.ends_at and ends_at>r.starts_at
        union all select from public.gw_tasks where tenant_id=p_tenant and assignee_id=r.recipient_id
          and status in ('todo','doing','done') and planned_starts_at<r.ends_at and planned_ends_at>r.starts_at
      )) then raise exception 'slot_unavailable'; end if;
      perform set_config('gw.handoff_task',t.id::text,true);
      update public.gw_tasks set assignee_id=r.recipient_id,accepted_at=clock_timestamp(),focus_date=null,focus_rank=null,
        planned_starts_at=r.starts_at,planned_ends_at=r.ends_at,calendar_visibility=case when r.starts_at is not null then coalesce(t.calendar_visibility,t.box_visibility,'shared') end,
        updated_at=clock_timestamp() where id=t.id;
      perform set_config('gw.handoff_task','',true);
      next_state:='accepted';
    else raise exception 'forbidden'; end if;
    update public.gw_task_handoffs set state=next_state,
      starts_at=case when p_action='counter' then start_time else starts_at end,
      ends_at=case when p_action='counter' then end_time else ends_at end,
      reply=case when p_action in ('decline','counter','cancel') then memo else reply end,
      last_op=p_op,last_actor=actor.id,last_action=p_action,revision=revision+1,updated_at=clock_timestamp() where id=r.id returning * into r;
  end if;
  insert into public.gw_task_events(tenant_id,task_id,kind,actor_id,actor_name,detail)
    values(p_tenant,r.task_id,case when r.state='accepted' then 'assigned' else 'edited' end,p_user,actor.display_name,
      jsonb_build_object('request',r.id,'action',p_action,'state',r.state,'from',r.sender_id,'to',r.recipient_id,
        'previousStart',t.planned_starts_at,'previousEnd',t.planned_ends_at,'start',r.starts_at,'end',r.ends_at,'revision',r.revision,'note',memo));
  return r.id;
end $$;
revoke all on function public.gw_calendar_handoff(uuid,uuid,text,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.gw_calendar_handoff(uuid,uuid,text,uuid,uuid,jsonb) to service_role;
notify pgrst,'reload schema';

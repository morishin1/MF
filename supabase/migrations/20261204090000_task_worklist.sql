-- Normal assignments and formal handoffs share the task row lock. Only the authenticated
-- server may call these routines. Normal API updates still pass through the original guard.
alter table public.gw_tasks add column worklist_deleted_from text check (worklist_deleted_from in ('todo','doing','done'));
create table public.gw_slack_task_imports (
  tenant_id uuid not null references public.tenants(id), workspace text not null, channel text not null,
  message_ts text not null, recipient text not null, task_id uuid references public.gw_tasks(id) on delete set null,
  primary key(tenant_id,workspace,channel,message_ts,recipient)
);
create table public.gw_slack_task_sync (
  tenant_id uuid primary key references public.tenants(id), lease uuid, lease_until timestamptz,
  last_attempt timestamptz, last_success timestamptz,
  last_error text, last_added int not null default 0
);
alter table public.gw_slack_task_imports enable row level security;
alter table public.gw_slack_task_sync enable row level security;
revoke all on public.gw_slack_task_imports,public.gw_slack_task_sync from public,anon,authenticated;
grant select,insert,update on public.gw_slack_task_imports,public.gw_slack_task_sync to service_role;

create function public.gw_work_note(p_tenant uuid,p_owner uuid,p_title text,p_key text) returns void
language sql security invoker set search_path='' as $$
  insert into public.gw_notifications(tenant_id,employee_id,kind,title,link,dedupe_key)
    values(p_tenant,p_owner,'task_assigned',p_title,'/home.html#home-tasks',p_key)
    on conflict(employee_id,dedupe_key) do nothing
$$;

-- Match by immutable task ID, including rows already inherited from the calendar.
create function public.gw_work_report(p_owner uuid,p_day date,p_task uuid,p_title text,p_done boolean)
returns void language plpgsql security invoker set search_path='' as $$
declare e public.gw_employees%rowtype; r public.tc_nippo%rowtype; item jsonb; items jsonb:='[]'; matched boolean:=false;
begin
  select * into e from public.gw_employees where id=p_owner;
  if e.user_id is null or p_day is null then return; end if;
  if p_done then
    insert into public.tc_nippo(user_id,user_name,work_date,submitted_at)
      values(e.user_id,e.display_name,p_day,null) on conflict(user_id,work_date) do nothing;
  end if;
  select * into r from public.tc_nippo where user_id=e.user_id and work_date=p_day for update;
  if not found or r.submitted_at is not null then return; end if;
  for item in select value from jsonb_array_elements(coalesce(r.work_items,'[]')) loop
    if item->>'task_id'=p_task::text or (item->>'schedule_ref_kind'='task' and item->>'schedule_event_id'=p_task::text) then
      matched:=true;
      if p_done then
        if not (item ? 'worklist_prior_done') then item:=item||jsonb_build_object('worklist_prior_done',item->'done'); end if;
        item:=item||'{"done":"1"}'::jsonb;
      elsif item ? 'worklist_prior_done' or item->>'worklist_auto'='true' then
        if item->>'worklist_auto'='true' and not exists (
          select from jsonb_each_text(item) kv where kv.key in ('result','learning','next_action','undone_reason','actual','actual_minutes','measurement_note','done_when')
            and nullif(trim(kv.value),'') is not null) then continue; end if;
        item:=(item-'worklist_prior_done'-'worklist_auto'-'done')||
          case when coalesce(item->'worklist_prior_done','null'::jsonb)='null'::jsonb then '{}'::jsonb else jsonb_build_object('done',item->'worklist_prior_done') end;
      end if;
    end if;
    items:=items||jsonb_build_array(item);
  end loop;
  if p_done and not matched then
    items:=items||jsonb_build_array(jsonb_build_object('task',p_title,'task_id',p_task,'done','1','worklist_auto',true));
  end if;
  if items is distinct from coalesce(r.work_items,'[]') then
    update public.tc_nippo set work_items=items,updated_at=clock_timestamp() where id=r.id and submitted_at is null;
  end if;
end $$;

-- The task list, calendar and existing task API share one completion event.
create function public.gw_task_report_on_status() returns trigger
language plpgsql security definer set search_path='' as $$
declare report_title text;
begin
  if new.is_template or (new.occ_key is not null and new.template_id is null and new.category is distinct from 'Slack依頼') then return new; end if;
  if tg_op='UPDATE' and old.status is not distinct from new.status then return new; end if;
  if new.status='done' then
    if new.category='private' or coalesce(new.calendar_visibility,new.box_visibility,'shared')<>'shared' then return new; end if;
    if not exists(select from public.gw_employees e where e.id=new.assignee_id and e.tenant_id=new.tenant_id) then return new; end if;
    report_title:=case when new.category='Slack依頼' and not exists(select from public.gw_slack_task_imports i where i.tenant_id=new.tenant_id and i.task_id=new.id)
      then 'Slackの依頼に対応' else new.title end;
    perform public.gw_work_report(new.assignee_id,(coalesce(new.completed_at,now()) at time zone 'Asia/Tokyo')::date,new.id,report_title,true);
  elsif tg_op='UPDATE' and old.status='done' and exists(select from public.gw_employees e where e.id=old.assignee_id and e.tenant_id=old.tenant_id) then
    perform public.gw_work_report(old.assignee_id,(coalesce(old.completed_at,old.updated_at,now()) at time zone 'Asia/Tokyo')::date,old.id,old.title,false);
  end if;
  return new;
end $$;
revoke all on function public.gw_task_report_on_status() from public,anon,authenticated;
create trigger gw_task_report_after_status after insert or update of status on public.gw_tasks
for each row execute function public.gw_task_report_on_status();

create function public.gw_work_task(p_tenant uuid,p_user uuid,p_manager boolean,p_action text,p_id uuid,p_version timestamptz,p_data jsonb)
returns timestamptz language plpgsql security invoker set search_path='' as $$
declare a public.gw_employees%rowtype; t public.gw_tasks%rowtype; target uuid; target_user uuid;
  date_jst date:=(now() at time zone 'Asia/Tokyo')::date; start_at timestamptz; end_at timestamptz;
  rev timestamptz; prev_status text; desired text; new_title text; new_note text; new_due date; changed_owner boolean;
begin
  select * into a from public.gw_employees where tenant_id=p_tenant and user_id=p_user and
    (status='active' or (status='leaving' and (left_on is null or left_on>=date_jst)));
  if not found then raise exception 'forbidden'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_id::text,0));
  select * into t from public.gw_tasks where tenant_id=p_tenant and id=p_id for update;
  if p_action='create' then
    if found then
      if t.created_by=p_user then return t.updated_at; end if;
      raise exception 'conflict';
    end if;
    new_title:=trim(p_data->>'title'); target:=coalesce((p_data->>'owner')::uuid,a.id);
    if new_title is null or length(new_title) not between 1 and 200 then raise exception 'invalid_terms'; end if;
    insert into public.gw_tasks(id,tenant_id,created_by,assignee_id,title,category,due_on,accepted_at,box_visibility)
      values(p_id,p_tenant,p_user,a.id,new_title,'work',(p_data->>'due')::date,now(),'shared') returning * into t;
  else
    if not found then raise exception 'not_found'; end if;
    if t.updated_at is distinct from p_version then raise exception 'conflict'; end if;
    if t.assignee_id is distinct from a.id and (t.category='private' or coalesce(t.calendar_visibility,t.box_visibility,'shared')<>'shared'
        or (t.category='Slack依頼' and not exists(select from public.gw_slack_task_imports i where i.task_id=t.id))) then raise exception 'forbidden'; end if;
    if not (p_manager or t.created_by is not distinct from p_user or t.assignee_id is not distinct from a.id) then raise exception 'forbidden'; end if;
    if t.is_template or (t.occ_key is not null and t.template_id is null and t.category is distinct from 'Slack依頼') then raise exception 'managed_task'; end if;
    if exists(select from public.gw_task_handoffs where tenant_id=p_tenant and task_id=p_id and state in ('pending','countered')) then raise exception 'pending_handoff'; end if;
    if t.assignee_id is not null and t.created_by is not null and t.created_by is distinct from (select e.user_id from public.gw_employees e where e.id=t.assignee_id)
      and t.accepted_at is null and t.category is distinct from 'Slack依頼' then raise exception 'pending_legacy'; end if;
    if t.status='cancelled' and (p_action<>'restore' or t.worklist_deleted_from is null) then raise exception 'conflict'; end if;
    target:=coalesce((p_data->>'owner')::uuid,t.assignee_id);
  end if;
  prev_status:=t.status; desired:=t.status; start_at:=t.planned_starts_at; end_at:=t.planned_ends_at;
  changed_owner:=target is distinct from t.assignee_id;
  if changed_owner then
    if t.status not in ('todo','doing') or t.category='private' or coalesce(t.calendar_visibility,t.box_visibility,'shared')<>'shared'
       or (t.category='Slack依頼' and not exists(select from public.gw_slack_task_imports i where i.task_id=t.id)) then raise exception 'private_task'; end if;
    select user_id into target_user from public.gw_employees where id=target and tenant_id=p_tenant and
      (status='active' or (status='leaving' and (left_on is null or left_on>=date_jst)));
    if target_user is null then raise exception 'invalid_recipient'; end if;
    if (end_at at time zone 'Asia/Tokyo')::date<date_jst then
      insert into public.gw_calendar_events(tenant_id,employee_id,title,category,source,visibility,starts_at,ends_at)
        values(p_tenant,t.assignee_id,t.title,'work','self',coalesce(t.calendar_visibility,'shared'),start_at,end_at);
    end if;
    start_at:=null; end_at:=null;
  end if;
  if p_action='plan' or (p_action='create' and p_data?'start') then
    if t.status not in ('todo','doing') then raise exception 'invalid_terms'; end if;
    start_at:=(p_data->>'start')::timestamptz;end_at:=(p_data->>'end')::timestamptz;
    if (start_at is null)<>(end_at is null) or end_at<=start_at or end_at-start_at>interval '366 days' then raise exception 'invalid_terms'; end if;
    if start_at is not null then
      perform pg_advisory_xact_lock(hashtextextended(target::text,1));
      if exists(select from public.gw_calendar_events where tenant_id=p_tenant and employee_id=target and starts_at<end_at and ends_at>start_at
        union all select from public.gw_tasks where tenant_id=p_tenant and assignee_id=target and id<>p_id and status in ('todo','doing','done') and planned_starts_at<end_at and planned_ends_at>start_at)
        then raise exception 'slot_unavailable'; end if;
    end if;
  elsif p_action='status' then
    desired:=p_data->>'status'; if desired is null or desired not in ('doing','todo','done') then raise exception 'invalid_terms'; end if;
  elsif p_action='remove' then desired:='cancelled';
  elsif p_action='restore' then
    if t.status<>'cancelled' or t.worklist_deleted_from is null then raise exception 'conflict'; end if;
    desired:=t.worklist_deleted_from;
  elsif p_action not in ('create','assign','edit') then raise exception 'invalid_terms'; end if;
  new_title:=case when p_action='edit' and p_data?'title' then trim(p_data->>'title') else t.title end;
  new_note:=case when p_action='edit' and p_data?'note' then nullif(trim(p_data->>'note'),'') else t.body end;
  new_due:=case when p_action='edit' and p_data?'due' then (p_data->>'due')::date else t.due_on end;
  if (p_action='edit' and p_data?'title' and (new_title is null or length(new_title) not between 1 and 200)) or (p_data?'note' and length(new_note)>2000) then raise exception 'invalid_terms'; end if;
  if p_action='assign' and not changed_owner then return t.updated_at; end if;
  perform set_config('gw.handoff_task',p_id::text,true);
  update public.gw_tasks set title=new_title,body=new_note,due_on=new_due,assignee_id=target,status=desired,
    accepted_at=case when changed_owner then clock_timestamp() else accepted_at end,
    focus_date=case when changed_owner then null else focus_date end,focus_rank=case when changed_owner then null else focus_rank end,
    planned_starts_at=start_at,planned_ends_at=end_at,
    calendar_visibility=case when start_at is not null then coalesce(calendar_visibility,box_visibility,'shared') end,
    worklist_deleted_from=case when p_action='remove' then prev_status when p_action='restore' then null else worklist_deleted_from end,
    completed_at=case when desired='done' and (prev_status='done' or p_action='restore') then coalesce(completed_at,clock_timestamp())
      when desired='done' then clock_timestamp() when p_action='remove' then completed_at else null end,
    updated_at=clock_timestamp() where id=p_id returning updated_at into rev;
  perform set_config('gw.handoff_task','',true);
  if changed_owner then perform public.gw_work_note(p_tenant,target,'「'||new_title||'」の担当になりました','work-assign:'||p_id||':'||rev); end if;
  insert into public.gw_task_events(tenant_id,task_id,kind,actor_id,actor_name,detail) values
    (p_tenant,p_id,case when changed_owner then 'assigned' when p_action='create' then 'created' when desired<>prev_status then 'status' else 'edited' end,p_user,a.display_name,
      jsonb_build_object('action',p_action,'from',t.assignee_id,'to',target,'status',desired));
  return rev;
end $$;
revoke all on function public.gw_work_note(uuid,uuid,text,text),public.gw_work_report(uuid,date,uuid,text,boolean),public.gw_work_task(uuid,uuid,boolean,text,uuid,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.gw_work_note(uuid,uuid,text,text),public.gw_work_report(uuid,date,uuid,text,boolean),public.gw_work_task(uuid,uuid,boolean,text,uuid,timestamptz,jsonb) to service_role;

-- Slack delivers message.channels, including thread replies, into a durable queue.
create table public.gw_slack_task_inbox (
  tenant_id uuid not null references public.tenants(id), workspace text not null, channel text not null,
  message_ts text not null, payload jsonb, received_at timestamptz not null default now(), processed_at timestamptz, retry_after timestamptz,
  primary key(tenant_id,workspace,channel,message_ts)
);
create index gw_slack_work_queue on public.gw_slack_task_inbox(tenant_id,received_at,message_ts) where processed_at is null;
alter table public.gw_slack_task_inbox enable row level security;
revoke all on public.gw_slack_task_inbox from public,anon,authenticated;
grant select,insert,update on public.gw_slack_task_inbox to service_role;

create function public.gw_work_sync_claim(p_tenant uuid,p_lease uuid) returns boolean
language plpgsql security invoker set search_path='' as $$
begin
 insert into public.gw_slack_task_sync(tenant_id,lease,lease_until,last_attempt)
 values(p_tenant,p_lease,now()+interval '2 minutes',now())
 on conflict(tenant_id) do update set lease=excluded.lease,lease_until=excluded.lease_until,last_attempt=excluded.last_attempt
 where gw_slack_task_sync.lease is null or gw_slack_task_sync.lease_until<now();
 return found;
end $$;

-- One transaction per Slack message. The receipt survives reassignment and deletion.
create function public.gw_work_import(p_tenant uuid,p_lease uuid,p_workspace text,p_channel text,p_ts text,p_rows jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare item jsonb; emp public.gw_employees%rowtype; existing uuid; added integer:=0; date_jst date:=(now() at time zone 'Asia/Tokyo')::date;
begin
 perform from public.gw_slack_task_sync where tenant_id=p_tenant and lease=p_lease and lease_until>clock_timestamp() for update;
 if not found then raise exception 'lease_lost'; end if;
 perform from public.gw_slack_task_inbox where (tenant_id,workspace,channel,message_ts)=(p_tenant,p_workspace,p_channel,p_ts)
   and processed_at is null for update;
 if not found then return 0; end if;
 for item in select value from jsonb_array_elements(p_rows) loop
   select * into emp from public.gw_employees where tenant_id=p_tenant and id=(item->>'employee')::uuid and user_id is not null
     and (status='active' or (status='leaving' and (left_on is null or left_on>=date_jst)));
   if not found then continue; end if;
   insert into public.gw_slack_task_imports(tenant_id,workspace,channel,message_ts,recipient)
     values(p_tenant,p_workspace,p_channel,p_ts,item->>'recipient') on conflict do nothing;
   if not found then continue; end if;
   select id into existing from public.gw_tasks where tenant_id=p_tenant and category='Slack依頼' and assignee_id=emp.id
     and split_part(link,'?',1)=split_part(item->>'link','?',1) order by created_at limit 1;
   if existing is null then
     insert into public.gw_tasks(tenant_id,assignee_id,created_by,accepted_at,title,category,link,box_visibility)
       values(p_tenant,emp.id,emp.user_id,clock_timestamp(),left(item->>'title',200),'Slack依頼',item->>'link','shared') returning id into existing;
     perform public.gw_work_note(p_tenant,emp.id,'Slackから「'||left(item->>'title',200)||'」が届きました','work-import:'||existing); added:=added+1;
   end if;
   update public.gw_slack_task_imports set task_id=existing where
     (tenant_id,workspace,channel,message_ts,recipient)=(p_tenant,p_workspace,p_channel,p_ts,item->>'recipient');
 end loop;
 update public.gw_slack_task_inbox set processed_at=clock_timestamp(),payload=null where
   (tenant_id,workspace,channel,message_ts)=(p_tenant,p_workspace,p_channel,p_ts);
 update public.gw_slack_task_sync set lease_until=clock_timestamp()+interval '2 minutes' where tenant_id=p_tenant and lease=p_lease;
 return added;
end $$;
revoke all on function public.gw_work_sync_claim(uuid,uuid),public.gw_work_import(uuid,uuid,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.gw_work_sync_claim(uuid,uuid),public.gw_work_import(uuid,uuid,text,text,text,jsonb) to service_role;
create index gw_slack_work_task on public.gw_slack_task_imports(task_id);
notify pgrst,'reload schema';

alter table public.gw_week_goals
  add column issue text,
  add column completion_condition text,
  add column reviewer_id uuid references public.gw_employees(id) on delete set null;

alter table public.gw_tasks add column slack_message_key text unique;

create policy gw_week_goals_publish_gate on public.gw_week_goals
  as restrictive for select to authenticated
  using (status = 'active' or public.gw_is_hr(tenant_id) or public.gw_has_role(tenant_id, 'manager'));

create policy gw_manual_day_plans_publish_gate on public.gw_day_plans
  as restrictive for select to authenticated
  using (source <> 'manual' or public.gw_is_hr(tenant_id) or public.gw_has_role(tenant_id, 'manager')
    or exists (
      select 1 from public.gw_week_goals as goal
      where goal.tenant_id = gw_day_plans.tenant_id and goal.employee_id = gw_day_plans.employee_id
        and goal.week_start = gw_day_plans.week_start and goal.status = 'active'
    ));

-- Serialize edits to the same assignee's daily list. The server passes its
-- authenticated employee ID and the caller cannot set the work date.
create function public.gw_set_task_today(
  p_tenant_id uuid, p_employee_id uuid, p_task_id uuid, p_selected boolean
) returns text
language plpgsql security invoker set search_path = '' as $$
declare
  v_today date := (pg_catalog.now() at time zone 'Asia/Tokyo')::date;
  v_task public.gw_tasks%rowtype;
  v_count integer;
  v_rank integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_tenant_id::text || '/' || p_employee_id::text || '/' || v_today::text, 0));

  select * into v_task from public.gw_tasks
    where id = p_task_id and tenant_id = p_tenant_id and assignee_id = p_employee_id
    for update;
  if not found or v_task.is_template or v_task.status not in ('todo', 'doing') then
    return 'not_found';
  end if;

  if not p_selected then
    if v_task.focus_date is distinct from v_today then return 'unchanged'; end if;
    if v_task.focus_for is distinct from p_employee_id then return 'assigned'; end if;
    update public.gw_tasks set focus_date = null, focus_for = null,
      focus_rank = null, updated_at = pg_catalog.now() where id = p_task_id;
    return 'removed';
  end if;

  if v_task.focus_date = v_today then return 'unchanged'; end if;
  if v_task.focus_date is not null then return 'scheduled'; end if;

  select count(*), coalesce(max(focus_rank), 0) + 1 into v_count, v_rank
    from public.gw_tasks
    where tenant_id = p_tenant_id and assignee_id = p_employee_id and focus_date = v_today
      and not is_template and status <> 'cancelled';
  if v_count >= 3 then return 'full'; end if;

  update public.gw_tasks set focus_date = v_today, focus_for = p_employee_id,
    focus_rank = v_rank, updated_at = pg_catalog.now() where id = p_task_id;
  return 'selected';
end;
$$;

revoke all on function public.gw_set_task_today(uuid, uuid, uuid, boolean) from public, anon, authenticated;
grant execute on function public.gw_set_task_today(uuid, uuid, uuid, boolean) to service_role;
notify pgrst, 'reload schema';

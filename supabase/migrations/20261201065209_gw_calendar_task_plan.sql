-- タスクの実施枠。既存の due_on は期限として保持し、既存行は未予定のまま。
alter table public.gw_tasks
  add column planned_starts_at timestamptz,
  add column planned_ends_at timestamptz,
  add column calendar_visibility text,
  add constraint gw_tasks_calendar_plan_check check (
    (planned_starts_at is null and planned_ends_at is null and calendar_visibility is null)
    or (
      planned_starts_at is not null and planned_ends_at is not null and calendar_visibility is not null
      and planned_ends_at > planned_starts_at
      and calendar_visibility in ('private', 'busy', 'shared')
    )
  );

create index gw_tasks_calendar_plan_idx on public.gw_tasks (tenant_id, assignee_id, planned_starts_at)
  where planned_starts_at is not null;

notify pgrst, 'reload schema';

-- Optional planned output on tasks. Reads remain compatible before migration.
begin;
alter table public.gw_tasks
  add column if not exists planned_quantity numeric check (planned_quantity between 0 and 1000000000),
  add column if not exists planned_quantity_unit text check (char_length(planned_quantity_unit) <= 10);
commit;

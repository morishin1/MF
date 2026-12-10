import { PGlite } from "@electric-sql/pglite";
import { readFile } from "node:fs/promises";
export const calendarBase = `
 create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth;
 create function auth.uid() returns uuid language sql as 'select nullif(current_setting(''test.user'',true),'''')::uuid';
 create table tenants(id uuid primary key);
 create table gw_employees(id uuid primary key, tenant_id uuid references tenants, user_id uuid, display_name text, status text, left_on date);
 create function gw_employee_id(uuid) returns uuid language sql as 'select id from public.gw_employees where tenant_id=$1 and user_id=auth.uid()';
 create table gw_tasks(id uuid primary key default gen_random_uuid(), tenant_id uuid, assignee_id uuid, created_by uuid,
  title text, category text, due_on date, status text default 'todo', updated_at timestamptz default now(),
  is_template boolean default false, template_id uuid, occ_key text, focus_date date, focus_rank integer, accepted_at timestamptz,
  done_condition text, purpose text, planned_starts_at timestamptz, planned_ends_at timestamptz, calendar_visibility text);
 create table gw_task_events(tenant_id uuid,task_id uuid,kind text,actor_id uuid,actor_name text,detail jsonb);
 create table gw_calendar_events(tenant_id uuid,employee_id uuid,starts_at timestamptz,ends_at timestamptz);
 grant usage on schema auth to authenticated,service_role;
 grant all on all tables in schema public to service_role;
 grant select, update, insert on gw_tasks to authenticated; grant select on gw_employees to authenticated;
`;
export async function calendarFixture(){
const db=new PGlite();
const sql=await readFile(new URL("../../supabase/migrations/20261203032319_calendar_team_handoffs.sql",import.meta.url),"utf8");
await db.exec(calendarBase);
await db.exec(sql);
return db;
}

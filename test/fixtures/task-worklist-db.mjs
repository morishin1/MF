import { readFile } from "node:fs/promises";
import { calendarFixture } from "./calendar-work-db.mjs";
export const workBase = `
  alter table gw_tasks add body text, add link text, add completed_at timestamptz, add created_at timestamptz default clock_timestamp();
  alter table gw_calendar_events add title text,add category text,add source text,add visibility text;
  create table gw_notifications(tenant_id uuid,employee_id uuid,kind text,title text,link text,dedupe_key text,unique(employee_id,dedupe_key));
  create table tc_nippo(id uuid primary key default gen_random_uuid(),user_id uuid not null,user_name text not null,work_date date not null,
    work_items jsonb,submitted_at timestamptz default now(),updated_at timestamptz default now(),unique(user_id,work_date));
  grant all on gw_notifications,tc_nippo to service_role;
 `;
export async function workFixture(){
 const db=await calendarFixture();
 await db.exec(workBase);
 await db.exec(await readFile(new URL("../../supabase/migrations/20261204090000_task_worklist.sql",import.meta.url),"utf8"));
 return db;
}

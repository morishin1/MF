// GET /api/schedule/team — 同じ会社の在籍者へ、共有された業務予定だけを返す。
// 時刻のみ共有の行は件名・場所・分類を伏せる。本文、私用、自動生成予定は返さない。

import { json, methodNotAllowed } from "../../lib/http.js";
import { requireUser } from "../../lib/auth.js";
import { gwContext } from "../../lib/gw.js";
import { plannedTasks } from "../../lib/calendar-work.js";
import { admin } from "../../lib/supabase.js";

// 週を送るたびに叩かれる。1週間ぶんとして十分な上限
const LIMIT = 600;

export default async function handler(req, res) {
  if (req.method !== "GET") return methodNotAllowed(res, ["GET"]);

  const user = await requireUser(req, res);
  if (!user) return;

  const ctx = await gwContext(user.id);
  if (!ctx.tenantId) return json(res, 403, { error: "no_membership" });
  // 名簿に載っている人だけ。顧問先ロールのユーザーには誰の予定も見せない
  if (!ctx.employee) {
    return json(res, 403, { error: "not_enrolled", hint: "社員名簿に登録されていません。管理者に登録を依頼してください" });
  }

  const q = new URL(req.url, "http://localhost").searchParams;
  const from = q.get("from");
  const to = q.get("to");
  if (!from || !to) return json(res, 400, { error: "invalid_query", required: ["from", "to"] });

  const sb = admin();

  const { data, error } = await sb
    .from("gw_calendar_events")
    .select("id, employee_id, title, location, category, all_day, starts_at, ends_at, visibility")
    .eq("tenant_id", ctx.tenantId)
    .eq("source", "self")                   // 休暇・予約の自動生成は会社の業務予定に含めない
    .neq("category", "private")
    .in("visibility", ["shared", "busy"])
    .gte("starts_at", from).lt("starts_at", to)
    .order("starts_at")
    .limit(LIMIT);
  if (error) return json(res, 500, { error: "db_query_failed", detail: error.message });

  const rows = data || [];

  // 全員の予定表として使うため、予定の無い在籍社員も返す（未入力を判別する）。
  // 認証・tenant・社員名簿チェックは上で済ませている。
  const { data: emps, error: empError } = await sb
    .from("gw_employees")
    .select("id, display_name, department, status")
    .eq("tenant_id", ctx.tenantId)
    .in("status", ["active", "invited"])
    .order("display_name")
    .limit(300);
  if (empError) return json(res, 500, { error: "employees_query_failed", detail: empError.message });
  const people = new Map();
  for (const e of emps || []) {
    people.set(e.id, { id: e.id, name: e.display_name, department: e.department || null });
  }

  const events = rows
    .filter((r) => people.has(r.employee_id) && r.category !== "private" && ["shared", "busy"].includes(r.visibility))
    .map((r) => strip(r, people.get(r.employee_id)));
  let taskState;
  let truncated = rows.length >= LIMIT;
  if (q.get("work") === "1") {
    const planned = await plannedTasks(sb, ctx.tenantId, { from, to, publicOnly: true, limit: LIMIT + 1 });
    taskState = planned.error ? "unavailable" : "available";
    const tasks = planned.data || [];
    truncated ||= tasks.length > LIMIT;
    for (const task of tasks.slice(0, LIMIT)) {
      const person = people.get(task.assignee_id);
      if (!person || !["shared", "busy"].includes(task.calendar_visibility)) continue;
      events.push(strip({
        id: task.id, employee_id: task.assignee_id,
        starts_at: task.planned_starts_at, ends_at: task.planned_ends_at,
        title: task.title, category: task.category, visibility: task.calendar_visibility,
      }, person));
    }
  }
  return json(res, 200, { events, people: [...people.values()], truncated, ...(taskState && { plannedTasksState: taskState }) });
}

/** 社員に必要な業務情報だけを明示的に返し、本文・メモは含めない */
function strip(r, person) {
  const base = {
    id: r.id,
    employeeId: r.employee_id,
    name: person.name,
    department: person.department,
    allDay: Boolean(r.all_day),
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    visibility: r.visibility,
  };
  if (r.visibility === "busy") return { ...base, title: "予定あり", location: null, category: null };
  return { ...base, title: r.title, location: r.location || null, category: r.category };
}

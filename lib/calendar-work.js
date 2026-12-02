import { readCalendarQuantity } from "./calendar-quantity.js";

export const CALENDAR_VISIBILITIES = ["private", "busy", "shared"];
export const UUID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

const PLAN_FIELDS = "id, assignee_id, title, category, status, due_on, completed_at, planned_starts_at, planned_ends_at, calendar_visibility";
const OWNER_FIELDS = PLAN_FIELDS + ", body, created_by, updated_at, accepted_at";

export function normalizeCalendarPlan(plan) {
  if (plan === null) return { planned_starts_at: null, planned_ends_at: null, calendar_visibility: null };
  const start = Date.parse(plan?.startsAt);
  const end = Date.parse(plan?.endsAt);
  const visibility = plan?.visibility;
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 366 * 86400000 ||
      !CALENDAR_VISIBILITIES.includes(visibility)) return null;
  return { planned_starts_at: new Date(start).toISOString(), planned_ends_at: new Date(end).toISOString(), calendar_visibility: visibility };
}

export async function plannedTasks(client, tenantId, { from, to, employeeId, publicOnly = false, limit = 101 }) {
  const read = columns => {
    let query = client.from("gw_tasks")
      .select(columns)
      .eq("tenant_id", tenantId)
      .eq("is_template", false)
      .in("status", ["todo", "doing", "done"])
      .lt("planned_starts_at", to)
      .gt("planned_ends_at", from);
    if (employeeId) query = query.eq("assignee_id", employeeId);
    if (publicOnly) query = query.in("calendar_visibility", ["busy", "shared"]);
    return query.order("planned_starts_at").limit(limit);
  };
  return readCalendarQuantity(read, publicOnly ? PLAN_FIELDS : OWNER_FIELDS);
}

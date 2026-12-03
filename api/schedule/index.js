// GET    /api/schedule?from=&to=   … その期間の自分の予定をまとめて返す
//          ・社内カレンダー（自分で入れた予定）
//          ・自分のスペース予約
//          ・自分のタスクの期限
// POST   /api/schedule             … 予定を作る
// POST   /api/schedule {action:"batch_create",events:[…]} … 1〜30件を一括作成
// PATCH  /api/schedule {id, ...}   … 予定を直す
// DELETE /api/schedule?id=…        … 予定を消す
// POST   /api/schedule {action:"push"|"unpush", id}
//                                  … その予定を本人の Google カレンダーへ入れる／取り消す
//
// 1画面ぶんを1回の呼び出しで返しているのは、週を送るたびに3本叩くと
// 表示が3段階でガタつくため。取得元が増えてもここで吸収する。
//
// この API が返すのは、いつでも「自分の予定」だけ。
// 誰の分かを指定する口は用意していない。
// 人の予定を見るのは api/schedule/team.js が別に受け持つ。
// あちらは visibility が private でない行だけを、しかも中身を削って返す。
// 同じ入口にすると、うっかり全項目を返してしまう余地が残る（044）。

import { previewUsesLiveCalendar } from "../../lib/calendar-handoff-guard.js";
import { json, readJson, methodNotAllowed } from "../../lib/http.js";
import { requireUser } from "../../lib/auth.js";
import { gwContext } from "../../lib/gw.js";
import { userClient, admin } from "../../lib/supabase.js";
import { fetchExternalEvents, pushEvent, unpushEvent, linkStatus } from "../../lib/google-link.js";
import { CALENDAR_VISIBILITIES, plannedTasks } from "../../lib/calendar-work.js";
import { prepareCalendarBatch } from "../../lib/schedule-batch.js";
import {
  CALENDAR_QUANTITY_COLUMNS, readCalendarQuantity, normalizeCalendarQuantity,
  isCalendarQuantityMissing, hasCalendarQuantity, withoutCalendarQuantity,
} from "../../lib/calendar-quantity.js";

const FIELDS =
  "id, title, body, location, category, all_day, starts_at, ends_at, created_at, " +
  "visibility, source, gcal_event_id, gcal_synced_at, updated_at";

// 予定表は業務専用。私用・非公開の予定は新規登録させない。
const CATEGORIES = ["work", "meeting", "visit", "other"];
// private=自分だけ（既定） / busy=時間だけ / shared=件名と場所まで
// 社内の仕事の予定は全員に件名・時刻・場所を共有する（メモは非公開）。

export default async function handler(req, res) {
  const user = await requireUser(req, res);
  if (!user) return;

  const ctx = await gwContext(user.id);
  if (!ctx.tenantId) return json(res, 403, { error: "no_membership" });
  if (!ctx.employee) {
    return json(res, 403, { error: "not_enrolled", hint: "社員名簿に登録されていません。管理者に登録を依頼してください" });
  }

  if (req.method === "GET") {
    if (new URL(req.url, "http://localhost").searchParams.get("view") === "home") return homeEvents(req, res, ctx);
    return list(req, res, ctx, user.id);
  }
  if (req.method === "POST") {
    const body = await readJson(req);
    if (body?.action === "batch_create") return createBatch(req, res, ctx, body.events);
    if (body?.action === "bulk_work_status") return bulkWorkStatus(req, res, ctx, body);
    // 書き出しは作成と同じ口にした。押すたびに別のURLを覚える必要がない
    if (body?.action === "push" || body?.action === "unpush") {
      return syncOne(req, res, ctx, body);
    }
    return create(req, res, ctx, body);
  }
  if (req.method === "PATCH") return update(req, res, ctx);
  if (req.method === "DELETE") return remove(req, res, ctx);
  return methodNotAllowed(res, ["GET", "POST", "PATCH", "DELETE"]);
}

// ホームの「自分の予定」は、本人の手入力の業務予定のみ。
// Google予定・スペース予約・タスクは混ぜない（既存の GET 一覧を壊さず軽量に返す）。
async function homeEvents(req, res, ctx) {
  const q = new URL(req.url, "http://localhost").searchParams;
  const from = q.get("from"), to = q.get("to");
  const start = Date.parse(from || ""), end = Date.parse(to || "");
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 190 * 86400000) {
    return json(res, 400, { error: "invalid_range", hint: "予定の取得期間を確認してください" });
  }
  const { data, error } = await userClient(req)
    .from("gw_calendar_events")
    .select("id,title,category,all_day,starts_at,ends_at,source,work_status,completed_at")
    .eq("tenant_id", ctx.tenantId)
    .eq("employee_id", ctx.employee.id)
    .eq("source", "self")
    .gte("starts_at", new Date(start).toISOString())
    .lt("starts_at", new Date(end).toISOString())
    .order("starts_at", { ascending: true })
    .limit(501);
  if (error) {
    console.error("[schedule/home] 自分の業務予定の取得に失敗", error.code || "unknown");
    return json(res, 503, { error: "home_schedule_unavailable", hint: "業務予定を取得できませんでした" });
  }
  return json(res, 200, { items: (data || []).slice(0, 500), truncated: (data || []).length > 500 });
}

// 一括更新は本人が登録した予定だけ。フォームのチェック自体はDBを書き換えない。
// 操作回数を抑えるため、50件まで1回のUPDATEにまとめる。
async function bulkWorkStatus(req, res, ctx, body) {
  const status = body?.status;
  if (!["todo", "doing", "done"].includes(status)) {
    return json(res, 400, { error: "invalid_status" });
  }
  if (!Array.isArray(body.ids) || !body.ids.length || body.ids.length > 50 ||
      body.ids.some(id => typeof id !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) {
    return json(res, 400, { error: "invalid_ids", hint: "一度に更新できる予定は50件までです" });
  }
  const ids = [...new Set(body.ids)];
  const sb = userClient(req);
  const own = () => sb.from("gw_calendar_events")
    .select("id")
    .eq("tenant_id", ctx.tenantId)
    .eq("employee_id", ctx.employee.id)
    .eq("source", "self")
    .in("id", ids);
  const existing = await own();
  if (existing.error) return json(res, 503, { error: "schedule_read_failed", hint: "予定を確認できませんでした" });
  if ((existing.data || []).length !== ids.length) {
    return json(res, 403, { error: "not_own_schedule", hint: "自分で登録した予定だけ変更できます" });
  }
  const now = new Date().toISOString();
  const { data, error } = await sb.from("gw_calendar_events")
    .update({ work_status: status, completed_at: status === "done" ? now : null, updated_at: now })
    .eq("tenant_id", ctx.tenantId)
    .eq("employee_id", ctx.employee.id)
    .eq("source", "self")
    .in("id", ids)
    .select("id,work_status,completed_at");
  if (error) return json(res, 503, { error: "schedule_update_failed", hint: "予定を更新できませんでした" });
  if ((data || []).length !== ids.length) {
    return json(res, 409, { error: "partial_update", hint: "更新できなかった予定があります。一覧を更新して確認してください" });
  }
  return json(res, 200, { ok: true, count: data.length, items: data });
}

// ---- 一覧 -------------------------------------------------------------------
async function list(req, res, ctx, userId) {
  const q = new URL(req.url, "http://localhost").searchParams;
  const from = q.get("from");
  const to = q.get("to");
  if (!from || !to) return json(res, 400, { error: "invalid_query", required: ["from", "to"] });

  const sb = userClient(req);
  const work = q.get("work") === "1";

  // どれも空振り（未適用の環境、連携なし）でも画面は出したいので
  // 個別に握りつぶし、取れたものだけ返す
  const [calendar, bookings, tasks, external, planned] = await Promise.all([
    readCalendarQuantity(columns => sb.from("gw_calendar_events")
      .select(columns)
      .eq("tenant_id", ctx.tenantId).eq("employee_id", ctx.employee.id)
      .gte("starts_at", from).lt("starts_at", to)
      .order("starts_at").limit(500), work ? FIELDS + ", work_status, completed_at" : FIELDS),

    sb.from("gw_bookings")
      .select("id, title, starts_at, ends_at, status, space:gw_spaces(code, name)")
      .eq("employee_id", ctx.employee.id)
      .in("status", ["pending", "approved"])
      .gte("starts_at", from).lt("starts_at", to)
      .order("starts_at").limit(200)
      .then((r) => r.data || [], () => []),

    sb.from("gw_tasks")
      .select("id, title, due_on, priority, status, category")
      .eq("assignee_id", ctx.employee.id)
      .in("status", ["todo", "doing"])
      .gte("due_on", from.slice(0, 10)).lte("due_on", to.slice(0, 10))
      .order("due_on").limit(200)
      .then((r) => r.data || [], () => []),

    // 本人が連携していれば、その人の Google カレンダーも一緒に取る。
    // 連携が切れていても error を添えて返すだけで、画面は出す
    fetchExternalEvents(ctx.employee.id, { from, to }),
    work ? plannedTasks(sb, ctx.tenantId, { from, to, employeeId: ctx.employee.id, limit: 301 }) : null,
  ]);

  return json(res, 200, {
    events: calendar.error ? null : calendar.data || [],
    eventsStatus: calendar.error ? "unavailable" : "available",
    quantityAvailable: calendar.quantityAvailable,
    bookings, tasks, external, googleLink: await linkStatus(ctx.employee.id),
    ...(work ? {
      plannedTasks: (planned?.data || []).slice(0, 300).map(({ created_by, ...item }) => ({
        ...item, byMe: created_by === userId,
      })),
      taskQuantityAvailable: planned?.quantityAvailable === true,
      plannedTasksState: planned?.error ? "unavailable" : planned?.data?.length > 300 ? "incomplete" : "available",
    } : {}),
  });
}

// ---- 作成・更新・削除 -------------------------------------------------------
async function create(req, res, ctx, body) {
  const row = normalize(body);
  if (row.error) return json(res, 400, row);
  const write = await quantityWrite(req, ctx, [row.value]);
  if (write.error) return json(res, 503, write.error);

  const { data, error } = await userClient(req)
    .from("gw_calendar_events")
    .insert({ ...write.rows[0], tenant_id: ctx.tenantId, employee_id: ctx.employee.id })
    .select(write.fields)
    .single();
  if (isCalendarQuantityMissing(error)) return json(res, 503, quantityUnavailable());
  if (error) return json(res, error.code === "42501" ? 403 : 500, { error: "db_insert_failed", detail: error.message });

  // 「入れたらそのまま Google にも」を1操作で済ませる
  let google = null;
  if (body?.pushToGoogle) google = await pushAndRecord(ctx, data);
  return json(res, 200, { event: data, google, quantityAvailable: write.quantityAvailable });
}

// まとめて登録：1回のINSERTで全件登録（途中まで保存・再実行による重複を避ける）。
async function createBatch(req, res, ctx, events) {
  const parsed = prepareCalendarBatch(events, normalize);
  if (parsed.error) return json(res, 400, parsed);
  const write = await quantityWrite(req, ctx, parsed.rows);
  if (write.error) return json(res, 503, write.error);
  // テナントと社員はリクエストを信用せず、ログイン中の本人に固定する。
  const rows = write.rows.map((row) => ({ ...row, tenant_id: ctx.tenantId, employee_id: ctx.employee.id }));
  // Keep a single mutating request. A failed write is never retried without quantities.
  const FIELDS = write.fields;
  const { data, error } = await userClient(req).from("gw_calendar_events")
    .insert(rows).select(FIELDS);
  if (isCalendarQuantityMissing(error)) return json(res, 503, quantityUnavailable());
  if (error) return json(res, error.code === "42501" ? 403 : 500, {
    error: "batch_insert_failed", hint: "予定を一括保存できませんでした。内容を確認して再度お試しください",
  });
  return json(res, 200, { ok: true, count: data?.length || rows.length, events: data || [], quantityAvailable: write.quantityAvailable });
}

async function update(req, res, ctx) {
  const body = await readJson(req);
  if (!body?.id) return json(res, 400, { error: "invalid_body", required: ["id"] });
  const row = normalize(body, { partial: true });
  if (row.error) return json(res, 400, row);

  // 承認から自動でできた予定は、予定表からは直させない。
  // 直せてしまうと、申請は休みなのに予定表では出社、という食い違いが起きる。
  // 直すのは申請のほうで、予定表はその結果を映すだけ
  const auto = await autoSource(req, ctx, body.id);
  if (auto) return json(res, 409, { error: "auto_event", hint: auto });
  const write = await quantityWrite(req, ctx, [row.value]);
  if (write.error) return json(res, 503, write.error);

  let query = userClient(req).from("gw_calendar_events")
    .update({ ...write.rows[0], updated_at: new Date().toISOString() })
    .eq("id", body.id)
    .eq("tenant_id", ctx.tenantId)
    .eq("employee_id", ctx.employee.id);
  if (body.moveOnly) {
    if (previewUsesLiveCalendar()) return json(res,403,{error:"preview_readonly",hint:"このプレビューでは日時を変更できません。"});
    if (!Number.isFinite(Date.parse(body.expectedUpdatedAt))) return json(res,400,{error:"version_required"});
    query = query.eq("source","self").neq("work_status","done");
  }
  if (body.expectedUpdatedAt) query = query.eq("updated_at", body.expectedUpdatedAt);
  const { data, error } = await query.select(write.fields).maybeSingle();
  if (isCalendarQuantityMissing(error)) return json(res, 503, quantityUnavailable());
  if (error) return json(res, error.code === "42501" ? 403 : 500, { error: "db_update_failed", detail: error.message });
  if (!data) return body.expectedUpdatedAt
    ? json(res, 409, { error: "event_changed", hint: "予定が変更されました。画面を開き直してください" })
    : json(res, 404, { error: "event_not_found" });

  // 既に書き出してある予定を直したら、向こうも合わせる。
  // ここを手動にすると、社内とGoogleで中身が違う状態が静かに残る
  let google = null;
  const googleFieldsChanged = ["title", "body", "location", "category", "allDay", "startsAt", "endsAt"].some(key => body[key] !== undefined);
  // Plan-only numbers stay internal and do not trigger a new external calendar write.
  if ((data.gcal_event_id && googleFieldsChanged) || body.pushToGoogle) google = await pushAndRecord(ctx, data);
  return json(res, 200, { event: data, google, quantityAvailable: write.quantityAvailable });
}

async function remove(req, res, ctx) {
  const id = new URL(req.url, "http://localhost").searchParams.get("id");
  if (!id) return json(res, 400, { error: "invalid_query", required: ["id"] });

  const auto = await autoSource(req, ctx, id);
  if (auto) return json(res, 409, { error: "auto_event", hint: auto });

  // 消す前に、Google 側にも書き出してあるかを見ておく。
  // 先に消すと id が分からなくなり、向こうに幽霊が残る
  const { data: before } = await userClient(req)
    .from("gw_calendar_events").select("gcal_event_id")
    .eq("id", id).eq("tenant_id", ctx.tenantId).maybeSingle();

  const { data, error } = await userClient(req)
    .from("gw_calendar_events")
    .delete()
    .eq("id", id)
    .eq("tenant_id", ctx.tenantId)
    .select("id")
    .maybeSingle();
  if (error) return json(res, error.code === "42501" ? 403 : 500, { error: "db_delete_failed", detail: error.message });
  if (!data) return json(res, 404, { error: "event_not_found" });

  // 向こうの削除に失敗しても、社内の削除はもう済んでいる。
  // 消し損ねたことだけ伝えて、操作自体は成功として返す
  let google = null;
  if (before?.gcal_event_id) google = await unpushEvent(ctx.employee.id, before.gcal_event_id);
  return json(res, 200, { ok: true, id, google });
}

// ---- Google カレンダーへの書き出し ------------------------------------------
async function syncOne(req, res, ctx, body) {
  if (!body?.id) return json(res, 400, { error: "invalid_body", required: ["id"] });

  // RLS を通す読み取り。他人の予定を書き出せないようにするのはここ
  const sb = userClient(req);
  const selected = await readCalendarQuantity(columns => sb.from("gw_calendar_events").select(columns)
    .eq("id", body.id).eq("tenant_id", ctx.tenantId).eq("employee_id", ctx.employee.id).maybeSingle(), FIELDS);
  if (selected.error) return json(res, 503, { error: "calendar_read_unavailable" });
  const ev = selected.data;
  if (!ev) return json(res, 404, { error: "event_not_found" });

  if (body.action === "unpush") {
    const r = await unpushEvent(ctx.employee.id, ev.gcal_event_id);
    if (!r.ok) return json(res, 502, { error: r.reason, hint: r.hint, detail: r.detail });
    await stamp(ev.id, { gcal_event_id: null, gcal_synced_at: null });
    return json(res, 200, { ok: true, quantityAvailable: selected.quantityAvailable, event: { ...ev, gcal_event_id: null, gcal_synced_at: null } });
  }

  const google = await pushAndRecord(ctx, ev);
  if (!google.ok) return json(res, 502, { error: google.reason, hint: google.hint, detail: google.detail });
  return json(res, 200, {
    ok: true, google, quantityAvailable: selected.quantityAvailable,
    event: { ...ev, gcal_event_id: google.gcalEventId, gcal_synced_at: google.syncedAt },
  });
}

/** 書き出して、向こうの id を控える。控えないと2回目で2件になる */
async function pushAndRecord(ctx, ev) {
  const r = await pushEvent(ctx.employee.id, {
    title: ev.title, body: ev.body, location: ev.location, category: ev.category,
    allDay: ev.all_day, startsAt: ev.starts_at, endsAt: ev.ends_at,
    gcal_event_id: ev.gcal_event_id,
  });
  if (!r.ok) return r;

  const syncedAt = new Date().toISOString();
  await stamp(ev.id, { gcal_event_id: r.gcalEventId, gcal_synced_at: syncedAt });
  return { ...r, syncedAt };
}

// 書き出しの控えは service_role で書く。
// 本人が編集できる列にしてしまうと、向こうの id を書き換えて
// 他人の予定を上書きさせられる余地ができる
async function stamp(id, patch) {
  try {
    await admin().from("gw_calendar_events").update(patch).eq("id", id);
  } catch (e) {
    console.error("[schedule] gcal 控えの保存に失敗:", e?.message || e);
  }
}

function normalize(body, { partial = false } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "invalid_body" };
  const v = {};
  const has = (k) => body[k] !== undefined;

  if (!partial || has("title")) {
    const title = String(body.title ?? "").trim();
    if (!title) return { error: "invalid_body", hint: "件名を入力してください" };
    v.title = title.slice(0, 200);
  }
  if (has("body")) v.body = body.body ? String(body.body).slice(0, 2000) : null;
  if (has("location")) v.location = body.location ? String(body.location).slice(0, 200) : null;
  if (has("allDay")) v.all_day = !!body.allDay;

  if (has("category")) {
    if (!CATEGORIES.includes(body.category)) return { error: "invalid_category", detail: CATEGORIES.join(", ") };
    v.category = body.category;
  }

  // 日時や件名だけの編集で、既存の公開範囲を変更しない。
  if (has("visibility")) {
    if (!CALENDAR_VISIBILITIES.includes(body.visibility)) {
      return { error: "invalid_visibility", hint: "公開範囲を確認してください" };
    }
    v.visibility = body.visibility;
  } else if (!partial) {
    v.visibility = "shared";
  }

  if (!partial || has("startsAt") || has("endsAt")) {
    const s = new Date(body.startsAt);
    const e = new Date(body.endsAt);
    if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) {
      return { error: "invalid_time", hint: "日時の形式が正しくありません" };
    }
    if (e < s) return { error: "invalid_time", hint: "終了は開始より後にしてください" };
    // 1件が長すぎるのは入力ミスのほうが多い。年をまたぐ帯は弾く
    if (e - s > 366 * 86400000) return { error: "too_long", hint: "1件で1年を超える予定は入れられません" };
    v.starts_at = s.toISOString();
    v.ends_at = e.toISOString();
  }
  const quantity = normalizeCalendarQuantity(body);
  if (quantity.error) return quantity;
  return { value: { ...v, ...quantity.value } };
}

const quantityUnavailable = () => ({ error: "calendar_quantity_unavailable", quantityAvailable: false,
  hint: "カレンダーの数字保存はまだ利用できません。入力を残して管理者へ確認してください" });

async function quantityWrite(req, ctx, rows) {
  const sb = userClient(req);
  const capability = await readCalendarQuantity(columns => sb.from("gw_calendar_events").select(columns)
    .eq("tenant_id", ctx.tenantId).eq("employee_id", ctx.employee.id).limit(1), "id");
  if (capability.error) return { error: { error: "calendar_read_unavailable", quantityAvailable: false,
    hint: "予定の保存先を確認できません。入力を残して再度お試しください" } };
  if (!capability.quantityAvailable && hasCalendarQuantity(rows)) return { error: quantityUnavailable() };
  return { rows: capability.quantityAvailable ? rows : rows.map(withoutCalendarQuantity),
    quantityAvailable: capability.quantityAvailable,
    fields: capability.quantityAvailable ? `${FIELDS},${CALENDAR_QUANTITY_COLUMNS}` : FIELDS };
}

/**
 * その予定が、承認や予約から自動でできたものかを見る。
 * 自動のものなら「どこで直すのか」を返す。null なら本人の予定
 */
async function autoSource(req, ctx, id) {
  const { data } = await userClient(req)
    .from("gw_calendar_events").select("source")
    .eq("id", id).eq("tenant_id", ctx.tenantId).maybeSingle();
  const where = {
    leave: "この予定は休暇の承認から自動でできたものです。取り消すときは「申請・承認」から行ってください",
    booking: "この予定はスペース予約から自動でできたものです。変えるときは「設備・スペース予約」から行ってください",
  };
  return where[data?.source] || null;
}

// GET    /api/tasks?scope=mine|all   … やること一覧（見える範囲は RLS が決める）
//          scope=mine のときは、業務タスクだけでなく
//          「日報で決めた次にやること」と「入社手続きの提出物」も混ぜて返す。
//          あわせて requested（自分が人に頼んだ分）も返す。
//
//          ■ なぜ混ぜるのか
//            いま自分が対応すべきものが3か所に散っていると、
//            どれかを必ず見落とす。入口を1つにする。
//            入社手続きのように一時期しか使わないものに専用メニューを作らず、
//            ここに出して、終われば自然に消えるようにする。
// POST   /api/tasks                  … 作成（名簿に載っている人なら誰でも）
// PATCH  /api/tasks {id, ...}        … 更新
//          管理者・人事、頼んだ本人 … すべての項目
//          担当された人             … status のみ（他の列は無視する）
// DELETE /api/tasks?id=...           … 削除（管理者・人事、頼んだ本人）
//
// ■ メンバー同士で頼めるようにした（044）
//   タスクを作れるのが管理者だけだと、「これお願いします」が結局チャットに戻り、
//   誰が何を抱えているかが画面から消える。
//   代わりに、直せる範囲を「自分が頼んだ分」に閉じてある。
//   他人が頼んだタスクの期限や担当を書き換えられると、頼んだ側から見て
//   自分の依頼が黙って変わることになる。

import { json, readJson, methodNotAllowed } from "../../lib/http.js";
import { requireUser } from "../../lib/auth.js";
import { gwContext, canManageHr } from "../../lib/gw.js";
import { userClient, admin } from "../../lib/supabase.js";
import { notifySlack } from "../../lib/slack.js";
import { notify } from "../../lib/notify.js";
import { findProcedure } from "../../lib/onboard-kit.js";
import { normalizeCalendarPlan, CALENDAR_VISIBILITIES, UUID } from "../../lib/calendar-work.js";
import { cleanRecur, recurLabel, needsAccept, canComplete } from "../../lib/task-flow.js";

import { taskEvent } from "../../lib/task-log.js";
import { normalizeCalendarQuantity } from "../../lib/calendar-quantity.js";

import { requireHandoff, previewUsesLiveCalendar } from "../../lib/calendar-handoff-guard.js";

const PRIORITIES = ["low", "normal", "high"];
const STATUSES = ["todo", "doing", "done", "cancelled"];

const FIELDS =
  "id, tenant_id, title, body, assignee_id, escalate_to, due_on, priority, status, category, "
  + "completed_at, created_by, created_at, updated_at";
const WITH_NAMES =
  `${FIELDS}, assignee:gw_employees!gw_tasks_assignee_id_fkey(id, display_name, department)`;

// link は 066 で足した列。まだ流していない環境では無い。
// 無い列を SELECT すると、そのリクエストごと落ちて「やること」が
// 丸ごと開かなくなるので、足したほうで引いて、だめなら元の形で引き直す
const WITH_LINK = `${WITH_NAMES}, link`;

// 068（依頼 → 受諾 → 完了 と 繰り返し）で足した列。同じ理由で、外側に置く
const FLOW_FIELDS = "done_condition, accepted_at, result, "
  + "is_template, recur, template_id, occ_key";
const WITH_FLOW = `${WITH_LINK}, ${FLOW_FIELDS}`;

/**
 * 066 / 068 がまだでも開ける形で読む。
 *
 * 足したほうから順に試す。列が無い環境で無い列を SELECT すると
 * そのリクエストごと落ちて、「やること」が丸ごと開かなくなる。
 * 新しい機能が使えないのと、画面が出ないのとは、別のこと
 */
async function readTasks(build) {
  const flow = await build(WITH_FLOW);
  if (!flow.error) return flow;
  const link = await build(WITH_LINK);
  if (!link.error) return link;
  return build(WITH_NAMES);
}

/**
 * 書き換えたあとの1件を返す。068 がまだの環境でも返せるように、
 * 足した列を付けて引いて、だめなら元の形で引き直す
 */
async function writeTask(sbAdmin, id, patch, employeeId, version, unscheduled = false) {
  const run = (cols) => {
    let query = sbAdmin.from("gw_tasks").update(patch).eq("id", id).eq("assignee_id",employeeId);
    if (version) query = query.eq("updated_at", version);
    if (unscheduled) query = query.is("planned_starts_at", null)
      .eq("is_template", false).in("status", ["todo", "doing"]);
    return query.select(cols).maybeSingle();
  };
  const flow = await run(`${FIELDS}, ${FLOW_FIELDS}`);
  if (!flow.error) return flow;
  return run(FIELDS);
}

const taskConflict = res => json(res,409,{error:"task_changed",hint:"別の変更があります。一覧を読み直してください。"});
const previewReadOnly = res => json(res,403,{error:"preview_readonly",hint:"このプレビューでは本番タスクの更新・削除はできません。"});

export default async function handler(req, res) {
  const user = await requireUser(req, res);
  if (!user) return;

  const ctx = await gwContext(user.id);
  if (!ctx.tenantId) return json(res, 403, { error: "no_membership" });

  const sb = userClient(req);

  if (req.method === "GET") {
    const params = new URL(req.url, "http://localhost").searchParams;
    const scope = params.get("scope") || "all";

    if (scope === "members") {
      res.setHeader("Cache-Control","private, no-store");
      if (!ctx.employee?.id) return json(res,403,{error:"employee_required"});
      const offset = Number(params.get("offset") || 0);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset > Number.MAX_SAFE_INTEGER-100) {
        return json(res,400,{error:"invalid_offset"});
      }
      // Use the caller's RLS policies for tasks and the employee directory.
      const person = params.get("assigneeId");
      if (person && !UUID.test(person)) return json(res,400,{error:"invalid_assignee"});
      let query = sb.from("gw_tasks")
        .select("id,title,status,due_on,created_by,updated_at,planned_starts_at,assignee:gw_employees!gw_tasks_assignee_id_fkey!inner(id,display_name)")
        .eq("tenant_id",ctx.tenantId).eq("assignee.tenant_id",ctx.tenantId).in("assignee.status",["active","leaving"])
        .neq("assignee_id",ctx.employee.id).eq("is_template",false).in("status",["todo","doing"])
        .or("category.is.null,category.neq.private")
        .or("and(planned_starts_at.is.null,or(box_visibility.is.null,box_visibility.eq.shared)),and(planned_starts_at.not.is.null,calendar_visibility.eq.shared))");
      if (person) query = query.eq("assignee_id",person);
      const {data,error} = await query.order("assignee_id").order("due_on",{ascending:true,nullsFirst:false}).order("id")
        .range(offset,offset+100);
      if (error) return json(res,500,{error:"tasks_unavailable",hint:"メンバーのタスクを取得できませんでした。"});
      const tasks = data.slice(0,100).map(({created_by,...task}) => ({
        ...task, canEdit:canManageHr(ctx) || created_by===user.id,
      }));
      return json(res,200,{tasks,more:data.length>100});
    }

    if (scope === "mine" && !ctx.employee) {
      return json(res, 200, { tasks: [], requested: [], canManage: canManageHr(ctx) });
    }
    const { data, error } = await readTasks((cols) => {
      let q = sb.from("gw_tasks").select(cols).eq("tenant_id", ctx.tenantId);
      // 自分の担当だけに絞る。RLS は「関係するもの」まで見せるので、ここで更に絞る
      if (scope === "mine") q = q.eq("assignee_id", ctx.employee.id);
      return q
        .order("status", { ascending: true })
        .order("due_on", { ascending: true, nullsFirst: false })
        .limit(300);
    });
    if (error) return json(res, 500, { error: "db_query_failed", detail: error.message });

    // 自分が人に頼んだ分。自分の担当分とは別の箱で返す。
    // 混ぜると「自分がやること」と「相手を待っていること」が同じ列に並び、
    // 一覧を見ても自分の手番かどうか分からなくなる
    let requested = [];
    if (scope === "mine" && ctx.employee) {
      // 終わったものは2週間で落とす。そうしないと、頼めば頼むほど
      // 自分の画面が過去の依頼で埋まっていく
      const cutoff = new Date(Date.now() - 14 * 86400000).toISOString();
      const { data: mine } = await readTasks((cols) => sb
        .from("gw_tasks").select(cols)
        .eq("tenant_id", ctx.tenantId)
        .eq("created_by", user.id)
        .neq("assignee_id", ctx.employee.id)
        .or(`status.in.(todo,doing),completed_at.gte.${cutoff}`)
        .order("status", { ascending: true })
        .order("due_on", { ascending: true, nullsFirst: false })
        .limit(200));
      requested = mine || [];
    }

    // 繰り返しの「元」は、やる仕事ではない。一覧から外す。
    // 混ぜると、毎日の繰り返し1本で一覧の先頭が埋まる
    const rows = (data || []).filter((t) => !t.is_template);
    const templates = (data || []).filter((t) => t.is_template);

    const all = [...rows, ...requested, ...templates];
    const names = await creatorNames(all);

    return json(res, 200, {
      tasks: rows.map((t) => shape(t, user.id, ctx, names)),
      requested: requested.map((t) => shape(t, user.id, ctx, names)),
      // 繰り返しの設定。管理側の画面で、別の箱に出す
      templates: templates.map((t) => shape(t, user.id, ctx, names)),
      // 自分の画面のときだけ、他から来る「やること」も足す
      extras: scope === "mine" ? await extrasFor(ctx, user.id) : { actions: [], onboarding: [], proposed: [] },
      canManage: canManageHr(ctx),
      me: ctx.employee,
    });
  }

  if (req.method === "POST") {
    // 名簿に載っていれば誰でも頼める。名簿に無い人（顧問先ロールなど）は不可
    if (!canManageHr(ctx) && !ctx.employee) return json(res, 403, { error: "forbidden" });
    const body = await readJson(req);
    const fromList = body?.action === "addToList";
    if (fromList && previewUsesLiveCalendar()) return json(res,403,{error:"preview_readonly",hint:"このプレビューではタスクを追加できません。"});
    if (fromList && !ctx.employee?.id) return json(res,403,{error:"employee_required"});
    const row = fromList ? normalize({title:body.title,assigneeId:ctx.employee.id,category:body.category,body:body.body,dueOn:body.dueOn}) : normalize(body);
    if (row.error) return json(res, 400, row);
    if (!row.value.title) return json(res, 400, { error: "invalid_body", detail: "title は必須です" });
    if (fromList) {
      const minutes = body.estimateMinutes;
      if (!UUID.test(body.id) || (minutes != null && (!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440))) {
        return json(res,400,{error:"invalid_list_task",hint:"所要時間は空欄か、1〜1440分で指定してください。"});
      }
      row.value.id = body.id;
      if (minutes != null) row.value.box_duration = minutes * 60000;
      if (body.visibility !== undefined) {
        if (!CALENDAR_VISIBILITIES.includes(body.visibility)) return json(res,400,{error:"invalid_visibility"});
        row.value.box_visibility = body.visibility;
      }
      const quantity = normalizeCalendarQuantity(body);
      if (quantity.error) return json(res,400,quantity);
      Object.assign(row.value,quantity.value);
    } else if (body?.calendarPlan !== undefined) {
      if (!ctx.employee || body.recur) return json(res, 403, { error: "calendar_plan_forbidden" });
      if (row.value.assignee_id && row.value.assignee_id !== ctx.employee.id) return requireHandoff(res);
      row.value.assignee_id ??= ctx.employee.id;
    }

    // 担当は同じ会社の名簿の人だけ。他社の id を渡されても通さない
    if (row.value.assignee_id) {
      const ok = await isPeer(ctx.tenantId, row.value.assignee_id);
      if (!ok) return json(res, 400, { error: "unknown_assignee", hint: "その相手は名簿にありません" });
    }
    if (row.value.escalate_to) {
      const ok = await isPeer(ctx.tenantId, row.value.escalate_to);
      if (!ok) return json(res, 400, { error: "unknown_escalate_to", hint: "その相手は名簿にありません" });
    }

    const { data, error } = await sb
      .from("gw_tasks")
      .insert({ ...row.value, tenant_id: ctx.tenantId, created_by: user.id })
      .select(WITH_NAMES)
      .single();
    if (fromList && error?.code === "23505") {
      // The first response may have been lost after the insert.
      const existing = await sb.from("gw_tasks").select(WITH_NAMES).eq("id",body.id)
        .eq("tenant_id",ctx.tenantId).eq("created_by",user.id).maybeSingle();
      if (existing.error) return json(res,500,{error:"db_query_failed"});
      if (!existing.data) return json(res,409,{error:"task_changed"});
      return json(res,200,{task:shape(existing.data,user.id,ctx,new Map())});
    }
    if (error) return json(res, error.code === "42501" ? 403 : 500, { error: "db_insert_failed", detail: error.message });

    if (!fromList && body.calendarPlan) await taskEvent({
      tenantId: ctx.tenantId, taskId: data.id, actor: { id: user.id, name: ctx.employee.display_name },
      kind: "created", detail: { to: data.assignee_id, calendarPlan: body.calendarPlan },
    });
    // 自分で自分に立てたメモに通知はいらない
    if (data.assignee_id && data.assignee_id !== ctx.employee?.id) {
      const from = ctx.employee?.display_name || "社内";
      await notify([{
        tenantId: ctx.tenantId,
        employeeId: data.assignee_id,
        kind: "task_assigned",
        title: `${from}さんから頼まれごとが届きました`,
        body: [data.title, data.due_on ? `期限 ${data.due_on}` : null].filter(Boolean).join("／"),
        link: "tasks.html",
        dedupeKey: `task:${data.id}`,
      }]);
      await notifySlack({
        text: `:white_square_button: タスクを割り当て　${data.assignee?.display_name || ""}`,
        lines: [data.title, `依頼 ${from}`, data.due_on ? `期限 ${data.due_on}` : null],
        link: "tasks.html",
      });
    }
    const names = await creatorNames([data]);
    return json(res, 200, { task: shape(data, user.id, ctx, names) });
  }

  if (req.method === "PATCH") {
    const body = await readJson(req);
    if (!body?.id) return json(res, 400, { error: "invalid_body", required: ["id"] });
    const accepting = body.action === "accept";
    if (accepting && previewUsesLiveCalendar()) return previewReadOnly(res);
    const listComplete = body.action === "completeFromList";
    const listEdit = body.action === "editFromList";
    if (listEdit) {
      if (previewUsesLiveCalendar()) return previewReadOnly(res);
      if (!Number.isFinite(Date.parse(body.expectedUpdatedAt)) ||
          Object.keys(body).some(k=>!["id","action","expectedUpdatedAt","status","title","dueOn","result"].includes(k)) ||
          (body.title !== undefined && (typeof body.title !== "string" || !body.title.trim() || body.title.length>200))) {
        return json(res,400,{error:"invalid_edit",hint:"タスク名と更新内容を確認してください。"});
      }
    }
    if (listComplete) {
      if (previewUsesLiveCalendar()) return json(res,403,{error:"preview_readonly",hint:"このプレビューではタスクを完了にできません。"});
      if (body.status !== "done" || body.calendarPlan !== undefined || !Number.isFinite(Date.parse(body.expectedUpdatedAt))) {
        return json(res,400,{error:"invalid_completion"});
      }
    }

    const sbAdmin = admin();
    const { data: task, error: qe } = await sbAdmin
      .from("gw_tasks")
      .select(body.calendarPlan !== undefined || listComplete || listEdit ? "id, assignee_id, created_by, title, accepted_at, planned_starts_at, planned_ends_at" : "id, assignee_id, created_by, title")
      .eq("id", body.id)
      .eq("tenant_id", ctx.tenantId)
      .maybeSingle();
    if (qe) return json(res, 500, { error: "db_query_failed", detail: qe.message });
    if (!task) return json(res, 404, { error: "task_not_found" });

    if (body.calendarPlan !== undefined) {
      if (body.moveOnly && previewUsesLiveCalendar()) return json(res,403,{error:"preview_readonly",hint:"このプレビューでは日時を変更できません。"});
      const target = body.assigneeId ?? task.assignee_id;
      if (!ctx.employee || body.recur) return json(res,403,{error:"calendar_plan_forbidden"});
      if (target !== ctx.employee.id || task.assignee_id !== target ||
          (task.created_by !== user.id && !task.accepted_at && !(body.acceptAndPlan===true && body.calendarPlan && body.expectedUpdatedAt))) return requireHandoff(res);
      if (body.moveOnly && !Number.isFinite(Date.parse(body.expectedUpdatedAt))) return json(res,400,{error:"version_required"});
      if (body.moveOnly && Date.parse(task.planned_starts_at)<Date.now() && Date.parse(task.planned_ends_at)>Date.now())
        return json(res,409,{error:"in_progress",hint:"実施中の枠は保持します。終了後に移動してください。"});
      const plan = normalizeCalendarPlan(body.calendarPlan);
      if (!plan) return json(res, 400, { error: "invalid_calendar_plan", hint: "実施日時と公開範囲を確認してください" });
      const row = task.created_by === user.id ? normalize({ title: body.title, body: body.body, category: body.category, dueOn: body.dueOn, plannedQuantity: body.plannedQuantity, plannedQuantityUnit: body.plannedQuantityUnit, calendarPlan: body.calendarPlan }, { partial: true }) : { value: plan };
      if (row.error) return json(res, 400, row);
      if (row.value.title === "") return json(res, 400, { error: "invalid_body", hint: "件名を入力してください" });
      let query = sbAdmin.from("gw_tasks")
        .update({ ...row.value, assignee_id: target, ...(body.acceptAndPlan===true && !task.accepted_at && { accepted_at: new Date().toISOString() }), updated_at: new Date().toISOString() })
        .eq("id", task.id).eq("tenant_id", ctx.tenantId)
        .eq("is_template", false).in("status", body.moveOnly?["todo","doing"]:["todo","doing","done"]);
      query = task.assignee_id ? query.eq("assignee_id", task.assignee_id) : query.is("assignee_id", null);
      if (body.expectedUpdatedAt) query = query.eq("updated_at", body.expectedUpdatedAt);
      const { data, error } = await query.select(FIELDS).maybeSingle();
      if (error) return json(res, 500, { error: "db_update_failed" });
      if (!data) return json(res, 409, { error: "task_changed", hint: "タスクが変更されました。画面を開き直してください" });
      await taskEvent({
        tenantId: ctx.tenantId, taskId: task.id, actor: { id: user.id, name: ctx.employee.display_name },
        kind: target === task.assignee_id ? "edited" : "assigned",
        detail: { from: task.assignee_id, to: target, calendarPlan: body.calendarPlan },
      });
      return json(res, 200, { task: shape(data, user.id, ctx, await creatorNames([data])) });
    }

    if (body.assigneeId !== undefined && body.assigneeId !== task.assignee_id && (task.assignee_id || body.assigneeId !== ctx.employee?.id)) return requireHandoff(res);
    // 管理者・人事と、頼んだ本人は全部直せる。RLS が最終的な可否を決める
    const received = task.assignee_id===ctx.employee?.id && task.created_by!==user.id;
    if (listEdit && received && !task.accepted_at) return json(res,409,{error:"accept_required",hint:"先に依頼を引き受けてください。"});
    if (!accepting && !listComplete && !(listEdit && received && body.status !== undefined) && (canManageHr(ctx) || task.created_by === user.id)) {
      const row = normalize(body, { partial: true });
      if (row.error) return json(res, 400, row);
      if (row.value.assignee_id && !(await isPeer(ctx.tenantId, row.value.assignee_id))) {
        return json(res, 400, { error: "unknown_assignee", hint: "その相手は名簿にありません" });
      }
      const patch = withCompletion(row.value);

      let update = sb.from("gw_tasks").update(patch).eq("id",body.id).eq("tenant_id",ctx.tenantId);
      if (listEdit) update = update.eq("updated_at",body.expectedUpdatedAt);
      const { data, error } = await update.select(WITH_NAMES)
        .maybeSingle();
      if (error) return json(res, error.code === "42501" ? 403 : 500, { error: "db_update_failed", detail: error.message });
      if (listEdit && !data) return taskConflict(res);
      if (!data) return json(res, 404, { error: "task_not_found" });
      const names = await creatorNames([data]);
      return json(res, 200, { task: shape(data, user.id, ctx, names) });
    }

    // 担当された人ができるのは、受ける・進める・終わらせる の3つだけ。
    // RLS では列を絞れないので、ここで service_role を使い、変更対象を限定する。
    if (!ctx.employee) return json(res, 403, { error: "forbidden" });
    if (task.assignee_id !== ctx.employee.id) return json(res, 403, { error: "not_your_task" });

    if (listEdit && (body.title !== undefined || body.dueOn !== undefined)) return json(res,403,{error:"forbidden"});
    const fromOther = task.created_by !== user.id;
    if (listComplete && fromOther && !task.accepted_at) return json(res,409,{error:"accept_required",hint:"先に依頼を引き受けてください。"});

    // ---- 受ける ----
    //
    // 頼まれただけでは、まだ仕事になっていない。
    // 担当者が期限と完了条件を見て「受けた」と押してはじめて、
    // 両者の認識が同じになる。押すときに期限を引き直してよい
    // （「その日は無理です」を、チャットではなくここで言えるように）
    if (body.action === "accept") {
      const patch = { accepted_at: new Date().toISOString(), updated_at: new Date().toISOString() };
      if (body.dueOn !== undefined) patch.due_on = body.dueOn || null;

      const { data: acc, error: ae } = await writeTask(sbAdmin, body.id, patch, ctx.employee.id);
      if (ae) {
        const hint = /accepted_at/.test(ae.message)
          ? "db/068_task_flow.sql をまだ流していません" : null;
        return json(res, hint ? 503 : 500,
          { error: hint ? "not_ready" : "db_update_failed", message: hint, detail: ae.message });
      }

      if (!acc) return json(res,409,{error:"task_changed"});

      // 頼んだ人に返す。期限が動いたなら、そこも伝える。
      // 黙って引き直されると、頼んだ側はもとの日で待ち続ける
      if (fromOther && task.created_by) {
        const requester = await employeeOfUser(ctx.tenantId, task.created_by);
        if (requester) {
          await notify([{
            tenantId: ctx.tenantId, employeeId: requester, kind: "task_assigned",
            title: `${ctx.employee.display_name}さんが引き受けました`,
            body: [task.title, acc?.due_on ? `期限 ${acc.due_on}` : null].filter(Boolean).join("／"),
            link: "tasks.html", dedupeKey: `task-accept:${task.id}`,
          }]);
        }
      }
      const nm = await creatorNames([acc]);
      return json(res, 200, { task: shape(acc, user.id, ctx, nm) });
    }

    if (!STATUSES.includes(body.status)) return json(res, 400, { error: "invalid_status", detail: STATUSES.join(", ") });

    // ---- 終わらせる ----
    //
    // 頼まれた仕事は、何をしたかを1行書いてもらう。
    // 書かせないと、頼んだ人は結局チャットで「どうなりました？」と聞くことになり、
    // やりとりがタスク管理の外で起きる
    const patch = { status: body.status };
    if (body.status === "done") {
      const may = canComplete({ requestedByOther: fromOther }, body.result);
      if (!may.ok) return json(res, 400, { error: "result_required", hint: may.why });
      if (body.result !== undefined) patch.result = String(body.result || "").trim().slice(0, 1000) || null;
    }

    let { data, error } = await writeTask(sbAdmin, body.id, withCompletion(patch), ctx.employee.id, (listComplete || listEdit) && body.expectedUpdatedAt, listComplete);
    // 068 がまだの環境では result 列が無い。結果を落として、完了そのものは通す。
    // 「書いたのに完了できない」より、「完了はできたが結果が残らない」ほうがまし
    if (!listComplete && !listEdit && error && /result/.test(error.message || "")) {
      const { result, ...rest } = patch;
      ({ data, error } = await writeTask(sbAdmin, body.id, withCompletion(rest), ctx.employee.id));
    }
    if (error) return json(res, 500, { error: "db_update_failed", detail: error.message });

    if (!data) return json(res,409,{error:"task_changed",hint:"タスクが更新されました。一覧を確認してください。"});
    // 頼んだ人に、終わったことを返す。
    // 「やりました」をチャットで送り直させないため
    if (body.status === "done" && task.created_by && task.created_by !== user.id) {
      const requester = await employeeOfUser(ctx.tenantId, task.created_by);
      if (requester) {
        await notify([{
          tenantId: ctx.tenantId,
          employeeId: requester,
          kind: "task_assigned",
          title: `${ctx.employee.display_name}さんが終わらせました`,
          // 何をしたかまで入れる。開かなくても読めるようにしないと、
          // 結局「どうなりました？」がチャットに戻る
          body: [task.title, data?.result].filter(Boolean).join("／"),
          link: "tasks.html",
          dedupeKey: `task-done:${task.id}`,
        }]);
      }
    }
    const names = await creatorNames([data]);
    return json(res, 200, { task: shape(data, user.id, ctx, names) });
  }

  if (req.method === "DELETE") {
    const params = new URL(req.url, "http://localhost").searchParams;
    const id = params.get("id"), fromList = params.get("action")==="deleteFromList";
    if (fromList && previewUsesLiveCalendar()) return previewReadOnly(res);
    if (fromList && !Number.isFinite(Date.parse(params.get("expectedUpdatedAt")))) return json(res,400,{error:"version_required"});
    if (!id) return json(res, 400, { error: "invalid_query", required: ["id"] });

    // 頼んだ本人も取り消せる。取り消せないと、間違えて頼んだものが
    // 相手の画面に残り続け、管理者に頼んで消してもらうことになる
    const { data: before } = await admin()
      .from("gw_tasks").select("created_by")
      .eq("id", id).eq("tenant_id", ctx.tenantId).maybeSingle();
    if (!before) return json(res, 404, { error: "task_not_found" });
    if (!canManageHr(ctx) && before.created_by !== user.id) {
      return json(res, 403, { error: "not_your_task", hint: "自分が頼んだものだけ取り消せます" });
    }

    let deletion = sb.from("gw_tasks").delete().eq("id",id).eq("tenant_id",ctx.tenantId);
    if (fromList) deletion = deletion.eq("updated_at",params.get("expectedUpdatedAt"));
    const { data, error } = await deletion.select("id")
      .maybeSingle();
    if (error) return json(res, error.code === "42501" ? 403 : 500, { error: "db_delete_failed", detail: error.message });
    if (fromList && !data) return taskConflict(res);
    if (!data) return json(res, 404, { error: "task_not_found" });
    return json(res, 200, { ok: true, id });
  }

  return methodNotAllowed(res, ["GET", "POST", "PATCH", "DELETE"]);
}

/**
 * 画面に返す形。
 *
 * created_by（auth.users の id）はそのまま外に出さない。
 * 画面が知りたいのは「これは自分が頼んだものか」「誰から来たか」だけで、
 * 同僚のユーザーIDまでは要らない。
 */
function shape(t, userId, ctx, names) {
  const { created_by, ...rest } = t;
  const mine = created_by === userId;
  // 人から頼まれた仕事か。自分で立てたメモと同じ扱いにしない。
  // 受諾を求めるのも、完了に結果を求めるのも、頼まれたものだけ
  const requestedByOther = !mine && t.assignee_id === ctx.employee?.id;
  const out = {
    ...rest,
    byMe: mine,
    requestedByOther,
    // 直せるのは、管理者・人事か、頼んだ本人だけ
    canEdit: canManageHr(ctx) || mine,
    requester: mine ? null : (names.get(created_by) || null),
  };
  // 068 を流していない環境では accepted_at が来ない。
  // そのときは「未確認の依頼」を出さない（全件が未確認に見えるほうが困る）
  out.needsAccept = t.accepted_at !== undefined && needsAccept(out);
  if (t.recur) out.recurLabel = recurLabel(t.recur);
  return out;
}

/** created_by（auth.users）を名簿の表示名に直す。分からない分は出さない */
async function creatorNames(rows) {
  const ids = [...new Set((rows || []).map((r) => r.created_by).filter(Boolean))];
  const map = new Map();
  if (!ids.length) return map;
  try {
    const { data } = await admin()
      .from("gw_employees").select("user_id, display_name").in("user_id", ids);
    for (const e of data || []) map.set(e.user_id, e.display_name);
  } catch (e) {
    console.error("[tasks] 依頼者名を引けませんでした:", e?.message || e);
  }
  return map;
}

/** その社員 id が同じ会社の名簿にあるか */
async function isPeer(tenantId, employeeId) {
  const { data } = await admin()
    .from("gw_employees").select("id")
    .eq("id", employeeId).eq("tenant_id", tenantId).maybeSingle();
  return !!data;
}

/** auth.users の id から、その会社の社員 id を引く */
async function employeeOfUser(tenantId, userId) {
  const { data } = await admin()
    .from("gw_employees").select("id")
    .eq("user_id", userId).eq("tenant_id", tenantId).maybeSingle();
  return data?.id || null;
}

// 完了に変わったときだけ完了日時を入れ、戻したら消す
function withCompletion(patch) {
  const out = { ...patch, updated_at: new Date().toISOString() };
  if (out.status === "done") out.completed_at = new Date().toISOString();
  else if (out.status) out.completed_at = null;
  return out;
}

function normalize(body, { partial = false } = {}) {
  const v = {};
  const has = (k) => body[k] !== undefined;

  if (!partial || has("title")) v.title = String(body.title ?? "").trim();
  if (has("body")) v.body = body.body ? String(body.body) : null;
  if (has("assigneeId")) v.assignee_id = body.assigneeId || null;
  if (has("escalateTo")) v.escalate_to = body.escalateTo || null;
  if (has("dueOn")) v.due_on = body.dueOn || null;
  if (has("category")) v.category = body.category ? String(body.category).trim() : null;
  // 068: 頼んだ人が書く「どうなったら終わりか」
  if (has("doneCondition")) {
    v.done_condition = body.doneCondition ? String(body.doneCondition).trim().slice(0, 500) : null;
  }
  // 068: 繰り返しの「元」。決まりの形は先に確かめる。
  // 形の崩れたものを jsonb に入れると、生成のたびに静かに0件になる
  if (has("recur")) {
    if (body.recur === null) { v.recur = null; v.is_template = false; }
    else {
      const r = cleanRecur(body.recur);
      if (!r.ok) return { error: "invalid_recur", hint: r.why };
      v.recur = r.recur;
      v.is_template = true;
    }
  }
  if (has("priority")) {
    if (!PRIORITIES.includes(body.priority)) return { error: "invalid_priority", detail: PRIORITIES.join(", ") };
    v.priority = body.priority;
  }
  if (has("calendarPlan")) {
    const plan = normalizeCalendarPlan(body.calendarPlan);
    if (!plan) return { error: "invalid_calendar_plan", hint: "実施日時と公開範囲を確認してください" };
    const quantity = normalizeCalendarQuantity(body);
    if (quantity.error) return quantity;
    Object.assign(v, plan, quantity.value);
  }
  if (has("status")) {
    if (!STATUSES.includes(body.status)) return { error: "invalid_status", detail: STATUSES.join(", ") };
    v.status = body.status;
  }
  return { value: v };
}

/**
 * 業務タスク以外の「やること」。
 *
 *   actions    … 日報で決めた次にやること（gw_action_items）
 *   onboarding … 入社手続きのうち、本人が出すもの（gw_procedure_items）
 *
 * どちらも開いているものだけ返す。
 * 入社手続きは、手続き自体が完了になった時点で1件も返らなくなる。
 * 「終わったら自動で消える」を、消す処理ではなく問い合わせの条件で作る。
 * 消す処理にすると、消し忘れたときに残り続ける。
 */
async function extrasFor(ctx, userId) {
  const out = { actions: [], onboarding: [], proposed: [] };
  if (!ctx.employee) return out;

  const sb = admin();

  const [items, proposed, proc] = await Promise.all([
    sb.from("gw_action_items")
      .select("id, title, detail, source, due_date, priority, status")
      .eq("user_id", userId)
      .eq("status", "open")
      .order("due_date", { ascending: true, nullsFirst: false })
      .order("priority")
      .limit(30),
    // AIが出したまま、まだ採否を決めていないもの。
    // ホームで見送っても消えないので、ここから後で処理できる
    sb.from("gw_action_items")
      .select("id, title, detail, source, due_date, created_at")
      .eq("user_id", userId).eq("status", "proposed")
      .order("created_at", { ascending: false }).limit(20),
    // maybeSingle では引かない。手続きが2行あるとエラーになって
    // data が null になり、「入社手続きは無い人」として扱われる
    findProcedure(sb, ctx.employee.id, "onboarding", "id, status, target_on"),
  ]);

  out.actions = (items.data || []).map((a) => ({
    id: a.id, title: a.title, detail: a.detail,
    dueOn: a.due_date, source: a.source,
  }));
  out.proposed = (proposed.data || []).map((a) => ({
    id: a.id, title: a.title, detail: a.detail, dueOn: a.due_date,
  }));

  // 手続きが完了・中止になっていれば、もう出さない
  if (proc.row && !["done", "cancelled"].includes(proc.row.status)) {
    const { data } = await sb.from("gw_procedure_items")
      .select("id, item_key, title, category, required, status, due_on")
      .eq("procedure_id", proc.row.id)
      .eq("owner", "employee")
      .in("status", ["todo", "submitted"])
      .order("sort_order").limit(50);

    out.onboarding = (data || []).map((i) => ({
      id: i.id, itemKey: i.item_key, title: i.title,
      category: i.category, required: i.required,
      status: i.status, dueOn: i.due_on,
      // 入力欄がある項目は入社フォームへ、書類だけの項目もそこから出せる
      href: "onboarding.html",
    }));
  }

  return out;
}

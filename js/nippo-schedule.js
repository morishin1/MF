(function (root) {
  "use strict";
  // Pure presentation helpers. No API, storage, inferred completions or system receipts.
  function hasReportEvidence(row) {
    return row.done === true || row.done === "1" || row.schedule_work_status === "done" ||
      [row.actual, row.actual_minutes].some(v => v != null && v !== "") ||
      [row.result, row.learning, row.next_action, row.undone_reason, row.measurement_note, row.done_when].some(v => String(v || "").trim());
  }
  const maxReportItems = 150;
  function inherit(rows, schedule, { includeNew = true, refreshStatus = false, max = maxReportItems } = {}) {
    let items = (rows || []).map(row => ({ ...row }));
    const ids = new Set(items.map(row => row.schedule_event_id).filter(Boolean));
    const existingTasks = new Set(items.map(row => row.task_id).filter(Boolean));
    const plans = schedule?.status === "available" ? schedule.items || [] : [];
    if (refreshStatus) {
      const byId = new Map(plans.map(plan => [plan.schedule_event_id, plan]));
      if (schedule?.status === "available" && !schedule.plannedTasksUnavailable)
        items = items.filter(row => !row.schedule_event_id || byId.has(row.schedule_event_id) || hasReportEvidence(row));
      for (const row of items) if (row.schedule_event_id && byId.has(row.schedule_event_id)) {
        const plan = byId.get(row.schedule_event_id);
        row.schedule_work_status = plan.schedule_work_status;
        row.task = plan.task;
        if (!hasReportEvidence(row)) {
          row.planned_starts_at = plan.planned_starts_at;
          row.planned_ends_at = plan.planned_ends_at;
        }
      }
    }
    let added = 0, omitted = 0;
    if (includeNew && schedule?.status === "available") {
      for (const plan of plans) {
        if (!plan?.schedule_event_id || ids.has(plan.schedule_event_id) ||
            (plan.schedule_ref_kind === "task" && existingTasks.has(plan.schedule_event_id))) continue;
        if (items.length >= max) { omitted++; continue; }
        items.push({ ...plan, actual: null, actual_minutes: null, measurement_note: "", done: false });
        ids.add(plan.schedule_event_id); added++;
      }
    }
    return { items, added, omitted, state: schedule?.status || "unavailable", quantityAvailable: schedule?.quantityAvailable, plannedTasksUnavailable: schedule?.plannedTasksUnavailable };
  }
  const jst = value => {
    const time = Date.parse(value);
    if (!Number.isFinite(time)) return "未確認";
    return new Date(time + 9 * 3600000).toISOString().slice(5, 16).replace("T", " ");
  };
  function timeLabel(row) {
    return row.planned_all_day === true || row.planned_all_day === "1"
      ? `終日 ${jst(row.planned_starts_at).slice(0, 5)} ～ ${jst(row.planned_ends_at).slice(0, 5)}`
      : `${jst(row.planned_starts_at)} ～ ${jst(row.planned_ends_at)}`;
  }
  function notice(result) {
    if (result.state === "unavailable") return "カレンダー予定を確認できません。0件とは扱いません。保存済みの下書きは保持します。";
    if (result.state === "incomplete") return "予定の取得上限に達しました。自動引継ぎは保留し、保存済みの入力を保持します。";
    if (result.plannedTasksUnavailable) return "予定は引き継ぎました。カレンダーのタスクは取得できませんでした。";
    if (result.omitted) return `日報の上限に達しました。${result.omitted}件の予定はまだ引き継いでいません。予定表で確認してください。`;
    return "当日の業務名はカレンダーから自動表示されます。成果・学び・課題だけを記録してください。"
      + (result.quantityAvailable === false ? "数字の保存はまだ準備されていません。未設定を0とは扱いません。" : "実績の数字・時間も必要に応じて記録できます。");
  }
  function rowHtml(row, esc) {
    const hidden = (key, value) => `<input type="hidden" data-k="${key}" value="${esc(value ?? "")}">`;
    const status = { todo: "未完了", doing: "対応中", done: "完了" }[row.schedule_work_status] || "";
    const kind = row.schedule_ref_kind === "task" ? "タスク" : "予定";
    return `<div class="t"><input data-k="task" class="task" aria-label="${kind}の内容" readonly value="${esc(row.task || "")}"><span class="kp-chip">${kind}から引継ぎ</span>${status ? `<span class="kp-chip ${row.schedule_work_status === "done" ? "event" : ""}">${status}</span>` : ""}</div>
      <p class="muted">予定（JST）：${esc(timeLabel(row))}</p>
      <label>何を前に進めた？<textarea data-k="result" rows="2" maxlength="500" placeholder="成果・途中経過を一言で">${esc(row.result || "")}</textarea></label>
      <details><summary>得たこと・学び・課題（任意）</summary>
        <label>得たこと・学び<textarea data-k="learning" rows="2" maxlength="500">${esc(row.learning || "")}</textarea></label>
        <label>課題・次の一手<textarea data-k="next_action" rows="2" maxlength="500">${esc(row.next_action || "")}</textarea></label>
        <label>未完了の理由（必要な場合）<textarea data-k="undone_reason" rows="2" maxlength="500">${esc(row.undone_reason || "")}</textarea></label>
      </details>
      <details><summary>時間・数字の実績（任意）</summary>
      <div class="np-schedule-measures">
        <label>実績時間（自己申告・分）<input data-k="actual_minutes" type="number" min="0" max="1440" step="0.1" placeholder="未計測" value="${esc(row.actual_minutes ?? "")}"></label>
        <label>数字（自己申告・任意）<span class="np-schedule-number"><input data-k="actual" type="number" min="0" max="1000000000" step="any" placeholder="未記録" value="${esc(row.actual ?? "")}"><input data-k="unit" maxlength="10" aria-label="数字の単位" placeholder="件など" value="${esc(row.unit || "")}" ${row.target != null ? "readonly" : ""}></span></label>
      </div>
      <p class="muted">予定枠 ≠ 実作業時間。空欄は未計測・未記録で、0ではありません。${row.target != null ? `目標（保存済み）：${esc(row.target)}${esc(row.unit || "")}` : "目標数字：未設定"}</p>
      <details><summary>補足（任意）</summary><input data-k="measurement_note" maxlength="500" placeholder="必要な場合だけ。割込みや作業内容の違いなど" value="${esc(row.measurement_note || "")}"></details>
      <p class="muted">システム実績：未接続・未確認。自己申告だけで完了・品質・効率は判定しません。</p></details>
      ${["schedule_event_id", "schedule_ref_kind", "schedule_work_status", "planned_starts_at", "planned_ends_at", "target", "done_when"].map(key => hidden(key, row[key])).join("")}
      ${hidden("planned_all_day", row.planned_all_day === true || row.planned_all_day === "1" ? "1" : "")}
      ${hidden("done", row.done === true || row.done === "1" ? "1" : "")}`;
  }
  root.NippoSchedule = Object.freeze({ inherit, timeLabel, notice, rowHtml });
})(window);

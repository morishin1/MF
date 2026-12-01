(function (root) {
  "use strict";

  function mount(section, { canManage = false, onChange } = {}) {
    const esc = KPLayout.esc;
    const goalBox = section.querySelector("[data-today-goal]");
    const taskBox = section.querySelector("[data-today-tasks]");
    const inbox = section.querySelector("[data-today-slack]");
    const message = section.querySelector("[data-today-message]");
    const slackCount = section.querySelector("[data-today-slack-count]");
    const state = { focus: null, plan: null, focusFailed: false, planFailed: false, request: 0 };
    const key = text => String(text || "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
    const feedback = text => { message.textContent = text; };

    function renderGoal() {
      const goal = state.plan?.goal;
      goalBox.innerHTML = goal?.kgi ? `
        <p class="today-work-goal-text">${esc(goal.kgi)}</p>
        <details><summary>イシュー・完了条件</summary>
          <dl>
            ${[["部門のイシュー", goal.issue], ["完了条件", goal.completionCondition],
                ["期限", goal.deadline], ["確認担当", goal.reviewer], ["本人への一言", goal.note]]
              .filter(([, value]) => value).map(([label, value]) => `<dt>${esc(label)}</dt><dd>${esc(value)}</dd>`).join("")}
            ${(goal.kpis || []).filter(k => k?.name).map(k =>
              `<dt>${esc(k.name)}</dt><dd>${esc(k.target ?? "目標未設定")}${k.target == null ? "" : esc(k.unit || "")}</dd>`).join("")}
          </dl>
        </details>`
        : `<p class="muted">${state.planFailed ? "今週のゴールを取得できませんでした。" : "公開された週のゴールはありません。"}</p>`;
      if (canManage) goalBox.insertAdjacentHTML("beforeend", '<a href="/admin-goals.html">メンバーの週のゴールを設定</a>');
    }

    function renderTasks() {
      const current = (state.focus?.todayTasks || []).filter(t => t.status !== "cancelled");
      const names = new Set(current.map(t => key(t.title)));
      const planned = (state.plan?.plan?.actions || []).filter(a => a?.task && !names.has(key(a.task)))
        .map(a => ({ title: a.task, doneCondition: a.done_when, planned: true }));
      const items = [...current, ...planned];
      if (!items.length) {
        taskBox.innerHTML = `<p class="muted">${state.focusFailed ? "優先タスクを取得できませんでした。" : "今日の優先タスクはまだありません。"}</p>
          <a href="#home-tasks">タスク一覧から選ぶ</a>`;
        return;
      }
      const row = (t, label) => `<li class="today-work-row">
        <div><p class="today-work-task"><span class="today-work-rank">${label}</span>${esc(t.title)}</p>
          ${t.doneCondition ? `<p class="muted">完了条件 ${esc(t.doneCondition)}</p>` : ""}</div>
        ${t.planned ? "" : t.status === "done" ? '<span class="kp-chip event">完了</span>'
          : `<div class="today-work-actions">
              <button type="button" class="btn btn-primary btn-sm" data-today-done="${esc(t.id)}">完了</button>
              <button type="button" class="btn btn-secondary btn-sm" data-today-remove="${esc(t.id)}">優先から外す</button>
            </div>`}
      </li>`;
      taskBox.innerHTML = `<ol class="today-work-list">${items.slice(0, 3).map((t, i) => row(t, i === 0 ? "最優先" : "次にやる")).join("")}</ol>
        ${items.length > 3 ? `<details><summary>ほかの今日の仕事（${items.length - 3}件）</summary>
          <ol class="today-work-list">${items.slice(3).map(t => row(t, "今日")).join("")}</ol></details>` : ""}
        ${state.focusFailed ? '<p class="muted">優先タスクの最新状態を取得できませんでした。</p>' : ""}
        ${state.plan?.plan && !state.plan.started
          ? '<button type="button" class="btn btn-secondary btn-sm" data-today-start>今日を始める</button>' : ""}`;
    }

    function slackLink(value) {
      try {
        const url = new URL(value);
        if (url.protocol === "https:" && /^[a-z0-9][a-z0-9-]*\.slack\.com$/.test(url.hostname) &&
            !url.username && !url.password && !url.port && /^\/archives\/C[A-Z0-9]+\/p\d{16}$/.test(url.pathname)) return url.href;
      } catch { /* Ignore an invalid link. */ }
      return "";
    }

    function renderSlack() {
      const tasks = state.focus?.slackInbox || [];
      slackCount.textContent = tasks.length ? `（${tasks.length}件）` : "";
      if (!tasks.length) {
        inbox.textContent = state.focusFailed ? "Slackからの依頼を取得できませんでした。"
          : state.focus?.slackAvailable ? "未対応の依頼はありません。" : "Slack連携は未設定です。";
        return;
      }
      inbox.innerHTML = `<ul class="today-work-list">${tasks.map(t => {
        const link = slackLink(t.link);
        const at = new Date(t.created_at).toLocaleString("ja-JP", { timeZone: "Asia/Tokyo", month: "numeric",
          day: "numeric", hour: "2-digit", minute: "2-digit" });
        return `<li class="today-work-row"><div>${esc(t.title)} <small class="muted">${esc(at)}</small>
          ${link ? `<a href="${esc(link)}" target="_blank" rel="noopener noreferrer">元の投稿</a>` : ""}</div>
          <button type="button" class="btn btn-secondary btn-sm" data-today-add="${esc(t.id)}">今日に入れる</button></li>`;
      }).join("")}</ul>`;
    }

    async function load() {
      const request = ++state.request;
      await Promise.all([
        API.focus({ view: "home" }).then(data => {
          if (request !== state.request) return;
          state.focus = data;
          state.focusFailed = false;
        }, () => { if (request === state.request) state.focusFailed = true; }),
        API.dayPlan().then(data => {
          if (request !== state.request) return;
          state.plan = data;
          state.planFailed = false;
        }, () => { if (request === state.request) state.planFailed = true; }),
      ]);
      if (request !== state.request) return;
      renderGoal();
      renderTasks();
      renderSlack();
    }

    let saving = false;
    async function change(button, action) {
      if (saving) return;
      saving = true;
      feedback("");
      try {
        await KPLayout.busy(button, "保存中…", action);
        await load();
        onChange?.();
      } catch (error) {
        feedback(error.hint || "保存できませんでした。もう一度お試しください。");
      } finally {
        saving = false;
      }
    }

    section.addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      const { todayAdd, todayRemove, todayDone, todayStart } = button.dataset;
      if (todayAdd || todayRemove) {
        setTaskToday(todayAdd || todayRemove, Boolean(todayAdd), button);
      } else if (todayDone) {
        void change(button, () => API.focusComplete(todayDone));
      } else if (todayStart !== undefined && state.plan?.date) {
        void change(button, () => API.startDay({ date: state.plan.date }));
      }
    });

    function setTaskToday(id, selected, button) {
      if (!section.contains(button)) section.scrollIntoView({ block: "start" });
      return change(button, () => API.focusAct({ action: "setToday", id, selected }));
    }
    const ready = load();
    return { setTaskToday, refresh: load,
      nextWorkday: async () => {
        await ready;
        return state.focus?.tomorrowDate;
      },
    };
  }

  root.HomeToday = { mount };
})(window);

import assert from "node:assert/strict";
import { launch, BASE, jstToday } from "../_browser.mjs";

const today = jstToday();
const day = new Date(today + "T00:00:00Z");
day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
const monday = day.toISOString().slice(0, 10);
const assignee = "11111111-1111-4111-8111-111111111111";
const reviewer = "22222222-2222-4222-8222-222222222222";
const mention = "33333333-3333-4333-8333-333333333333";
const goal = { kgi: "提案1件を先輩とフォローする", issue: "提案後の返信が止まる", completionCondition: "先輩の確認後に送付", reviewer: "確認担当" };
const slack = { id: mention, title: "Slackのメンションに対応する", created_at: today + "T09:00:00+09:00",
  link: "https://test-team.slack.com/archives/CCOMPANY123/p1796155280001451" };

const browser = await launch();
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 900 }, timezoneId: "Asia/Tokyo" });
    const errors = [];
    const writes = [];
    let selected = false;
    let manager = false;
    const me = () => ({ email: "test@example.test", userId: "test-user", appRole: "member", isAdmin: false, access: { weekGoals: manager }, gw: {
      available: true, tenantId: "tenant", stage: { key: "member", allowed: ["home", "nippo"] }, roles: manager ? ["manager"] : [], employee: { id: assignee, display_name: "本人", status: "active" },
    } });
    page.on("pageerror", error => errors.push(error.message));
    await page.addInitScript(() => {
      localStorage.setItem("kp_session", JSON.stringify({ access_token: "x", email: "test@example.test" }));
      localStorage.setItem("kp_layout", JSON.stringify({ appRole: "member", name: "本人", shows: {}, stage: null }));
    });
    await page.route("**/api/**", route => {
      const req = route.request();
      const url = new URL(req.url());
      const send = data => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(data) });
      if (url.pathname === "/api/me") return send(me());
      if (url.pathname === "/api/mfa") return send({ factors: [], verified: false });
      if (url.pathname === "/api/tasks/focus") {
        if (req.method() === "POST") {
          const body = req.postDataJSON();
          writes.push(body);
          if (body.action === "setToday") selected = body.selected;
          return send({ ok: true });
        }
        return send({ today, todayTasks: selected ? [{ id: mention, title: slack.title, status: "todo" }] : [],
          slackInbox: selected ? [] : [slack], slackAvailable: true });
      }
      if (url.pathname === "/api/nippo/plan") {
        return send({ date: today, goal, plan: { actions: [{ task: "履歴を読んでフォロー文を書く", done_when: "確認担当に提出" }] } });
      }
      if (url.pathname === "/api/nippo") {
        return send({ date: today, weekStart: monday, me: { userId: "test-user", name: "本人" },
          today: null, recent: [], replies: [], evals: [], aiConfigured: false, thanks: [],
          weekly: null, weekClosing: { isToday: false, filled: false },
          openActions: [], todayActions: [], criteria: [], kpisToday: [], team: [], notSubmitted: [],
          dayPlan: { top_priority: "フォロー文を書く", actions: [{ task: "フォロー文を書く", done_when: "確認担当に提出" }] },
          scheduledWork: { status: "available", items: [] },
        });
      }
      if (url.pathname === "/api/week-goals") {
        if (req.method() === "POST") {
          writes.push(req.postDataJSON());
          return send({ ok: true });
        }
        return send({ weekStart: monday, aiReady: false, employees: [
          { id: assignee, display_name: "本人", department: "営業", goal: null, days: [] },
          { id: reviewer, display_name: "確認担当", department: "営業", goal: null, days: [] },
        ] });
      }
      if (url.pathname === "/api/schedule") return send({ events: [], tasks: [], bookings: [], external: { events: [] } });
      if (url.pathname === "/api/tasks") return send({ tasks: [] });
      return send({});
    });

    await page.goto(BASE + "/index.html");
    await page.waitForURL("**/home.html");
    const card = page.locator("#home-today");
    await card.getByText(goal.kgi, { exact: true }).waitFor();
    assert.ok((await card.boundingBox()).y < 270, "仕事カードはスクロール前に見える");
    assert.equal(await card.getByRole("link", { name: "打刻" }).getAttribute("href"), "/timecard.html");
    assert.equal(await card.getByRole("link", { name: "日報を書く" }).getAttribute("href"), "/nippo.html#write-card");
    await card.getByText("イシュー・完了条件", { exact: true }).click();
    assert.ok(await card.getByText(goal.issue, { exact: true }).isVisible());
    assert.ok(await card.getByText("確認担当", { exact: true }).last().isVisible());
    assert.ok(await card.getByText("履歴を読んでフォロー文を書く", { exact: false }).isVisible());
    await card.getByText("Slackからの依頼", { exact: false }).click();
    assert.equal(await card.getByRole("link", { name: "元の投稿" }).getAttribute("href"), slack.link);
    await card.getByRole("button", { name: "今日に入れる" }).click();
    await card.locator("[data-today-tasks]").getByText(slack.title, { exact: false }).waitFor();
    assert.deepEqual(writes[0], { action: "setToday", id: mention, selected: true });
    await card.getByRole("button", { name: "優先から外す" }).click();
    await card.getByRole("button", { name: "今日に入れる" }).waitFor();
    assert.deepEqual(writes[1], { action: "setToday", id: mention, selected: false });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));

    if (width === 1280) {
      manager = true;
      await page.goto(BASE + "/admin-goals.html");
      const employee = page.locator("#c-" + assignee);
      const issue = employee.locator('[data-f="issue"]');
      await issue.waitFor({timeout: 6000}).catch(async error => {
        const pageText = (await page.locator("body").innerText()).slice(-800);
        throw new Error("Goal editor did not load at " + page.url() + ": " + pageText + " / " + errors.join("; "), {cause: error});
      });
      await issue.fill(goal.issue);
      await employee.locator('[data-f="kgi"]').fill(goal.kgi);
      await employee.locator('[data-f="completion_condition"]').fill(goal.completionCondition);
      await employee.locator('[data-f="reviewer_id"]').selectOption(reviewer);
      await employee.getByRole("button", { name: "本人に公開" }).click();
      await employee.getByText("日別の仕事を設定").click();
      await employee.locator("[data-day-task]").first().fill("フォロー文を作成");
      await employee.locator("[data-day-condition]").first().fill("確認担当が確認");
      await employee.getByRole("button", { name: "この日の仕事を保存" }).click();
      await employee.getByText("日別の仕事を保存しました。").waitFor();
      assert.equal(writes[2].issue, goal.issue);
      assert.equal(writes[2].completion_condition, goal.completionCondition);
      assert.equal(writes[2].reviewer_id, reviewer);
      assert.equal(writes[2].publish, true);
      assert.deepEqual(writes[3].manualPlan.actions[0], { task: "フォロー文を作成", done_when: "確認担当が確認" });
    }
    if (width === 390) {
      await card.getByRole("link", { name: "日報を書く" }).click();
      await page.waitForURL("**/nippo.html#write-card");
      const task = page.locator("#f-work .np-item [data-k=task]").first();
      await task.waitFor();
      assert.equal(await task.inputValue(), "フォロー文を書く");
      assert.ok(await page.locator("#tab-mine").evaluate(el => el.classList.contains("on")));
    }
    assert.deepEqual(errors, []);
    await page.close();
    console.log(`${width}px: 今週のゴール、優先タスク、Slack依頼の移動、打刻・日報導線を確認`);
  }
} finally {
  await browser.close();
}

// Shared by the calendar and the home page below its calendar iframe.
window.CalendarTaskScopes = { mount(root, api) {
  const mine = root.querySelector("[data-own-tasks]");
  const members = root.querySelector("[data-member-tasks]");
  const buttons = root.querySelectorAll("[data-task-scope]");
  const rows = members.querySelector("[data-member-rows]");
  const status = members.querySelector("[data-member-status]");
  const more = members.querySelector("[data-member-more]");
  const time = new Intl.DateTimeFormat("ja-JP",{timeZone:"Asia/Tokyo",year:"numeric",month:"numeric",day:"numeric",hour:"2-digit",minute:"2-digit"});
  let generation = 0, offset = 0;
  const tasks = new Map();

  function render() {
    const groups = new Map();
    for (const task of tasks.values()) {
      const person = task.assignee;
      if (!groups.has(person.id)) groups.set(person.id,{name:person.display_name||"担当者",tasks:[]});
      groups.get(person.id).tasks.push(task);
    }
    rows.replaceChildren();
    for (const group of [...groups.values()].sort((a,b)=>a.name.localeCompare(b.name,"ja"))) {
      const heading = document.createElement("h3"), list = document.createElement("ul");
      heading.textContent = group.name;
      for (const task of group.tasks) {
        const item = document.createElement("li"), title = document.createElement("strong"), detail = document.createElement("small");
        title.textContent = task.title;
        detail.textContent = [task.status==="doing"?"対応中":"未着手",
          task.planned_starts_at?time.format(new Date(task.planned_starts_at)):"時間指定なし",
          task.due_on&&"期限 "+task.due_on].filter(Boolean).join(" ／ ");
        item.append(title,detail);
        list.append(item);
      }
      rows.append(heading,list);
    }
  }

  async function load(reset) {
    const seq = ++generation;
    if (reset) {tasks.clear();offset=0;rows.replaceChildren();}
    more.hidden=true;
    status.textContent="メンバーのタスクを読み込み中…";
    try {
      const data = await api.api("/api/tasks?scope=members&offset="+offset);
      if (seq!==generation) return;
      for (const task of data.tasks) tasks.set(task.id,task);
      offset += data.tasks.length;
      render();
      status.textContent = tasks.size ? "" : "閲覧できるメンバーの未完了タスクはありません。";
      more.textContent="続きを表示";more.hidden=!data.more;
    } catch {
      if (seq!==generation) return;
      status.textContent="メンバーのタスクを取得できませんでした。";
      more.textContent="再読み込み";more.hidden=false;
    }
  }
  for (const button of buttons) button.addEventListener("click",()=>{
    const showMembers = button.dataset.taskScope==="members";
    if (mine.hidden===showMembers) return;
    for (const b of buttons) b.setAttribute("aria-pressed",String(b===button));
    mine.hidden=showMembers;members.hidden=!showMembers;
    if (showMembers) load(true);
    else ++generation;
  });
  more.addEventListener("click",()=>load(false));
  return {refresh(){if(!members.hidden)return load(true);}};
}};

const endpoint = "/api/sales/company-registrations";
const pageSize = 20;

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function countText(total) {
  return "承認待ち " + total + "件";
}

export async function showRegistrationCount() {
  const link = document.getElementById("sales-new-companies");
  try {
    const data = await API.api(endpoint + "?countOnly=1");
    link.querySelector("strong").textContent = countText(data.total);
    link.hidden = false;
  } catch (err) {
    if (err?.status === 403 || err?.code === "forbidden") return;
    link.querySelector("strong").textContent = "一覧を確認";
    link.hidden = false;
  }
}

export function initRegistrations(onApproved) {
  const panel = document.getElementById("registrations");
  const counter = document.getElementById("registration-count");
  const status = document.getElementById("registration-status");
  const list = document.getElementById("registration-list");
  const controls = document.getElementById("registration-pages");
  const refresh = document.getElementById("registration-refresh");
  const prev = document.getElementById("registration-prev");
  const next = document.getElementById("registration-next");
  const page = document.getElementById("registration-page");
  const bulk = document.getElementById("registration-bulk");
  const selectedCount = document.getElementById("registration-selected");
  let offset = 0;
  let generation = 0;
  let busy = false;
  let loading = false;
  let total = 0;
  let entries = [];
  let selectAll;
  const focused = new URLSearchParams(location.search).get("view") === "registrations" || location.hash === "#registrations";
  panel.open = focused;

  function eligible(entry) {
    return !entry.row.has_match || Boolean(entry.select?.value);
  }

  function updateControls() {
    const locked = busy || loading;
    const ready = entries.filter(eligible);
    const selected = ready.filter(entry => entry.check.checked);
    for (const entry of entries) {
      const available = eligible(entry);
      entry.check.disabled = locked || !available;
      entry.approve.disabled = locked || !available;
      if (entry.select) entry.select.disabled = locked;
      entry.tr.classList.toggle("registration-selected-row", entry.check.checked);
    }
    if (selectAll) {
      selectAll.checked = ready.length > 0 && selected.length === ready.length;
      selectAll.indeterminate = selected.length > 0 && selected.length < ready.length;
      selectAll.disabled = locked || !ready.length;
    }
    selectedCount.textContent = selected.length + "件選択中";
    bulk.disabled = locked || !selected.length;
    refresh.disabled = locked;
    prev.disabled = locked || offset === 0;
    next.disabled = locked || offset + pageSize >= total;
  }

  function registrationRow(row) {
    const tr = element("tr");
    const check = element("input");
    check.type = "checkbox";
    check.setAttribute("aria-label", row.company_name + "を選択");
    const checkedCell = element("td");
    checkedCell.append(check);
    const company = element("td", undefined, "registration-company");
    company.append(element("strong", row.company_name));
    if (row.website) company.append(element("small", row.website));
    const contact = element("td", row.contact_name || "—");
    const email = element("td", row.email || "—");
    const date = element("td", new Date(row.submitted_at).toLocaleString("ja-JP", {
      timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
    }));
    const target = element("td", undefined, "registration-target");
    let select;
    if (row.has_match) {
      if (!row.companies.length) {
        target.append(element("strong", "要確認"), element("small", "同名企業に注意・非表示などの指定があります。企業情報を確認してください。"));
      } else {
        select = element("select");
        select.setAttribute("aria-label", row.company_name + "の登録先");
        select.append(new Option("照合する企業を選択", ""));
        row.companies.forEach(c => select.append(new Option(
          [c.name, "企業番号 " + c.company_no, c.website].filter(Boolean).join(" ／ "), c.id)));
        target.append(select);
      }
    } else {
      target.append(element("span", "新規企業として登録", "registration-new"));
    }
    const action = element("td");
    const approve = element("button", "承認する", "registration-approve");
    approve.type = "button";
    action.append(approve);
    tr.append(checkedCell, company, contact, email, date, target, action);
    const entry = { row, tr, check, approve, select };
    check.addEventListener("change", updateControls);
    select?.addEventListener("change", () => {
      // A changed registration target requires explicit re-selection for bulk approval.
      check.checked = false;
      updateControls();
    });
    approve.addEventListener("click", () => void approveEntries([entry]));
    entries.push(entry);
    return tr;
  }

  function render(rows) {
    entries = [];
    selectAll = undefined;
    list.replaceChildren();
    if (!rows.length) { updateControls(); return; }
    const table = element("table", undefined, "registration-table");
    table.setAttribute("aria-label", "承認待ち企業");
    const head = element("thead");
    const header = element("tr");
    const first = element("th");
    first.scope = "col";
    selectAll = element("input");
    selectAll.type = "checkbox";
    selectAll.setAttribute("aria-label", "このページの承認可能な企業をすべて選択");
    selectAll.addEventListener("change", () => {
      const checked = selectAll.checked;
      for (const entry of entries) entry.check.checked = checked && eligible(entry);
      updateControls();
    });
    first.append(selectAll);
    header.append(first);
    for (const title of ["企業名・URL", "担当者", "確認済みメール", "申請日時", "登録先", "操作"]) {
      const th = element("th", title);
      th.scope = "col";
      header.append(th);
    }
    head.append(header);
    const body = element("tbody");
    for (const row of rows) body.append(registrationRow(row));
    table.append(head, body);
    list.append(table);
    updateControls();
  }

  async function approveEntries(requested, confirmBulk = false) {
    if (busy || loading || !requested.length || requested.some(entry => !eligible(entry))) return;
    // Snapshot the reviewed targets; use the same validated per-application endpoint.
    const requests = requested.map(({row, select}) => ({
      name: row.company_name,
      body: { userId: row.user_id, applicationId: row.application_id,
        createCompany: !row.has_match, companyId: select?.value || null },
    }));
    if (confirmBulk && !window.confirm(requests.length + "件の企業登録を承認しますか？\n登録先を確認したうえで実行してください。")) return;
    busy = true;
    updateControls();
    let succeeded = 0;
    const failures = [];
    try {
      for (const request of requests) {
        status.textContent = "承認中… " + (succeeded + failures.length + 1) + "/" + requests.length + "件";
        try {
          await API.api(endpoint, { method: "POST", body: request.body });
          succeeded++;
        } catch (err) {
          failures.push(request.name + "：" + (err?.hint || err?.data?.hint || err?.message || "承認できませんでした。"));
          if (err?.status === 403 || err?.code === "forbidden") break;
        }
      }
    } finally {
      busy = false;
    }
    const unattempted = requests.length - succeeded - failures.length;
    const message = [
      succeeded ? succeeded + "件を承認しました。" : "承認できませんでした。",
      failures.length ? failures.length + "件未完了（" + failures.join(" / ") + "）" : "",
      unattempted ? unattempted + "件は未実行です。" : "",
    ].filter(Boolean).join(" ");
    // Reload even on failure: a connection error can occur after a committed approval.
    offset = 0;
    if (succeeded) void window.SalesLayout?.refreshRegistrationAlerts?.(true);
    await load(message);
    if (succeeded) onApproved?.();
  }

  async function load(message = "") {
    if (busy) return;
    const current = ++generation;
    loading = true;
    render([]);
    status.textContent = "読み込み中…";
    const countOnly = !panel.open;
    try {
      const data = await API.api(endpoint + (countOnly ? "?countOnly=1" : "?offset=" + offset));
      if (current !== generation) return;
      panel.hidden = false;
      total = data.total;
      counter.textContent = countText(total);
      if (!countOnly && offset && !data.items.length) {
        offset = Math.max(0, (Math.ceil(total / pageSize) - 1) * pageSize);
        return load(message);
      }
      render(countOnly ? [] : (data.items || []));
      status.textContent = [message, total === 0 ? "承認待ちの企業はありません。" : ""].filter(Boolean).join(" ");
      controls.hidden = countOnly || total <= pageSize;
      page.textContent = total ? (offset + 1) + "〜" + Math.min(offset + pageSize, total) + "件" : "0件";
    } catch (err) {
      if (current !== generation) return;
      if (err?.status === 403 || err?.code === "forbidden") { panel.hidden = true; return; }
      panel.hidden = false;
      render([]);
      counter.textContent = "件数を取得できません";
      status.textContent = [message, "一覧を取得できませんでした。更新してお試しください。"].filter(Boolean).join(" ");
      controls.hidden = true;
    } finally {
      if (current === generation) {
        loading = false;
        updateControls();
      }
    }
  }
  bulk.addEventListener("click", () => void approveEntries(entries.filter(entry => entry.check.checked), true));
  refresh.addEventListener("click", () => load());
  prev.addEventListener("click", () => { offset = Math.max(0, offset - pageSize); void load(); });
  next.addEventListener("click", () => { offset += pageSize; void load(); });
  panel.addEventListener("toggle", () => { if (panel.open && !busy) { offset = 0; void load(); } });
  void load();
}

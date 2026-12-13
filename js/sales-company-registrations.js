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
  let offset = 0;
  let generation = 0;
  let busy = false;
  const focused = new URLSearchParams(location.search).get("view") === "registrations" || location.hash === "#registrations";
  panel.open = focused;

  function card(row) {
    const box = element("article", undefined, "registration-card");
    const date = new Date(row.submitted_at).toLocaleString("ja-JP", {
      timeZone: "Asia/Tokyo", year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit",
    });
    box.append(element("h3", row.company_name), element("small", "申請日時 " + date));
    const info = element("dl");
    for (const [label, value] of [["担当者",row.contact_name],["確認済みメール",row.email],["申請時の会社URL",row.website]]) {
      if (value) info.append(element("dt",label),element("dd",value));
    }
    box.append(info);
    const action = element("div", undefined, "registration-action");
    const label = element("label", "登録先 ");
    let select;
    if (row.has_match) {
      if (!row.companies.length) {
        box.append(element("p","同名の企業に注意・非表示などの指定があります。企業情報を確認してください。"));
        return box;
      }
      select = element("select");
      select.append(new Option("照合する企業を選択", ""));
      row.companies.forEach(c => select.append(new Option(
        [c.name,"企業番号 " + c.company_no,c.website].filter(Boolean).join(" ／ "), c.id)));
      label.append(select);
    } else {
      label.append(element("strong","新規企業として登録"));
    }
    const approve = element("button", "承認する", "registration-approve");
    approve.type = "button";
    approve.disabled = Boolean(select);
    if (select) select.addEventListener("change", () => { approve.disabled = !select.value; });
    const feedback = element("span");
    feedback.setAttribute("role","status");
    approve.addEventListener("click", async () => {
      if (busy || (select && !select.value)) return;
      busy = true;
      approve.disabled = true;
      feedback.textContent = "承認中…";
      try {
        await API.api(endpoint, { method:"POST", body:{
          userId:row.user_id, applicationId:row.application_id, createCompany:!select, companyId:select?.value || null,
        }});
      } catch (err) {
        feedback.textContent = err?.hint || err?.data?.hint || err?.message || "承認できませんでした。一覧を更新してください。";
        approve.disabled = Boolean(select && !select.value);
        return;
      } finally {
        busy = false;
      }
      offset = 0;
      void window.SalesLayout?.refreshRegistrationAlerts?.(true);
      await load(row.company_name + " を承認しました。");
      onApproved?.();
    });
    action.append(label, approve, feedback);
    box.append(action);
    return box;
  }

  async function load(message = "") {
    const current = ++generation;
    refresh.disabled = true;
    status.textContent = "読み込み中…";
    const countOnly = !panel.open;
    try {
      const data = await API.api(endpoint + (countOnly ? "?countOnly=1" : "?offset=" + offset));
      if (current !== generation) return;
      panel.hidden = false;
      counter.textContent = countText(data.total);
      if (!countOnly && offset && !data.items.length) {
        offset = Math.max(0, (Math.ceil(data.total / pageSize) - 1) * pageSize);
        return load(message);
      }
      list.replaceChildren(...(data.items || []).map(card));
      status.textContent = [message, data.total === 0 ? "承認待ちの企業はありません。" : ""].filter(Boolean).join(" ");
      controls.hidden = countOnly || data.total <= pageSize;
      prev.disabled = offset === 0;
      next.disabled = offset + pageSize >= data.total;
      page.textContent = (offset + 1) + "〜" + Math.min(offset + pageSize,data.total) + "件";
    } catch (err) {
      if (current !== generation) return;
      if (err?.status === 403 || err?.code === "forbidden") { panel.hidden = true; return; }
      panel.hidden = false;
      list.replaceChildren();
      counter.textContent = "件数を取得できません";
      status.textContent = [message,"一覧を取得できませんでした。更新してお試しください。"].filter(Boolean).join(" ");
      controls.hidden = true;
    } finally {
      if (current === generation) refresh.disabled = false;
    }
  }
  refresh.addEventListener("click", () => load());
  prev.addEventListener("click", () => { offset = Math.max(0,offset - pageSize); void load(); });
  next.addEventListener("click", () => { offset += pageSize; void load(); });
  panel.addEventListener("toggle", () => { if (panel.open) { offset = 0; void load(); } });
  void load();
}

import { pressPage, pressKey, trackingLink } from "./marketing-campaign-links.js";

import { mountDailyTrend } from "./marketing-campaign-trend.js";

const endpoint = "/api/marketing/campaigns";
const metricLabels = { prViews: "PR閲覧数", visits: "LP訪問数", registrations: "会員登録数", inquiries: "問い合わせ数" };
const size = 10;
const $ = id => document.getElementById("campaign-" + id);
const node = (tag, text) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  return el;
};
const hint = err => err?.body?.hint || err?.hint || "保存できませんでした。入力内容を確認してもう一度お試しください。";

export function mountCampaigns() {
  const create = $("create"), edit = $("edit"), dialog = $("detail");
  const api = (...args) => window.API.api(...args);
  const trend = mountDailyTrend(metricLabels, id => api(endpoint + "?trend=" + encodeURIComponent(id)));
  let items = [], page = 0, canSave = false, loadedAt = 0, listGeneration = 0, editItem;
  let createRequest, saving = false, listPending;
  const cached = new Map(), pending = new Map();
  const readValues = form => ({ pressUrl: form.elements.pressUrl.value.trim(), lpUrl: form.elements.lpUrl.value.trim() });

  function controls() {
    for (const input of create.querySelectorAll("input")) input.disabled = saving;
    create.querySelector("[type=submit]").disabled = !canSave || saving;
    edit.querySelector("[type=submit]").disabled = !canSave || saving;
    for (const input of dialog.querySelectorAll("input[name]")) input.disabled = !canSave || saving;
    $("close").disabled = saving;
  }
  function measure(rows) {
    const needed = rows.filter(r => (r.pressUrl || r.lpUrl) && !cached.has(r.id) && !pending.has(r.id));
    if (!needed.length) return;
    const generation = listGeneration;
    needed.forEach(row => pending.set(row.id, row.version));
    api(endpoint + "?metrics=" + needed.map(row => row.id).join(",")).then(result => {
      if (generation !== listGeneration) return;
      for (const row of needed) {
        cached.set(row.id, result.metrics?.find(m => m.id === row.id && m.version === row.version) || {});
      }
    }).catch(() => {
      if (generation === listGeneration) needed.forEach(row => cached.set(row.id, {}));
    }).finally(() => {
      if (generation !== listGeneration) return;
      needed.forEach(row => pending.delete(row.id));
      updateCells();
    });
  }
  function updateCells() {
    for (const cell of $("results").querySelectorAll("[data-metric]")) {
      const value = cached.get(cell.dataset.id)?.[cell.dataset.metric];
      const measured = Number.isSafeInteger(value) && value >= 0;
      cell.textContent = measured ? value.toLocaleString("ja-JP") : pending.has(cell.dataset.id) ? "集計中…" : "未計測";
      cell.classList.toggle("campaign-empty", !measured);
    }
  }
  function openDetail(item) {
    editItem = item;
    $("detail-title").textContent = item.title;
    edit.elements.pressUrl.value = item.pressUrl || "";
    edit.elements.lpUrl.value = item.lpUrl || "";
    edit.elements.archived.checked = item.archived;
    $("edit-status").textContent = canSave ? "" : "閲覧専用です。";
    updateTracking();
    controls();
    dialog.showModal();
    trend.open(item);
  }
  function updateTracking() {
    const { pressUrl, lpUrl } = readValues(edit);
    const url = trackingLink(pressUrl, lpUrl);
    $("attribution").hidden = !url;
    $("tracking-url").value = url;
  }
  edit.oninput = updateTracking;
  $("tracking-url").onfocus = () => $("tracking-url").select();
  $("close").onclick = () => dialog.close();
  dialog.oncancel = e => { if (saving) e.preventDefault(); };

  function draw() {
    const filter = $("filter").value;
    const term = $("search").value.trim().normalize("NFKC").toLowerCase();
    const filtered = items.filter(row => {
      const group = row.archived ? "hidden" : row.pressUrl || row.lpUrl ? "public" : "pending";
      if (filter !== group) return false;
      return [row.title, row.pressUrl, row.lpUrl].some(v => v?.normalize("NFKC").toLowerCase().includes(term));
    });
    const results = $("results");
    results.replaceChildren();
    if (!filtered.length) {
      results.append(node("p", term ? "検索条件に一致する施策はありません。" :
        filter === "public" ? "公開URLを登録すると、ここに施策が表示されます。" : "該当する施策はありません。"));
      return;
    }
    const pages = Math.ceil(filtered.length / size);
    page = Math.min(page, pages - 1);
    const rows = filtered.slice(page * size, (page + 1) * size);
    const table = node("table"), head = table.createTHead().insertRow();
    table.className = "of-table campaign-table";
    table.setAttribute("aria-label", "施策ごとの効果測定");
    for (const label of ["タイトル", "公開ページ", ...Object.values(metricLabels)]) {
      const th = node("th", label); th.scope = "col"; head.append(th);
    }
    const body = table.createTBody();
    for (const row of rows) {
      const tr = body.insertRow(), title = node("button", row.title);
      title.type = "button"; title.className = "campaign-title"; title.onclick = () => openDetail(row);
      tr.insertCell().append(title);
      const links = node("div"); links.className = "campaign-links";
      for (const [label, url] of [["PR", row.pressUrl], ["LP", row.lpUrl]]) {
        if (!url) continue;
        const a = node("a", label); a.href = url; a.target = "_blank"; a.rel = "noopener noreferrer"; links.append(a);
      }
      if (!links.childElementCount) links.textContent = "未登録";
      tr.insertCell().append(links);
      for (const [key, label] of Object.entries(metricLabels)) {
        const cell = tr.insertCell();
        cell.dataset.id = row.id; cell.dataset.metric = key; cell.dataset.label = label;
      }
    }
    results.append(table);
    if (pages > 1) {
      const nav = node("nav"); nav.className = "mkt-list-pagination"; nav.setAttribute("aria-label", "施策一覧のページ");
      const change = (label, next) => {
        const button = node("button", label); button.className = "of-btn sec"; button.disabled = next < 0 || next >= pages;
        button.onclick = () => { page = next; draw(); }; return button;
      };
      nav.append(change("前へ", page - 1), node("span", (page + 1) + " / " + pages), change("次へ", page + 1)); results.append(nav);
    }
    measure(rows);
    updateCells();
  }
  function refresh(force = false) {
    if (!force && (listPending || Date.now() - loadedAt < 60000)) return listPending;
    const generation = ++listGeneration;
    $("list-status").textContent = "施策を読み込み中…";
    listPending = (async () => {
      const collected = new Map();
      let more, n = 0, partial = false, writable;
      do {
        const result = await api(n ? endpoint + "?page=" + n : endpoint);
        if (generation !== listGeneration) return;
        if (!Array.isArray(result.items)) throw Error("list_unavailable");
        for (const row of result.items) collected.set(row.id, row);
        writable = result.canSave === true;
        partial ||= result.partial === true;
        more = result.more; n++;
      } while (more);
      items = [...collected.values()];
      loadedAt = Date.now(); canSave = writable;
      cached.clear(); pending.clear();
      $("list-status").textContent = [!canSave && "閲覧専用です。", partial && "以前の施策に関連するLPを一部取得できませんでした。"].filter(Boolean).join(" ");
      controls(); draw();
    })().catch(() => {
      if (generation === listGeneration) {
        $("list-status").textContent = "施策一覧を取得できませんでした。ページを開き直してください。";
        pending.clear(); updateCells();
      }
    }).finally(() => { if (generation === listGeneration) listPending = null; });
    return listPending;
  }
  $("search").oninput = $("filter").onchange = () => { page = 0; draw(); };

  async function save(form) {
    if (saving || !canSave) return;
    const isNew = form === create, message = isNew ? $("notice") : $("edit-status");
    const values = readValues(form);
    const changeLinks = isNew || (editItem.pressUrl || "") !== values.pressUrl || (editItem.lpUrl || "") !== values.lpUrl;
    if (!changeLinks && editItem.archived === edit.elements.archived.checked) { dialog.close(); return; }
    if (changeLinks && ((!values.pressUrl && !values.lpUrl) || (values.pressUrl && !pressPage(values.pressUrl)))) {
      message.textContent = values.pressUrl ? "PR TIMESの記事の公開URLを入力してください。" : "どちらか一方のURLを入力してください。";
      form.elements.pressUrl.focus(); return;
    }
    if (isNew) {
      const press = values.pressUrl && pressKey(pressPage(values.pressUrl));
      const sameArticle = press && items.find(row => row.pressUrl && pressKey(row.pressUrl) === press);
      const standaloneLP = values.lpUrl && items.find(row => !row.pressUrl && row.lpUrl === values.lpUrl);
      const existing = sameArticle || standaloneLP;
      if (existing) {
        openDetail(existing);
        if (values.pressUrl && !existing.pressUrl) edit.elements.pressUrl.value = values.pressUrl;
        if (values.lpUrl && !existing.lpUrl) edit.elements.lpUrl.value = values.lpUrl;
        updateTracking();
        $("edit-status").textContent = "登録済みの施策です。URLを確認して保存できます。"; return;
      }
      const signature = JSON.stringify(values);
      if (createRequest?.signature !== signature) createRequest = { signature, id: crypto.randomUUID() };
    }
    const item = isNew ? { id: createRequest.id, version: null } : editItem;
    saving = true; controls(); message.textContent = "保存中…";
    try {
      await api(endpoint, { method: "POST", body: { ...(changeLinks ? values : {}), id: item.id, version: item.version,
        ...(isNew ? {} : { archived: edit.elements.archived.checked }) } });
      if (isNew) { create.reset(); createRequest = null; }
      else dialog.close();
      $("notice").textContent = isNew ? "公開URLを登録しました。" : "施策を更新しました。";
      const visibility = (values.pressUrl || values.lpUrl) ? "public" : "pending";
      $("filter").value = !isNew && edit.elements.archived.checked ? "hidden" : visibility;
      $("search").value = ""; page = 0;
      await refresh(true);
    } catch (err) {
      message.textContent = hint(err);
      if (err?.status === 409 || err?.body?.error === "conflict") await refresh(true);
    } finally { saving = false; controls(); }
  }
  for (const form of [create, edit]) form.onsubmit = e => { e.preventDefault(); save(form); };
  return { refresh };
}

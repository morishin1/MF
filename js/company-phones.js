(() => {
  const el = (id) => document.getElementById(id);
  const esc = KPLayout.esc;
  const search = el("phone-search");
  const add = el("phone-add");
  const list = el("phone-list");
  const status = el("phone-status");
  const retry = el("phone-retry");
  const dialog = el("phone-dialog");
  const form = el("phone-form");
  const number = el("phone-number");
  const assignee = el("phone-assignee");
  const model = el("phone-model");
  const formError = el("phone-form-error");
  const save = el("phone-save");
  const cancel = el("phone-cancel");

  const compact = (value) => String(value || "").normalize("NFKC").toLowerCase().replace(/[\s-]/g, "");
  const noAssignee = { in_stock: "未割当", returned: "返却済み" };
  let phones = [];
  let canManage = false;
  let editing = null;
  let saving = false;

  el("info-tabs").innerHTML = KPLayout.infoTabs("company_phones");
  KPLayout.init({ active: "company_phones", roles: ["member", "admin", "owner"] })
    .then((ctx) => { if (ctx) load(); });

  search.addEventListener("input", render);
  retry.addEventListener("click", load);
  add.addEventListener("click", () => openEditor(null));
  list.addEventListener("click", (event) => {
    const id = event.target.closest("[data-edit]")?.dataset.edit;
    const phone = phones.find((entry) => entry.id === id);
    if (phone) openEditor(phone);
  });
  cancel.addEventListener("click", () => dialog.close());
  dialog.addEventListener("cancel", (event) => { if (saving) event.preventDefault(); });
  form.addEventListener("submit", submit);

  async function load() {
    status.textContent = "読み込み中…";
    list.replaceChildren();
    search.disabled = true;
    add.hidden = true;
    retry.hidden = true;
    try {
      ({ phones, canManage } = await API.api("/api/assets?view=company-phones"));
      search.disabled = false;
      add.hidden = !canManage;
      render();
    } catch (error) {
      status.textContent = error.hint || "社内携帯の一覧を取得できませんでした。";
      retry.hidden = error.status === 403;
    }
  }

  function render() {
    const query = compact(search.value);
    const matching = phones.filter((phone) =>
      [phone.number, phone.assigneeName, phone.model].some((value) => compact(value).includes(query)));
    status.textContent = matching.length ? `${matching.length} 件`
      : query ? "該当する携帯が見つかりません。" : "表示できる携帯がありません。";
    list.innerHTML = matching.length ? `
      <div class="table-scroll">
        <table class="kp-items phone-table">
          <thead><tr>
            <th scope="col">使用者</th><th scope="col">電話番号</th><th scope="col">機種</th>
            ${canManage ? '<th scope="col" aria-label="操作"></th>' : ""}
          </tr></thead>
          <tbody>${matching.map((phone) => `
            <tr>
              <td>${esc(phone.assigneeName || noAssignee[phone.status] || "未割当")}</td>
              <td><a class="phone-number" href="tel:${esc(phone.number)}">${esc(phone.number)}</a></td>
              <td>${esc(phone.model || "未登録")}</td>
              ${canManage ? `<td><button type="button" class="btn btn-secondary btn-sm" data-edit="${esc(phone.id)}" aria-label="${esc(phone.assigneeName || phone.number)}の携帯を編集">編集</button></td>` : ""}
            </tr>`).join("")}</tbody>
        </table>
      </div>` : "";
  }

  async function openEditor(phone) {
    if (!canManage || dialog.open) return;
    editing = phone;
    form.reset();
    formError.textContent = "";
    save.disabled = true;
    assignee.replaceChildren();
    el("phone-dialog-title").textContent = phone ? "携帯を編集" : "携帯を追加";
    number.value = phone?.number || "";
    model.value = phone?.model || "";
    dialog.showModal();
    try {
      const { employees } = await API.listEmployees();
      if (!dialog.open || editing !== phone) return;
      const options = (employees || []).filter((employee) => ["active", "leaving"].includes(employee.status));
      assignee.add(new Option("未割当", ""));
      for (const employee of options) {
        assignee.add(new Option(employee.display_name, employee.id));
      }
      if (phone?.assigneeId && !options.some((employee) => employee.id === phone.assigneeId)) {
        assignee.add(new Option(phone.assigneeName, phone.assigneeId));
      }
      assignee.value = phone?.assigneeId || "";
      save.disabled = false;
    } catch (error) {
      if (dialog.open && editing === phone) {
        formError.textContent = error.hint || "使用者の一覧を取得できませんでした。";
      }
    }
  }

  async function submit(event) {
    event.preventDefault();
    if (saving || save.disabled || !canManage) return;
    const parts = /^(0[6789]0)(\d{4})(\d{4})$/.exec(compact(number.value));
    if (!parts) {
      formError.textContent = "携帯電話番号を入力してください。";
      number.focus();
      return;
    }
    const identifier = parts.slice(1).join("-");
    if (phones.some((phone) => phone.number === identifier && phone.id !== editing?.id)) {
      formError.textContent = "この電話番号は登録済みです。";
      number.focus();
      return;
    }

    const asset = { name: model.value.trim() || "社内携帯", identifier };
    const assignedTo = assignee.value || null;
    if (assignedTo !== (editing?.assigneeId || null)) {
      asset.assignedTo = assignedTo;
      if (assignedTo) asset.returnedOn = null;
    }
    saving = true;
    save.disabled = cancel.disabled = true;
    formError.textContent = "";
    try {
      if (editing) await API.updateAsset({ ...asset, id: editing.id });
      else await API.createAsset({ ...asset, kind: "phone" });
      dialog.close();
      await load();
    } catch (error) {
      formError.textContent = error.hint || "携帯の情報を保存できませんでした。";
    } finally {
      saving = false;
      save.disabled = cancel.disabled = false;
    }
  }
})();

// GET    /api/assets            … 貸与品・アカウントの一覧
//          管理者・人事は全件、本人は自分に貸与されているものだけ（RLSが決める）
// POST   /api/assets            … 追加
// PATCH  /api/assets {id, ...}  … 更新（貸出・返却もここ）
// DELETE /api/assets?id=...     … 削除

import { json, readJson, methodNotAllowed } from "../../lib/http.js";
import { requireUser } from "../../lib/auth.js";
import { gwContext, canManageHr } from "../../lib/gw.js";
import { admin, userClient } from "../../lib/supabase.js";
import { requireMfa } from "../../lib/mfa.js";
import { isLeftEmployee } from "../../lib/left-gate.js";

const KINDS = ["pc", "phone", "mobile_line", "account", "key", "other"];
const STATUSES = ["in_stock", "assigned", "returned", "disposed"];

const FIELDS =
  "id, tenant_id, kind, name, identifier, assigned_to, assigned_on, returned_on, status, note, vendor, monthly_fee_ex_tax, renewal_month, renewal_confidence, contract_note, created_at";
const WITH_NAMES = `${FIELDS}, assignee:gw_employees(id, display_name, department)`;

export default async function handler(req, res) {
  const phoneDirectory = req.method === "GET"
    && new URL(req.url, "http://localhost").searchParams.get("view") === "company-phones";
  if (phoneDirectory) res.setHeader("Cache-Control", "private, no-store");

  const user = await requireUser(req, res);
  if (!user) return;

  const ctx = await gwContext(user.id);
  if (!ctx.tenantId) return json(res, 403, { error: "no_membership" });
  if (phoneDirectory) return listCompanyPhones(req, res, user, ctx);

  const sb = userClient(req);

  if (req.method === "GET") {
    const { data, error } = await sb
      .from("gw_assets")
      .select(WITH_NAMES)
      .eq("tenant_id", ctx.tenantId)
      .order("status", { ascending: true })
      .order("name", { ascending: true })
      .limit(500);
    if (error) return json(res, 500, { error: "db_query_failed", detail: error.message });
    return json(res, 200, { assets: data || [], canManage: canManageHr(ctx) });
  }

  if (!canManageHr(ctx)) return json(res, 403, { error: "forbidden" });

  if (req.method === "POST") {
    const body = await readJson(req);
    const row = normalize(body);
    if (row.error) return json(res, 400, row);
    if (!row.value.name) return json(res, 400, { error: "invalid_body", detail: "name は必須です" });

    const { data, error } = await sb
      .from("gw_assets")
      .insert({ ...row.value, tenant_id: ctx.tenantId })
      .select(WITH_NAMES)
      .single();
    if (error) return json(res, error.code === "42501" ? 403 : 500, { error: "db_insert_failed", detail: error.message });
    return json(res, 200, { asset: data });
  }

  if (req.method === "PATCH") {
    const body = await readJson(req);
    if (!body?.id) return json(res, 400, { error: "invalid_body", required: ["id"] });
    const row = normalize(body, { partial: true });
    if (row.error) return json(res, 400, row);

    let update = sb
      .from("gw_assets")
      .update({ ...row.value, updated_at: new Date().toISOString() })
      .eq("id", body.id)
      .eq("tenant_id", ctx.tenantId);
    if (body.phoneContract !== undefined) update = update.eq("kind", "phone");
    const { data, error } = await update.select(WITH_NAMES).maybeSingle();
    if (error) return json(res, error.code === "42501" ? 403 : 500, { error: "db_update_failed", detail: error.message });
    if (!data) return json(res, 404, { error: "asset_not_found" });
    return json(res, 200, { asset: data });
  }

  if (req.method === "DELETE") {
    const id = new URL(req.url, "http://localhost").searchParams.get("id");
    if (!id) return json(res, 400, { error: "invalid_query", required: ["id"] });

    const { data, error } = await sb
      .from("gw_assets")
      .delete()
      .eq("id", id)
      .eq("tenant_id", ctx.tenantId)
      .select("id")
      .maybeSingle();
    if (error) return json(res, error.code === "42501" ? 403 : 500, { error: "db_delete_failed", detail: error.message });
    if (!data) return json(res, 404, { error: "asset_not_found" });
    return json(res, 200, { ok: true, id });
  }

  return methodNotAllowed(res, ["GET", "POST", "PATCH", "DELETE"]);
}

async function listCompanyPhones(req, res, user, ctx) {
  if (!["active", "leaving"].includes(ctx.employee?.status)
      || ctx.roles.some((role) => ["labor_advisor", "tax_advisor"].includes(role))) {
    return json(res, 403, { error: "forbidden", hint: "在籍中の社内メンバーが利用できます。" });
  }
  if (!(await requireMfa(req, res, ctx, user))) return;

  // 同じ会社の携帯について、連絡先と回線契約の項目だけを返す。
  const canManage = canManageHr(ctx);
  let query = admin().from("gw_assets")
    .select("id, name, identifier, status, phone_contract, assignee:gw_employees(id, tenant_id, display_name, status, left_on)")
    .eq("tenant_id", ctx.tenantId)
    .eq("kind", "phone")
    .not("identifier", "is", null);
  query = canManage ? query.neq("status", "disposed") : query.eq("status", "assigned");
  const { data, error } = await query.order("identifier").order("id").limit(500);
  if (error) return json(res, 500, { error: "db_query_failed", hint: "社内携帯の一覧を取得できませんでした。" });

  const phones = [];
  for (const row of data || []) {
    // 同じ台帳で管理するシリアル番号は、通話できる番号の一覧から外す。
    const digits = row.identifier.normalize("NFKC").replace(/[-\s]/g, "");
    const parts = /^(0[6789]0)(\d{4})(\d{4})$/.exec(digits);
    if (!parts) continue;
    const assignee = row.assignee?.tenant_id === ctx.tenantId ? row.assignee : null;
    if (!canManage && (!assignee || !["active", "leaving"].includes(assignee.status) || isLeftEmployee(assignee))) continue;
    phones.push({
      id: row.id,
      number: parts.slice(1).join("-"),
      model: row.name === "社内携帯" ? null : row.name,
      assigneeName: assignee?.display_name || null,
      contract: normalizePhoneContract(row.phone_contract).value ?? null,
      ...(canManage ? { assigneeId: assignee?.id || null, status: row.status } : {}),
    });
  }
  return json(res, 200, { phones, canManage });
}

function normalize(body, { partial = false } = {}) {
  const v = {};
  const has = (k) => body[k] !== undefined;

  if (!partial || has("name")) v.name = String(body.name ?? "").trim();
  if (has("identifier")) v.identifier = body.identifier ? String(body.identifier).trim() : null;
  if (has("note")) v.note = body.note ? String(body.note) : null;
  if (has("vendor")) v.vendor = body.vendor ? String(body.vendor).trim().slice(0, 200) : null;
  if (has("contractNote")) v.contract_note = body.contractNote ? String(body.contractNote).trim().slice(0, 2000) : null;
  if (has("monthlyFeeExTax")) {
    const raw = body.monthlyFeeExTax;
    if (raw === "" || raw === null) v.monthly_fee_ex_tax = null;
    else {
      const n = Number(raw);
      if (!Number.isFinite(n) || n < 0 || n > 9999999999.99)
        return { error: "invalid_fee", detail: "月額は0以上の金額で入力してください" };
      v.monthly_fee_ex_tax = Math.round(n * 100) / 100;
    }
  }
  if (has("renewalMonth")) {
    const raw = String(body.renewalMonth ?? "").trim();
    if (!raw) v.renewal_month = null;
    else if (/^\d{4}-(0[1-9]|1[0-2])$/.test(raw)) v.renewal_month = raw + "-01";
    else return { error: "invalid_renewal_month", detail: "更新月はYYYY-MM形式で指定してください" };
  }
  if (has("renewalConfidence")) {
    if (!["unconfirmed", "estimated", "confirmed"].includes(body.renewalConfidence))
      return { error: "invalid_renewal_confidence", detail: "更新月の確認状態が不正です" };
    v.renewal_confidence = body.renewalConfidence;
  }
  if (has("assignedOn")) v.assigned_on = body.assignedOn || null;
  if (has("returnedOn")) v.returned_on = body.returnedOn || null;

  if (has("kind")) {
    if (!KINDS.includes(body.kind)) return { error: "invalid_kind", detail: KINDS.join(", ") };
    v.kind = body.kind;
  }
  if (has("phoneContract")) {
    if ((!partial || has("kind")) && body.kind !== "phone") {
      return { error: "invalid_kind", hint: "回線契約は社内携帯に登録できます。" };
    }
    const contract = normalizePhoneContract(body.phoneContract);
    if (contract.error) return contract;
    v.phone_contract = contract.value;
  }
  if (has("status")) {
    if (!STATUSES.includes(body.status)) return { error: "invalid_status", detail: STATUSES.join(", ") };
    v.status = body.status;
  }
  // 貸出先が変わったら、状態と日付も自然な値に揃える
  if (has("assignedTo")) {
    v.assigned_to = body.assignedTo || null;
    if (!has("status")) v.status = body.assignedTo ? "assigned" : "in_stock";
    if (body.assignedTo && !has("assignedOn")) v.assigned_on = new Date().toISOString().slice(0, 10);
    if (!body.assignedTo && !has("returnedOn")) v.returned_on = new Date().toISOString().slice(0, 10);
  }
  return { value: v };
}

function normalizePhoneContract(input) {
  if (input == null) return { value: null };
  const invalid = (hint) => ({ error: "invalid_phone_contract", hint });
  if (typeof input !== "object" || Array.isArray(input)) return invalid("契約情報の形式を確認してください。");

  const { carrier = "", plan = "", services = [], startsOn = "", endsOn = "",
    invoiceMonth = "", elapsedMonths = null } = input;
  if (typeof carrier !== "string" || carrier.length > 80 || typeof plan !== "string" || plan.length > 200
      || !Array.isArray(services) || services.length > 20
      || services.some((service) => typeof service !== "string" || service.length > 100)) {
    return invalid("通信会社・プラン・契約の内訳の長さを確認してください。");
  }

  const validDay = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
  if (![startsOn, endsOn].every((day) => day === "" || validDay(day))) {
    return invalid("契約開始日と満了日を確認してください。");
  }
  if (startsOn && endsOn && startsOn > endsOn) return invalid("満了日は開始日以降にしてください。");
  if (invoiceMonth !== "" && (typeof invoiceMonth !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(invoiceMonth))) {
    return invalid("請求書の利用月を確認してください。");
  }
  if (elapsedMonths !== null && (!invoiceMonth || !Number.isSafeInteger(elapsedMonths) || elapsedMonths < 0)) {
    return invalid("請求書の利用月と経過月数を入力してください。");
  }

  const value = {
    carrier: carrier.trim(), plan: plan.trim(), services: services.map((service) => service.trim()).filter(Boolean),
    startsOn, endsOn, invoiceMonth, elapsedMonths,
  };
  if (!(value.carrier || value.plan || value.services.length || startsOn || endsOn || invoiceMonth)) return { value: null };
  return { value };
}

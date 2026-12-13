import { requireUser } from "../../lib/auth.js";
import { canSell, gwContext } from "../../lib/gw.js";
import { json, methodNotAllowed, readJson } from "../../lib/http.js";
import { canAccessEightEngerDirectory } from "../../lib/sales-enger-scope.js";
import { isUuid } from "../../lib/sales.js";
import { admin } from "../../lib/supabase.js";

const messages = {
  application_changed: "この申請は更新されています。一覧を更新してください。",
  company_changed: "登録先の企業情報が変わりました。一覧を更新して確認してください。",
  membership_conflict: "このメールには別の企業との紐づけ、または停止中の登録があります。企業情報を確認してください。",
};

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (!["GET", "POST"].includes(req.method)) return methodNotAllowed(res, ["GET", "POST"]);
  const user = await requireUser(req, res);
  if (!user) return;
  const ctx = await gwContext(user.id);
  if (!canSell(ctx) || !canAccessEightEngerDirectory(ctx)) return json(res, 403, { error: "forbidden" });
  const db = admin().schema("enger");
  let response;
  if (req.method === "GET") {
    const query = new URL(req.url, "http://localhost").searchParams;
    const offset = Number(query.get("offset") || 0);
    if (!Number.isSafeInteger(offset) || offset < 0 || offset > 2147483647)
      return json(res, 400, { error: "invalid_page" });
    response = await db.rpc("list_sales_registrations", {
      p_tenant: ctx.tenantId, p_offset: offset, p_count_only: query.get("countOnly") === "1",
    });
  } else {
    const body = await readJson(req);
    if (!isUuid(body?.userId) || !isUuid(body?.applicationId) ||
        typeof body?.createCompany !== "boolean" ||
        (body.createCompany ? body.companyId !== null : !isUuid(body.companyId))) {
      return json(res, 400, { error: "invalid_request", hint: "承認する申請と登録先を選んでください。" });
    }
    response = await db.rpc("approve_sales_registration", {
      p_tenant: ctx.tenantId, p_actor: user.id, p_user: body.userId, p_application: body.applicationId,
      p_company: body.companyId, p_create: body.createCompany,
    });
  }
  if (!response.error) return json(res, 200, response.data);
  const { message, code } = response.error;
  if (code === "42501") return json(res, 403, { error: "forbidden" });
  if (Object.hasOwn(messages, message)) return json(res, 409, { error: message, hint: messages[message] });
  return json(res, 503, { error: "registration_unavailable", hint: "新着企業の情報を取得できませんでした。もう一度お試しください。" });
}

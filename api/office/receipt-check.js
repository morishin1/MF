import { json, readJson, methodNotAllowed } from "../../lib/http.js";
import { requireUser } from "../../lib/auth.js";
import { gwContext, canAccessOffice } from "../../lib/gw.js";
import { gwLog } from "../../lib/gw-audit.js";
import { receiptAccess, receiptCommand, runReceiptCommand } from "../../lib/office-receipt-check.js";

const hints = {
  stale: "他の担当者が更新しました。最新の結果を表示してください。",
  busy: "別のチェックを処理中です。少し待ってから最新の結果を表示してください。",
  missing_tab: "対象月か前月の支払いタブがありません。月とタブ名を確認してください。",
  format: "支払い表の見出しまたは対象行を確認してください。",
  incomplete: "未確認または回答待ちの項目が残っています。",
  unconfigured: "経営用の請求書連携が未設定です。",
  full: "保存先の行数が上限です。管理者にご連絡ください。",
  failed: "照合を完了できませんでした。最新の結果を表示し、必要に応じて再開してください。",
};

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "private, no-store");
  if (req.method !== "POST") return methodNotAllowed(res, ["POST"]);
  const user = await requireUser(req, res);
  if (!user) return;
  const ctx = await gwContext(user.id);
  if (!canAccessOffice(ctx)) return json(res, 403, { error: "forbidden" });
  if (process.env.VERCEL_ENV === "preview") return json(res, 403, { error:"preview", hint:"プレビューでは実データに接続しません。" });
  if (!receiptAccess(ctx, process.env.OFFICE_RECEIPT_TENANT_ID)) return json(res, 403, { error: "forbidden", hint: "経理・事務の権限と連携設定を確認してください。" });
  const cmd = receiptCommand(await readJson(req), ctx.employee);
  if (!cmd) return json(res, 400, { error: "invalid_request", hint: "月と操作を確認してください。" });
  try {
    const result = await runReceiptCommand(cmd, {
      key: process.env.OFFICE_RECEIPT_KEY, endpoint: process.env.OFFICE_RECEIPT_URL,
    });
    if (result.data) {
      if (cmd.action !== "read" && (cmd.action !== "next" || !result.data.pending)) await gwLog({
        tenantId: ctx.tenantId, actorId: ctx.employee.id, action: "office.receipt_" + cmd.action,
        target: cmd.month, detail: { version: result.data.version, row: cmd.row, decision: cmd.decision },
      });
      return json(res, 200, result.data);
    }
    const error = Object.hasOwn(hints, result.error) ? result.error : "failed";
    return json(res, ["busy","stale","incomplete"].includes(error) ? 409 : 503, { error, hint: hints[error] });
  } catch {
    return json(res, 503, { error: "receipt_check", hint: hints.failed });
  }
}

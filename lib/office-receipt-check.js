import { createHmac, randomUUID } from "node:crypto";
import { canOfficeFinance } from "./gw.js";

const id = /^[a-f0-9-]{36}$/;
const item = /^[a-f0-9]{32}$/;
const decisions = ["ok", "none", "waiting", ""];
const flags = ["received", "missing", "difference", "duplicate", "new", "review", "due"];
const str = (v, n = 120) => typeof v === "string" ? v.slice(0, n) : "";

export function receiptAccess(ctx, tenant) {
  return Boolean(tenant && ctx?.tenantId === tenant && ctx.employee?.tenant_id === tenant &&
    ctx.employee.id && canOfficeFinance(ctx));
}

export function receiptCommand(input, employee) {
  const { action, month, version, row, decision } = input || {};
  if (typeof month !== "string" || !/^20\d\d-(0[1-9]|1[012])$/.test(month)) return null;
  if (!["read", "start", "next", "review", "close"].includes(action)) return null;
  const payload = { action, month, actor: employee.id, name: str(employee.display_name, 60) || "担当者" };
  if (action !== "read") {
    if (typeof version !== "string" || !(id.test(version) || (action === "start" && version === ""))) return null;
    payload.version = version;
  }
  if (action === "review") {
    if (typeof row !== "string" || !item.test(row) || !decisions.includes(decision)) return null;
    Object.assign(payload, { row, decision });
  }
  return payload;
}

// Only the fields needed for reconciliation may cross the server/browser boundary.
export function receiptView(data, month) {
  if (data?.month !== month || !Array.isArray(data.rows) || data.rows.length > 2000 ||
      (!id.test(data.version) && !(data.version === "" && !data.rows.length))) throw Error("bad_result");
  const rows = data.rows.map(r => {
    if (!item.test(r.id) || !r.label || !Array.isArray(r.flags) || !r.flags.length ||
        !r.flags.every(f => flags.includes(f)) || !decisions.includes(r.decision)) throw Error("bad_row");
    return { id: r.id, label: str(r.label, 180), flags: r.flags, source: str(r.source, 50),
      previous: str(r.previous, 24), current: str(r.current, 24), due: str(r.due, 16),
      decision: r.decision, by: str(r.by, 60), at: str(r.at, 32) };
  });
  return { month, version: data.version, pending: data.pending === true, rows,
    scannedAt: str(data.scannedAt, 32), scannedBy: str(data.scannedBy, 60),
    closedAt: str(data.closedAt, 32), closedBy: str(data.closedBy, 60) };
}

export async function runReceiptCommand(command, config, send = fetch) {
  const { endpoint, key } = config;
  if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(endpoint || "") ||
      !/^[a-f0-9]{64}$/.test(key || "")) return { error: "unconfigured" };
  const payload = JSON.stringify({ ...command, nonce: randomUUID(), ts: Date.now() });
  const sig = createHmac("sha256", key).update(payload).digest("hex");
  // Apps Script ContentService redirects to a one-time Google URL for the response.
  const res = await send(endpoint, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ payload, sig }), signal: AbortSignal.timeout(48000) });
  if (!res.ok) throw Error("connection_failed");
  const value = await res.json();
  if (value?.error) return { error: String(value.error) };
  return { data: receiptView(value, command.month) };
}

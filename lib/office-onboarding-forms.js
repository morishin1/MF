import { createHash, randomUUID } from "node:crypto";
import { PDFDict, PDFDocument, PDFName } from "pdf-lib";
import { cleanFilename } from "./hr-docs.js";
import { MEMBER_DOC_MAX_BYTES } from "./member-documents.js";
import { validDate } from "./office-legalsign.js";

const filenames = new Map([
  ["nda", "入社時秘密保持誓約書.pdf"], ["privacy", "個人情報取扱い同意書_社員用.pdf"],
  ["guarantor", "身元保証書.pdf"], ["number", "マイナンバー提供確認同意書.pdf"], ["bank", "給与振込口座情報登録用紙.pdf"],
]);
const checkKeys = new Set(["nda","privacy","orientation","requested","guarantor","number","bank","contractConfirmed","guarantorNotRequired","intakeConfirmed","laborConfirmed","preparationConfirmed"]);
export const isOnboardingCase = row => ["onboarding", "parttime"].includes(row.category);
function fail(status, hint) { throw Object.assign(new Error(hint), {status, hint}); }

export function updateOnboardingCheck(row, key, checked) {
  if (!isOnboardingCase(row) || !checkKeys.has(key) || typeof checked !== "boolean") fail(400, "入社手続きのチェック項目を確認してください。");
  return {...row.onboarding_checks, [key]: checked, ...(key==="contractConfirmed"?{contractConfirmedAt:checked?new Date().toISOString():null}:{})};
}

export function updateOnboardingSheet(row, fields) {
  if (!isOnboardingCase(row) || !fields || typeof fields !== "object" || Array.isArray(fields) || !Object.keys(fields).length)
    fail(400, "保存する入社手続きの項目を確認してください。");
  const checks = {...row.onboarding_checks};
  for (const [key,value] of Object.entries(fields)) {
    if (checkKeys.has(key) && typeof value === "boolean") {
      checks[key] = value;
      if(key==="contractConfirmed")checks.contractConfirmedAt=value?new Date().toISOString():null;
    }
    else if (key === "startDate" && (value === "" || validDate(value))) checks.startDate = value;
    else if (key === "staff" && typeof value === "string" && value.trim().length <= 80) checks.staff = value.trim();
    else fail(400, "入社日、Office担当、チェック項目の入力内容を確認してください。");
  }
  return checks;
}

export async function onboardingTemplate(sb, tenant, key) {
  if (!filenames.has(key)) fail(404, "指定された入社書式が見つかりません。");
  const {data, error} = await sb.from("gw_office_onboarding_templates").select("pdf")
    .eq("tenant_id", tenant).eq("form_key", key).maybeSingle();
  if (error) throw error;
  if (!data) fail(404, "この会社の入社書式が登録されていません。");
  if (typeof data.pdf !== "string" || !data.pdf.startsWith("\\x255044462d")) fail(503, "書式PDFを読み込めません。");
  return {filename: filenames.get(key), bytes: Buffer.from(data.pdf.slice(2), "hex")};
}

const sha256 = bytes => createHash("sha256").update(bytes).digest("hex");
async function appendPledge(contract, pledge) {
  let doc;
  try { doc = await PDFDocument.load(contract, {updateMetadata:false}); }
  catch { fail(400, "パスワード保護のない、署名前の確定版PDFを選んでください。"); }
  const name = PDFName.of;
  const form = doc.catalog.lookupMaybe(name("AcroForm"), PDFDict);
  if (form?.has(name("XFA")) || doc.catalog.has(name("Perms")) || doc.context.enumerateIndirectObjects().some(([,obj]) =>
    obj instanceof PDFDict && (obj.has(name("ByteRange")) || obj.get(name("Type")) === name("Sig") || obj.get(name("FT")) === name("Sig"))))
    fail(400, "電子署名や特殊なフォームを含むPDFです。署名前の確定版を通常のPDFで登録してください。");
  const appendix = await PDFDocument.load(pledge);
  for (const page of await doc.copyPages(appendix, appendix.getPageIndices())) doc.addPage(page);
  const bytes = Buffer.from(await doc.save({updateFieldAppearances:false}));
  if (bytes.length > MEMBER_DOC_MAX_BYTES) fail(400, "送付用PDFが10MBを超えます。労働契約書のサイズを確認してください。");
  return bytes;
}

export async function createOnboardingPacket(sb, resources, row, sourceId, actor, at) {
  const source = row.files.find(f => f.id === sourceId && f.kind === "document" && !f.contractSourceId);
  if (!isOnboardingCase(row) || !source) fail(400, "対象者の署名前の労働契約書PDFを選んでください。");
  const {bytes: pledge} = await onboardingTemplate(sb, row.tenant_id, "nda");
  const pledgeHash = sha256(pledge);
  const existing = row.files.find(f => f.contractSourceId === source.id && f.pledgeHash === pledgeHash);
  if (existing) return {file:existing};
  const storage = sb.storage.from(resources.bucket);
  const prefix = row.tenant_id + "/" + row.id + "/";
  const {data, error} = await storage.download(prefix + source.id + ".pdf");
  if (error || !data) fail(503, "登録済みの労働契約書を取得できませんでした。");
  const contract = Buffer.from(await data.arrayBuffer());
  if (source.sha256 && sha256(contract) !== source.sha256) fail(409, "登録済みの労働契約書の版を確認してください。");
  const bytes = await appendPledge(contract, pledge), id = randomUUID(), path = prefix + id + ".pdf";
  const file = {id, name:cleanFilename(row.party_name + "_労働契約書・入社時秘密保持誓約書.pdf"),
    kind:"document", at, actor, sha256:sha256(bytes), contractSourceId:source.id, pledgeHash};
  const uploaded = await storage.upload(path, bytes, {contentType:"application/pdf", upsert:false});
  if (uploaded.error) fail(503, "送付用PDFを保存できませんでした。");
  return {file, newPath:path};
}

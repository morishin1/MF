import { createHash } from "node:crypto";

// 完了判定は画面のチェック状態ではなく、再取得した月次記録とタスクから計算する。
export function inspectInvoice(r, task, waiting, board, candidate, sheetFailed, today) {
  const m=r.marks;
  const missing=[];
  if(!r.progressId) missing.push("月次進捗を登録");
  if(!m.timesheet_received) missing.push("勤務表を受領");
  if(!m.work_confirmed) missing.push("稼働を確認");
  if(r.usesVendor&&!m.bp_invoice_received) missing.push("BP請求書を受領");
  if(r.check) missing.push("月次業務の警告を確認");
  if(waiting) missing.push("引継ぎの受諾を確認");
  if(sheetFailed) missing.push("月初シートの接続を確認");
  if(["取得失敗","要照合","未照合","回収不能"].includes(board)) missing.push("Boardの状況を照合");
  const billed=["請求済","一部入金済","入金済"].includes(board);
  if(!m.board_created && !billed) missing.push("Boardで作成状況を確認");
  if(["未請求","請求OK"].includes(board)) missing.push("Boardの請求状況を確認");
  if(!m.sent) missing.push("送付履歴を確認");
  if(candidate?.sent==="済"&&!m.sent) missing.push("シートと送付記録を照合");
  if(task && task.status!=="done") missing.push("タスクを完了");
  const needsAssignment=!m.sent && !billed && !m.board_created && !task;
  if(needsAssignment || (task && !task.assignee_id)) missing.unshift("担当者を設定");
  if(needsAssignment || (task && !task.due_on)) missing.push("対応期限を設定");
  const version=createHash("sha256").update(JSON.stringify([
    r.progressId,r.employeeId,r.siteContractId,m,board,candidate,task?.updated_at,task?.assignee_id,task?.status,task?.due_on,waiting,r.check
  ])).digest("hex");
  const due=task?.due_on;
  const priority=due && due<today?0:due===today?1:!due?2:3;
  return {missing,version,priority};
}

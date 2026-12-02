# 週間シフト・業務委託請求書受付
- 対象：在籍中のアルバイト、業務委託。業務委託は時間管理が契約上必要な場合に使用し、雇用と同じ指揮命令を前提にしない。
- 本人: /work-pay.html?mode=shifts, /work-pay.html?mode=invoices
- Office: /work-pay.html?mode=shifts&office=1, /work-pay.html?mode=invoices&office=1
- DB: db/office_shift_invoice_intake_20261202.sql。既存勤怠や支払台帳を書き換えない。既存の請求・支払へはOfficeが受領確認後に登録（自動転記・支払済同期は後続）。DB適用は本番前の承認後。
- シフト15分、実績は分単位（秒の端数も保持）。休日を明示。本人提出後の変更はOffice。承認済み時間外は許可された時間帯に追加。残業未申請も打刻を削除・減額しない。
- 申請と請求書は本人と既存のOffice権限で制限。PDFは非公開専用バケット。
- 今回は画面内アラート。Slack通知・提出期日設定・給与連携・請求支払連携・CSVは未実装。翌週は週選択で確認する。
- 確認: node test/weekly-work-pay.mjs。ステージ環境でSQLを適用後、本人/別人/Officeの認証テスト、PDF upload/download、差戻し/再提出、シフト承認、時間外承認、打刻照合を実施。中尾さんのアカウントは本人特定後に既存名簿で登録。
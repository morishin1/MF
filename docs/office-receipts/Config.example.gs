// Copy as Config.gs in the owner's private standalone project only.
const ZONE='Asia/Tokyo';
const OWNER='owner@example.invalid';
const BOOK='PAYMENT_BOOK_ID', FORM='BP_RESPONSES_BOOK_ID';
const BP_TAB=-1, RECEIPT_TAB=-1;
const ROUTES=[]; // [{from:'billing@example.invalid',has:['請求書'],key:'支払い一覧の名称'}]
const COLS=['支払月（仮・修正可）','支払い表の名称（修正可）','請求額（円）','確認区分','受信日','差出人','件名','原本PDF','メール','支払期限候補','請求番号候補','資料キー','取込ID','抽出メモ'];

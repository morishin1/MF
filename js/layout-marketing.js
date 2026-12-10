// layout.js — グループウェア共通レイアウト。
//
// 役割:
//   - ログイン確認と、権限（appRole）による画面の振り分け
//   - トップバーとナビゲーションの描画
//       メンバー  … 画面下のタブ4つ（スマホ優先）
//       管理者/経営者 … 左サイドメニュー
//       社労士    … 許可された画面のみ
//
// 使い方（各HTMLの末尾）:
//   <script src="js/api-client.js"></script>
//   <script src="js/layout.js"></script>
//   <script>
//     KPLayout.init({ active: 'home', roles: ['member','admin','owner'] })
//       .then(ctx => { if (ctx) start(ctx); });
//   </script>
//
// 既存の app.html / admin.html はこのファイルを読み込まない。会計画面は
// 独立して動くまま維持し、グループウェア側からはメニュー項目として参照する。

(function () {
  // スマートフォンでも、ホームから日々の業務へ移動できる。
  const MEMBER_NAV = [
    { key: "home", href: "home.html", label: "ホーム", icon: "dashboard", ready: true },
    { key: "timecard", href: "timecard.html", label: "勤怠", icon: "schedule", ready: true, match: ["requests", "expenses", "workflow"] },
    { key: "schedule", href: "calendar.html", label: "業務管理", icon: "calendar_month", ready: true, match: ["tasks", "booking"] },
    { key: "nippo", href: "nippo.html", label: "日報", icon: "edit_note", ready: true },
    { key: "messages", href: "messages.html", label: "Q&A", icon: "quiz", ready: true },
    { key: "menu", href: "menu.html", label: "メニュー", icon: "apps", ready: true },
  ];

  /**
   * 入社準備中（入社日前で、入社手続きがまだ終わっていない人）のメニュー。
   *
   * 通常メンバー向けの機能（今日やること・勤怠・キャリア・社内情報…）を最初から並べない。
   * 本人が迷わないよう、4つだけにする。入社準備が終わる（stage.unlocked）か、
   * 入社日が来て在籍になると、通常のメニューに切り替わる（lib/stages.js の stageInfo）。
   *
   *   ホーム
   *   入社準備          … ログイン直後に開く画面（/onboarding/）。契約も、ここから進める
   *   給与管理          … 本人用の給与管理の画面は無いので、マイページの労働条件（給与）へつなぐ
   *   ─────
   *   設定・セキュリティ … マイページの二段階認証・パスワード変更
   *
   * 行き先はどれも、入社準備中に開いている画面（lib/stages.js ALLOWED.preparing）。
   * 開けない画面への入口は置かない。
   */
  const PREPARING_NAV = [
    { key: "home",       href: "/home.html",     label: "ホーム",     icon: "home",       ready: true },
    { key: "onboarding", href: "/onboarding/",   label: "入社準備",   icon: "how_to_reg", ready: true, match: ["contracts"] },
    { key: "payroll",    href: "/mypage.html#cond-card", label: "給与管理", icon: "payments", ready: true },
    { section: "自分の設定" },
    { key: "settings_self", href: "/mypage.html#mfa", label: "設定・セキュリティ", icon: "lock", ready: true, match: ["mypage"] },
  ];

  /**
   * 本人（入社する人・メンバー）の画面に出すエラー文。
   *
   * 技術的な原因（DB名・migration番号・SQL・API名・サーバの詳細）は、本人画面に出さない。
   * 原因は管理画面・サーバログ・監査ログで見る。ここでは、本人が次に何をすればよいかだけを返す。
   *
   *   サーバが本人向けの言葉（hint）を返していれば、それをそのまま出す
   *   DB・サーバの失敗（5xx・not_ready・db_*）や、技術的な語を含む文は、
   *   「◯◯できませんでした。管理担当者へお問い合わせください。」にする
   *
   * @param {Error} e
   * @param {string} [fallback] 何ができなかったか。例: "保存できませんでした"
   */
  const FRIENDLY_LOAD = "入社手続き情報を現在確認できません";
  function friendlyError(e, fallback) {
    const what = fallback || FRIENDLY_LOAD;
    const text = `${e?.hint || ""} ${e?.message || ""}`;
    const technical = (e?.status >= 500) || e?.code === "not_ready" || /^db_/.test(String(e?.code || ""))
      || /db\/\d|\.sql|\bSQL\b|migration|テーブル|schema|relation|PGRST|column|\bapi\//i.test(text);
    if (technical) return `${what}。管理担当者へお問い合わせください。`;
    return e?.hint || `${what}。もう一度お試しください。`;
  }

  /** 入社準備中か（入社日前で、入社手続きがまだ終わっていない） */
  const isPreparing = (stage) => Boolean(stage && stage.key === "preparing" && !stage.unlocked);

  /**
   * メンバー: PCでの左サイドメニュー。7つ（＋入社準備中の入社手続き・権限のある人の営業）。
   *
   * ■ 管理者とは、完全に別の表にしてある
   *   同じ表を権限で出し分けると、メンバーに見せない項目が
   *   増えるたびに条件が増えて、誰に何が見えているのか分からなくなる。
   *   メンバーが使うのは「自分のこと」だけなので、表ごと分ける。
   *
   * ■ 増やさない
   *   入社手続き・研修・提出物のような「一時期だけ必要なもの」に
   *   専用のメニューを作らない。入社した週にしか使わない項目が
   *   その後ずっと並び続けると、毎日使うものが埋もれる。
   *   そういうものは「タスク」に出す。終われば自然に消える。
   *
   * ■ 2階層目は、ページの上のタブにする（tabs）
   *   スケジュールはタスクの中へ。契約書はマイページの中へ。
   *   お知らせ・社内文書・社員名簿は「社内文書」の中へ。
   *   左メニューに入口を増やさず、開いた先で行き来できるようにする。
   *
   * ■ 人によって出す・出さない
   *   スペース予約は通常メニューから外した（メニュー画面・タスクから開く）。
   *   会計書類は、経理・管理担当だけ。
   *   使わない人に見えていると、押してよいのか毎回考えることになる。
   */
  const MEMBER_SIDE_NAV = [
    { key: "home", href: "home.html", label: "ダッシュボード", icon: "dashboard", ready: true },
    { key: "timecard", href: "timecard.html", label: "勤怠・申請", icon: "schedule",  ready: true,
      tabs: [
        { key: "timecard", href: "timecard.html", label: "勤怠" },
        { key: "requests", href: "requests.html", label: "休暇・申請" },
        { key: "expenses", href: "expenses.html", label: "経費精算" },
      ],
      // 申請の一覧（workflow.html）も、この項目が選ばれた状態にする
      match: ["timecard", "requests", "expenses", "workflow"] },
    { key: "schedule", href: "calendar.html", label: "カレンダー・業務管理", icon: "calendar_month", ready: true,
      match: ["schedule", "tasks", "booking"] },
    { key: "nippo", href: "nippo.html", label: "日報", icon: "edit_note", ready: true },
    { key: "messages", href: "messages.html", label: "Q&A", icon: "quiz", ready: true },
    { key: "notices",  href: "notices.html",  label: "社内情報", icon: "menu_book", ready: true,
      tabs: [
        { key: "notices",   href: "notices.html",   label: "お知らせ" },
        { key: "library",   href: "library.html",   label: "社内文書" },
        { key: "directory", href: "directory.html", label: "社員名簿" },
      ] },
    { key: "career", href: "career.html", label: "キャリア", icon: "trending_up", ready: true },
    { key: "mypage",   href: "mypage.html",   label: "マイページ", icon: "account_circle", ready: true,
      tabs: [
        { key: "mypage",    href: "mypage.html",    label: "基本情報" },
        // 署名は期日があるので、入口を無くさない。ここから開ける
        { key: "contracts", href: "contracts.html", label: "契約・署名" },
      ] },

    // 入社準備のあいだだけ。入社日が来ると消える
    { key: "onboarding", href: "onboarding.html", label: "入社手続き", icon: "how_to_reg", ready: true },
    // スペース予約は通常メニューに置かない（使う人が限られる）。
    // 画面（booking.html）はそのまま残し、メニュー画面とタスクから開く
    // Sales（/sales）は共通ヘッダーの近道から入る（権限のある人にだけ出る）。左には置かない

    // ここから下は別システム。
    // どれも同じ auth.users を使うので、別のIDもパスワードも要らない。
    // URL が設定されていないものは出さない（行き先の無いボタンを置かない）
    { section: "つながっている仕組み" },
    { key: "dojo", label: "無限道場", icon: "school",
      ready: true, external: true, urlKey: "lmsUrl" },
    // 以前から使っている外部のタイムカード。URL が設定されているあいだだけ出る
    { key: "timecard_ext", label: "外部タイムカード", icon: "schedule",
      ready: true, external: true, urlKey: "timecardUrl" },
    // 会計は経理・管理担当だけ。一般メンバーには出さない
    { key: "docs", href: "app.html", label: "会計書類", icon: "receipt_long",
      ready: true, external: true, when: "accounting" },
  ];

  /**
   * 「左は自分の仕事、上は担当業務」。
   *
   * ■ 左サイドメニュー（MEMBER_SIDE_NAV）は、管理者も含め全員が同じ
   *   勤怠・申請、カレンダー・業務管理、日報、Q&A、社内情報、キャリア、マイページ。
   *   他人・会社を管理する画面は左に置かない。
   *
   * ■ 担当業務はヘッダーから入る。入ったら、その業務だけの専用の左メニューになる。
   *   採用HR（/hr）・Sales（/sales）・経営（/keiei）・Office（/office。月次業務はその中の機能）は別アプリ。
   *   管理者が使う管理画面（admin-*.html）は URL を変えず、次の3つの領域に分ける
   *   （areaOf が active から判定する）。管理画面は Office ではない（ヘッダーの Office は /office/ に1つだけ。
   *   管理画面へは ⚙管理 から入る。2026-10-02 に、Office の入口を役割で分けるのをやめた）。
   *     office   … ダッシュボード／人事・労務／経理・事務（管理画面。ヘッダーのタグは「管理」）
   *     keiei    … 日報・勤怠・チーム状況・全員のタスク（チーム・会社全体の管理）
   *     settings … 権限・端末・アクセス分析・AIナレッジ・システム設定（ヘッダー右の⚙管理から）
   *   上のどちらにも属さない画面は、ホーム領域＝全員と同じ左メニュー。
   *
   * ■ 同じ名前でも「本人用」と「管理用」を分ける
   *   勤怠・申請（本人）／勤怠管理（全社員）、キャリア（本人）／評価・キャリア（他メンバー）。
   *
   * ■ 2階層目は、ページの上のタブにする（tabs）
   *   tabs に書いた鍵は、その項目が選ばれた状態になる（match は自動）。
   *
   * ready:false は枠だけ用意した項目（押しても遷移しない）。
   */
  // ■ Office（業務アプリ）のナビゲーション。2026-10-03 の再設計で、⚙管理にあった業務メニューをここへ移した。
  //   共通ヘッダー（採用HR／Sales／Office／経営）の下の横タブ：1段目がカテゴリ（ホーム／人・組織／請求・支払／契約・書類／端末・貸与品）、
  //   2段目がカテゴリの中の画面（renderOfficeNav）。左サイドバー・ドロワーは持たない。
  //   Office の画面（/office/* と、業務の管理画面 admin-*.html）は、すべてこのタブと同じヘッダーを使う
  //   （月次業務の専用ヘッダー・「GWへ戻る」は廃止）。
  //   ⚙管理は、権限・端末・アクセス分析・AIナレッジ・システム設定だけ（毎日使わない設定系）。
  //
  // ■ 見えるかどうかは when（showsFor の shows ＝ /api/me の access。サーバの判定そのもの）だけで決める
  //   各画面の入口（KPLayout.init の access / roles）と同じ条件にする。出した項目を押して入れない、を作らない
  //     officeHr      … 人事・労務（管理者・経営者・人事）           lib/gw.js canOfficeHr
  //     officeFinance … 経理・事務（管理者・経営者・経理）           lib/gw.js canOfficeFinance
  //     officeApp     … 月末月初業務 /office/（経営者・責任者・経理） lib/gw.js canAccessOffice
  //     adminApp      … 会計・お知らせ配信（管理者・経営者）
  //   カテゴリは、中に見える項目が1つも無ければ、カテゴリごと出さない
  //
  // ダッシュボード（/office/）。Office に入れる人は全員ここが入口。中身は担当（権限）の分だけ出す
  const OFFICE_TOP = [
    { key: "office_home", href: "/office/", label: "ダッシュボード", icon: "dashboard", ready: true, when: "officeEntry",
      match: ["office_home", "dashboard"] },
  ];

  // 2026-10-07 メニュー整理・権限分担：Office は日常の事務運用。人・組織／請求・支払／契約・書類／端末・貸与品。
  // 判断・承認・重要な権限（給与の金額・経営者の付け外し・アクセス分析）は経営、システム設定は⚙。
  // 中の画面と URL・when（権限）は、これまでと同じ（置き場所だけ変えた）
  const OFFICE_GROUPS = [
    {
      key: "office-hr", label: "人・組織", icon: "group",
      items: [
        { key: "nippo", href: "admin-nippo.html", label: "勤怠・日報", icon: "schedule", ready: true, when: "officeHr",
          tabs: [
            { key: "nippo", href: "admin-nippo.html", label: "日報の提出" },
            { key: "timecard", href: "admin-timecard.html", label: "勤怠" },
            { key: "requests", href: "admin-requests.html", label: "休暇・稟議" },
          ] },
        { key: "members",   href: "admin-members.html",   label: "メンバー",     icon: "badge",      ready: true, when: "officeHr",
          // 新規登録（本採用の実行・gw_employees作成）は、応募者管理ではない。
          // 採用HRの「本採用へ進める」から ?applicantId= 付きで開く先でもあるので、
          // 入口は消さない。見出しまで同じにする必要はないので tabs（帯）では
          // なく match だけにする（帯を出すと、見出しをそろえる制約が働く）
          match: ["members", "onboard"] },
        { key: "hr_flow",   href: "admin-hr.html",        label: "入退社",       icon: "swap_horiz", ready: true, when: "officeHr" },
        // 評価・キャリア。入口は「キャリア」（admin-career.html）。
        // 3か月育成・自走レベルは既存画面をそのままタブに並べる（作り直さない）。
        // 自走レベル（任せられる範囲）とキャリアLevel（役割・給与レンジ）は別物
        { key: "career",    href: "admin-career.html",    label: "評価・キャリア", icon: "trending_up", ready: true, when: "officeHr",
          tabs: [
            { key: "career",         href: "admin-career.html",             label: "キャリア" },
            { key: "career_journey", href: "admin-career.html?tab=journey", label: "入社〜育成" },
            { key: "growth",         href: "admin-growth.html",             label: "3か月育成" },
            { key: "autonomy",       href: "admin-autonomy.html",           label: "自走レベル" },
            { key: "career_history", href: "admin-career.html?tab=history", label: "評価履歴" },
          ],
          // 試用期間は採用前ではなく入社後の人事管理なので、こちらへ
          // （既存データ・ロジックは変えず、導線だけ移す）。見出しは「試用期間」の
          // ままでよいので帯（tabs）には入れず、選ばれた状態にするmatchだけ足す
          match: ["career", "career_journey", "growth", "autonomy", "career_history", "career_master", "probation"] },
      ],
    },
    {
      key: "office-ops", label: "請求・支払", icon: "request_quote",
      items: [
        // 請求・支払：月末月初業務のデータ（/api/office）を、売上請求・仕入請求・支払の目で見る画面（このカテゴリの入口。書類回収・内容確認・支払準備）
        { key: "office_billing", href: "/office/billing.html", label: "請求・支払", icon: "request_quote", ready: true, when: "officeApp" },
        { key: "expenses",   href: "admin-expenses.html", label: "経費精算",     icon: "receipt",         ready: true, when: "officeFinance" },
        // 月次業務：月末月初業務（/office/monthly.html・勤務表・契約条件）と、月次締め・月初作業管理を1つの入口に。
        // 中のタブは担当の分だけ出す（月末月初業務は officeApp、月次締め・月初作業管理は officeFinance）。
        // 項目の行き先は、見えるタブの先頭（renderAdminNav）
        { key: "office_monthly", href: "/office/monthly.html", label: "月次業務", icon: "event_available", ready: true, when: "officeMonthly",
          tabs: [
            { key: "office_monthly", href: "/office/monthly.html",   label: "月末月初業務", when: "officeApp" },
            { key: "closing",        href: "admin-closing.html",     label: "月次締め",     when: "officeFinance" },
            { key: "monthstart",     href: "admin-month-start.html", label: "月初作業管理", when: "officeFinance" },
          ],
          match: ["office_monthly", "office_timesheet", "office_terms", "closing", "monthstart"] },
        { key: "accounting", href: "admin.html",          label: "会計",         icon: "account_balance", ready: true, external: true, when: "adminApp" },
      ],
    },
    {
      key: "office-docs", label: "契約・書類", icon: "contract",
      items: [
        { key: "contract_reviews", href: "/office/contract-reviews.html", label: "契約管理", icon: "contract", ready: true, when: "officeHr",
          tabs: [
            { key: "contract_reviews", href: "/office/contract-reviews.html", label: "契約管理台帳" },
            { key: "contracts", href: "admin-contracts.html", label: "社員の契約条件" },
            { key: "office_hiring", href: "/office/hiring-documents.html", label: "内定者の書類" },
            { key: "esign", href: "admin-esign.html?tab=list", label: "作成依頼・電子署名" },
          ] },
        { key: "templates",  href: "admin-docs.html",     label: "社内文書",     icon: "folder_copy",     ready: true, when: "officeFinance" },
        // 定例業務マスター（Office の年間業務カレンダーの元。db/125）。見られるカテゴリは中で担当の分だけ。
        // 契約・書類のタブは、人事・労務だけの人には雇用契約だけ。定例業務は Office ホームのカレンダーの「定例業務を開く」から入る
        { key: "office_recurring", href: "/office/recurring.html", label: "定例業務", icon: "event_repeat", ready: true, when: "officeFinance" },
        // 社内のお知らせと、サイト（公開ページ）のお知らせを1つの入口に
        { key: "notices",   href: "admin-notices.html",   label: "お知らせ配信", icon: "campaign",  ready: true, when: "adminApp",
          tabs: [
            { key: "notices",  href: "admin-notices.html",   label: "社内のお知らせ" },
            { key: "sitenews", href: "admin-site-news.html", label: "サイトのお知らせ" },
          ] },
      ],
    },
    {
      // 端末・貸与品（もとは⚙）。登録・貸出・返却・棚卸は Office の実務。API（api/devices・api/assets）と同じ人事の権限
      key: "office-assets", label: "端末・貸与品", icon: "computer",
      items: [
        { key: "devices",   href: "admin-devices.html",   label: "端末・貸与品", icon: "computer", ready: true, when: "officeHr",
          tabs: [
            { key: "devices", href: "admin-devices.html", label: "端末管理" },
            { key: "assets",  href: "admin-assets.html",  label: "アカウント・貸与品" },
          ] },
      ],
    },
    {
      key: "office-professionals", label: "専門家タスク", icon: "support_agent",
      items: [
        { key: "office_professionals", href: "/office/professionals.html", label: "社労士・税理士", icon: "task_alt", ready: true, when: "officeProfessionals" },
      ],
    },
  ];

  // 経営（チーム・会社全体の管理、判断）。経営は別アプリ（/keiei）だが、全社員のタスク・日報・チーム状況は
  // 既存の管理画面（admin-*.html）をそのまま使う。URL・API は変えず、左メニューと導線だけ経営側へ寄せた。
  // 管理者がこの画面を開いたときの左メニューはここ（先頭は経営ホームへ戻る入口）
  const KEIEI_ITEMS = [
    // 経営アプリそのものは経営者だけ（when）。管理者はチーム状況から入る
    { key: "keiei_home", href: "/keiei/", label: "経営ホーム", icon: "monitoring", ready: true, when: "keiei" },
    { key: "team", href: "admin-team.html", label: "チーム状況", icon: "groups", ready: true },
    // 今週のゴールは、全員のタスクの帯の中へ（左メニューの行は増やさない）
    { key: "tasks", href: "admin-tasks.html", label: "全員のタスク", icon: "checklist", ready: true,
      tabs: [
        { key: "tasks", href: "admin-tasks.html", label: "タスク・予定" },
        { key: "goals", href: "admin-goals.html", label: "今週のゴール" },
      ] },
    // 日報・勤怠（admin-nippo.html）は Office の「人・組織」へ（2026-10-07）。経営はチーム状況で集計を見る
    // 利用状況の分析は経営（もとは⚙）。ログイン・操作の履歴は⚙のシステム設定（操作ログ）
    { key: "analytics", href: "admin-analytics.html", label: "アクセス分析", icon: "monitoring", ready: true,
      tabs: [
        { key: "analytics", href: "admin-analytics.html", label: "アクセス分析" },
        { key: "blocks",    href: "admin-blocks.html",    label: "口コミ流入ブロック" },
      ] },
  ];

  // 管理（⚙）: 毎日使わない設定系だけ（システム設定・外部連携・操作ログ）。ヘッダー右のアイコンが正式な入口
  const SETTINGS_ITEMS = [
    // 2026-10-07：権限は経営（リスク・権限）、端末・貸与品は Office、アクセス分析は経営へ移した。
    // ⚙に残すのは、システム設定（会社情報・外部サービスの状態＝外部連携・操作ログ）と AIナレッジの管理
    // スペース予約（admin-bookings.html）は通常ナビゲーションに出さない（左メニューにも帯にも無い）。
    // 画面・DB・API は残し、直接URL・タスク・個別の導線から開く。
    // 開いたときにメニューのどこも光らないのを避けるため、match だけ置く（表示はしない）
    // Q&Aは左メニュー。ここは回答・資料の管理と担当者への質問対応
    { key: "ai_admin",  href: "admin-ai.html",        label: "Q&A管理",      icon: "quiz", ready: true },
    { key: "settings",  href: "admin-settings.html",  label: "システム設定", icon: "tune",     ready: true,
      match: ["settings", "bookings"] },
  ];

  /**
   * いま開いている画面が、Office／経営／管理（⚙）／ホーム（全員と同じ左メニュー）のどれか。
   *
   * 管理画面（admin-*.html）のときだけ、active の鍵で領域を決める。
   * メンバー画面（timecard.html など）は、同じ鍵（timecard・expenses・career…）を使っていても
   * 本人用なので、必ずホーム。鍵だけで見ると、管理者が自分の勤怠を開いたとき Office の左メニューになってしまう
   */
  function areaOf(active, path = location.pathname) {
    const file = String(path || "").split("/").pop();
    // Marketing は Office とは独立した業務アプリ。
    if (/^\/marketing(\/|$)/.test(String(path || ""))) return "marketing";
    // 月末月初業務（/office/ の各画面）は Office の中
    if (active && /^\/office(\/|$)/.test(String(path || ""))) return "office";
    // 経営（/keiei/）はパスで決める（画面の中のビューはハッシュで切り替わるので、active に頼らない）
    if (/^\/keiei(\/|$)/.test(String(path || ""))) return "keiei";
    if (!active || !/^admin-/.test(file)) return "home";
    const hit = (i) => i.key === active || (i.match || []).includes(active);
    if (OFFICE_TOP.some(hit) || OFFICE_GROUPS.some((g) => g.items.some(hit))) return "office";
    if (KEIEI_ITEMS.some(hit)) return "keiei";
    if (SETTINGS_ITEMS.some(hit)) return "settings";
    return "home";
  }

  /**
   * tabs を書いた項目は、その中のどの画面を開いていても選ばれた状態にする。
   *
   * match を手で二重に書かせない。書き忘れると、開いたときに
   * メニューのどこも光らず「自分がどこにいるのか」が分からなくなる
   */
  for (const n of [...OFFICE_TOP, ...OFFICE_GROUPS.flatMap((g) => g.items), ...KEIEI_ITEMS, ...SETTINGS_ITEMS, ...MEMBER_SIDE_NAV]) {
    if (n.tabs && !n.match) n.match = n.tabs.map((t) => t.key);
  }

  // 社労士は社外の人。会計にも社内の他の画面にも入れず、共有された手続きだけを見る
  const ADVISOR_NAV = [
    { key: "hr", href: "advisor.html", label: "入社・退職手続き", icon: "badge", ready: true },
    { key: "office_professionals", href: "/office/professionals.html?tab=labor", label: "社労士タスク", icon: "task_alt", ready: true },
  ];
  const TAX_ADVISOR_NAV = [
    { key: "office_professionals", href: "/office/professionals.html?tab=tax", label: "税理士タスク", icon: "task_alt", ready: true },
  ];

  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  // メニューのリンク（admin-members.html・img/logo.svg など）は、ルート直下の画面からの相対で書いてある。
  // /office/ のような下の階層の画面でも同じ左メニュー・ヘッダーを使うので、そこでは先頭に / を付けて開く。
  // ルート直下の画面では、書いたとおりのまま（既存の画面・テストの見た目を変えない）
  const IN_SUBDIR = typeof location !== "undefined" && /^\/[^/]+\//.test(location.pathname || "");
  const rootHref = (h) => (IN_SUBDIR && h && !/^(\/|https?:|#|mailto:|tel:)/i.test(h) ? "/" + h : h);

  /**
   * **ここ** を太字にする。それ以外の記法は解さない。
   *
   * 端末管理の告知で使う。踏み込んだ項目（見たサイトのドメインなど）を
   * ほかと同じ太さで並べたくない、というだけのためのもの。
   *
   * 先に esc してから ** を見る。中身が < や " でも、タグにはならない
   */
  const strong = (s) => esc(s).replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");

  function icon(name, size) {
    return `<span class="material-symbols-outlined"${size ? ` style="font-size:${size}px;"` : ""}>${esc(name)}</span>`;
  }

  // 管理者側の画面をメンバーが開いた場合などに、行き先へ送り返す
  function homeFor(appRole, stage = null) {
    // 退職者（left）は、通常の画面を持たない。ログインしたら退職者ポータル（退職後のお手続き）へ
    if (stage && stage.key === "left") return "/retiree/";
    if (stage && stage.key === "candidate") return "/contracts.html";
    if (appRole === "sr") return "advisor.html";
    if (appRole === "tax_advisor") return "/office/professionals.html?tab=tax";
    // 入社準備中は、ログインしたらまず入社準備。本人に「どこを見るか」を考えさせない
    if (appRole === "member" && isPreparing(stage)) return "/onboarding/";
    return "home.html";
  }

  /**
   * 採用HR・Sales・Office へのショートカット（ヘッダー）。
   *
   * 毎日のように行き来するので、左メニューを開かずに届くようにする。
   * ここが採用HR・Sales・Office の正式な入口。左メニュー（管理者・メンバーとも）には
   * 置かない（入口を二重にしない）。
   *
   * 出す・出さないは showsFor の hr / sales / office / marketing / keiei（/api/me の access ＝ サーバの
   * canAccessHr / canAccessSales / canAccessOffice / canAccessMarketing / canAccessKeiei）で決める。
   * 並びは ホーム｜採用HR｜Sales｜Office｜マーケティング｜経営。複数の権限があれば、使えるものをすべて出す。
   * マーケティング（2026-10-24）は、経営者か、メンバー管理の「使える業務」で付けた人だけ（Office の権限だけでは出ない）。
   * 経営者（owner）には全ツールが出る。経営は経営者だけ。
   * 管理画面でも、メンバーの画面でも同じ条件で出す（権限のある一般メンバーにも出る）。
   * 「メンバー表示で確認中」でも出す。この表示は権限を変えないので、
   * 同じ権限を持つメンバーに実際に見えているものと同じになる。
   *
   * 狭い画面では「HR」「Sales」「Office」「経営」まで縮める（CSS）。通知・ログアウトは押し出さない
   */
  //
  // ■ ツールの定義（データ）
  //   ツールを増やすときは、ここに1行足すだけ（lib/gw.js の accessOf にも1行）。
  //   key   … /api/me の access のキー（サーバの判定）と、showsFor の shows のキー
  //   ready … false のあいだは、権限があっても出さない。まだ実装されていないツールの
  //           リンク（存在しない画面）を出さないため
  //
  // ■ ヘッダーは「採用HR｜Sales｜Office｜マーケティング｜経営｜⚙管理」。担当業務は1つの名前に1つだけ
  //   （同じ Office を「Office」と「月次業務」で二重に出さない。月次業務は Office の中の機能）
  //   altHref … 経営（/keiei）だけが持つ。経営者以外の管理者（admin）は、チーム状況（管理画面）から入る。
  //             Office には持たせない（下の「Office は役割で入口を変えない」）
  //
  // ■ Office は役割で入口を変えない（2026-10-02 に決めた）
  //   Office は1つの業務アプリ。経営者でも、経理でも、押したら同じ /office/ に入り、同じヘッダー・同じナビ・
  //   同じ画面構造になる。違うのは「見えるメニュー・データ・操作」だけ（権限＝サーバの access.office による）。
  //   以前は、管理者（admin/owner）だけ admin-dashboard.html（管理画面の人事・労務・経理・事務）へ送っていたが、廃止した。
  //   管理画面（admin-*.html）は残してあり、ヘッダー右の ⚙管理 から開く（Office の入口ではない）
  const TOOLS = [
    // HR の入口は採用ダッシュボード（/hr/applicants.html）。/hr/ は応募分析（HR の中の別タブ）。/hr/ の中にいるときは HR を選んだ状態にする
    { key: "hr",     href: "/hr/applicants.html", label: "採用HR", short: "HR", icon: "person_add", ready: true, base: "/hr/" },
    { key: "sales",  href: "/sales/",  label: "Sales",  short: "Sales",  icon: "storefront",       ready: true },
    { key: "office", href: "/office/", label: "Office", short: "Office", icon: "business_center",  ready: true },
    { key: "marketing", href: "/marketing/", label: "マーケティング", short: "マーケ", icon: "campaign", ready: true },
    { key: "keiei",  href: "/keiei/",  label: "経営",   short: "経営",   icon: "monitoring",       ready: true,
      altHref: "admin-team.html" },
  ];

  /**
   * このツールを出すか／どこへ行くか。
   *   office … Office に入れる人（officeEntry ＝ 人事・労務／経理・事務／月末月初業務のどれか）。
   *            行き先は、役割に関係なく Office のホーム（/office/）。中身は担当の分だけ出す
   *   keiei  … 経営者（access.keiei）は /keiei/。管理者はチーム状況（admin-team.html）から
   *            （全員のタスク・日報・チーム状況は管理者も使う。経営アプリそのものは経営者だけ）
   * 権限の判定は showsFor（サーバの判定そのもの）に集めてある。ここでは並べ直さない
   */
  function toolVisible(t, shows) {
    if (t.key === "office") return Boolean(shows.officeEntry);
    if (t.key === "marketing") return Boolean(shows.marketing);
    if (t.key === "keiei") return Boolean(shows.keiei || shows.team);
    return Boolean(shows[t.key]);
  }
  function toolHref(t, shows) {
    if (t.key === "keiei") return rootHref(shows.keiei ? t.href : t.altHref);
    if (t.key === "office" && shows.officeProfessionals && !shows.officeHr && !shows.officeFinance && !shows.officeApp) {
      return "/office/professionals.html";
    }
    return t.href;
  }

  function shortcutsHtml(shows = {}, path = location.pathname, area = null) {
    const list = TOOLS.filter((t) => t.ready && toolVisible(t, shows));
    if (!list.length) return "";
    return `<nav class="kp-shortcuts" aria-label="業務ツール">${list.map((s) => {
      // /office・/keiei の中にいるとき。管理画面でその領域（Office の業務・チーム管理）を開いているときも選ぶ
      // Marketing は独立したパスで選択する（Office は同時に選ばない）。
      const inMkt = /^\/marketing(\/|$)/.test(path);
      const on = s.key === "marketing" ? inMkt
        : s.key === "office" ? !inMkt && (path.startsWith(s.href) || area === "office")
        : path.startsWith(s.base || s.href) || (s.key === "keiei" && area === "keiei");
      return `<a class="btn btn-secondary btn-sm kp-shortcut${on ? " on" : ""}" href="${toolHref(s, shows)}"
                 data-shortcut="${s.key}" title="${esc(s.label)}"${on ? ' aria-current="page"' : ""}>
          ${icon(s.icon, 18)}<span class="kp-sc-long">${esc(s.label)}</span><span class="kp-sc-short">${esc(s.short)}</span>
        </a>`;
    }).join("")}</nav>`;
  }

  function renderTopbar({ name, appRole, memberView, shows, active, stage }) {
    const tag = memberView
      ? "メンバー表示で確認中"
      : ({ admin: "管理者", owner: "経営者", sr: "社労士", tax_advisor: "税理士", member: "" }[appRole] || "");
    const home = memberView ? "home.html" : homeFor(appRole, stage);
    const canPreview = appRole === "admin" || appRole === "owner";
    // Office・⚙管理 は admin/owner だけ（メンバー表示で確認中は出さない。管理者機能を隠す意味が崩れるため）
    const showAdminTools = canPreview && !memberView;
    // Office の画面の中では「/ Office」を出す（Office に入れる人なら、役割に関係なく同じ）。
    // 経営・管理（⚙）の領域は管理者・経営者だけ
    const here = areaOf(active);
    const area = !memberView && here === "office" && shows.officeEntry ? "office" : (showAdminTools ? here : null);
    // ⚙管理は設定系だけ（権限・端末・アクセス分析・AIナレッジ・システム設定）。管理者・経営者だけ。
    // 業務のメニュー（人・組織／請求・支払／契約・書類／端末・貸与品）は Office の左メニューへ移した
    const showGear = showAdminTools;
    // Office 業務画面のみ、担当者向けマニュアルをヘッダーに置く。
    const showOfficeManual = here === "office" && Boolean(shows.officeEntry);

    const el = document.createElement("div");
    el.className = "topbar";
    el.innerHTML = `
      <div class="brand">
        <a href="${rootHref(home)}" style="text-decoration:none;color:inherit;">
          <img src="${rootHref("img/logo.svg")}" alt="" class="kp-logo">エイト</a>
        ${area && area !== "home" ? `<span class="kp-app">/ ${{ office: "Office", marketing: "マーケティング", keiei: "経営", settings: "管理" }[area]}</span>` : ""}
        ${tag ? `<span class="tag${memberView ? " preview" : (appRole !== "member" ? " admin" : "")}">${esc(tag)}</span>` : ""}
      </div>
      <div class="who">
        ${shortcutsHtml(shows, location.pathname, area)}
        ${showOfficeManual ? `<a class="btn btn-secondary btn-sm kp-manual-btn" href="/guide-hr-office.html#office"
            title="Officeの操作マニュアル" aria-label="Officeの操作マニュアル">
            ${icon("menu_book", 18)}<span class="kp-manual-label">マニュアル</span></a>` : ""}
        <span class="kp-who-name" title="${esc(name)}">${esc(name)}</span>
        ${canPreview ? (memberView
          ? `<button class="btn btn-primary btn-sm" onclick="KPLayout.exitMemberView()" title="管理画面に戻る">
               ${icon("admin_panel_settings", 18)}管理画面に戻る
             </button>`
          : `<button class="btn btn-secondary btn-sm" onclick="KPLayout.viewAsMember()"
                     title="メンバーに見える画面を、このアカウントのまま確認します">
               ${icon("visibility", 18)}メンバー表示
             </button>`) : ""}
        ${showGear ? `
        <div class="kp-bell kp-admin-menu">
          <button class="icon-btn${area === "settings" ? " on" : ""}" id="kp-admin-menu-btn" title="管理"
                  data-shortcut="area-settings" onclick="KPLayout.toggleAdminMenu()">
            ${icon("settings", 20)}
          </button>
          <div class="kp-bell-panel hidden" id="kp-admin-menu-panel">${adminMenuHtml()}</div>
        </div>` : ""}
        <div class="kp-bell">
          <button type="button" class="icon-btn" id="kp-bell-btn" title="通知" aria-label="通知" aria-expanded="false" aria-controls="kp-bell-panel" onclick="KPLayout.toggleBell()">
            ${icon("notifications", 20)}
            <span class="kp-bell-badge hidden" id="kp-bell-badge"></span>
          </button>
          <div class="kp-bell-panel hidden" id="kp-bell-panel" role="region" aria-label="通知">
            <div class="kp-bell-head" style="position:sticky;top:0;z-index:1;background:#fff;">
              <b>通知</b>
              <div style="display:flex;align-items:center;gap:6px;">
                <button type="button" class="btn btn-secondary btn-sm hidden" id="kp-bell-read-all" onclick="KPLayout.readAllNotifications()">すべて既読</button>
                <button type="button" class="icon-btn" id="kp-bell-close" aria-label="通知を閉じる" title="通知を閉じる" onclick="KPLayout.closeBell()">×</button>
              </div>
            </div>
            <div id="kp-bell-items"></div>
          </div>
        </div>
        <button class="btn btn-secondary btn-sm" onclick="KPLayout.logout()" title="ログアウト">
          ${icon("logout", 18)}ログアウト
        </button>
      </div>`;
    document.body.prepend(el);
    document.addEventListener("click", dismissBellOutside);
    document.addEventListener("keydown", dismissBellOnEscape);
    soon(() => loadNotifications());
  }

  /**
   * ⚙管理のドロップダウン中身。通知ベル（kp-bell-panel）と同じ器を使い回す。
   * SETTINGS_ITEMS（AIナレッジ・システム設定＝外部連携・操作ログ）への直リンクだけ。
   * サーバへ確かめに行く必要が無いので、通知と違って毎回その場で組み立てるだけでよい
   */
  function adminMenuHtml() {
    return `
      <div class="kp-bell-head"><b>管理</b></div>
      ${SETTINGS_ITEMS.map((n) => `
        <a class="kp-bell-item" href="${esc(rootHref(n.href))}">
          ${icon(n.icon, 18)}<b style="display:inline;margin-left:8px;">${esc(n.label)}</b>
        </a>`).join("")}`;
  }

  // ---- 通知 ---------------------------------------------------------------
  let notifications = [];

  // ■ 毎画面すぐには取りにいかない
  //   前回の値（60秒以内）があればそれをすぐ出し、取り直さない。古ければ、本文のあとで取り直す。
  //   ベルを開いたときは、いつも最新を取りにいく（toggleBell）。
  //   本文の表示を、通知の取得で待たせない
  const NOTIF_FRESH = 60;
  function applyNotifications(res) {
    notifications = res?.notifications || [];
    const badge = document.getElementById("kp-bell-badge");
    if (!badge) return;
    badge.textContent = res?.unread > 9 ? "9+" : String(res?.unread || "");
    badge.classList.toggle("hidden", !res?.unread);
  }
  function loadNotifications({ force = false } = {}) {
    return API.swr("notifications", () => API.listNotifications(), (res) => {
      applyNotifications(res);
      if (!document.getElementById("kp-bell-panel")?.classList.contains("hidden")) renderBell();
    }, { ttl: 600, fresh: force ? 0 : NOTIF_FRESH, quiet: true })
      .catch(() => { /* 未適用の環境や名簿未登録では通知が無いだけ。画面は壊さない */ });
  }

  function closeBell({ restoreFocus = false } = {}) {
    const panel = document.getElementById("kp-bell-panel");
    if (!panel || panel.classList.contains("hidden")) return;
    panel.classList.add("hidden");
    const bell = document.getElementById("kp-bell-btn");
    bell?.setAttribute("aria-expanded", "false");
    if (restoreFocus) bell?.focus();
  }

  function dismissBellOutside(event) {
    const panel = document.getElementById("kp-bell-panel");
    const bell = document.getElementById("kp-bell-btn");
    if (!panel?.contains(event.target) && !bell?.contains(event.target)) closeBell();
  }

  function dismissBellOnEscape(event) {
    const panel = document.getElementById("kp-bell-panel");
    if (event.key !== "Escape" || event.defaultPrevented || !panel || panel.classList.contains("hidden")) return;
    if (!panel.contains(document.activeElement) && document.activeElement !== document.getElementById("kp-bell-btn")) {
      closeBell();
      return;
    }
    event.preventDefault();
    closeBell({ restoreFocus: true });
  }

  function renderBell() {
    const items = document.getElementById("kp-bell-items");
    if (!items) return;
    const readAll = document.getElementById("kp-bell-read-all");
    const unread = notifications.some((n) => !n.read_at);
    if (!unread && document.activeElement === readAll) document.getElementById("kp-bell-close")?.focus();
    readAll?.classList.toggle("hidden", !unread);
    if (!notifications.length) {
      items.innerHTML = `<div class="empty" style="padding:18px;">通知はありません。</div>`;
      return;
    }
    items.innerHTML = `
      ${notifications.map((n) => `
        <a class="kp-bell-item${n.read_at ? "" : " unread"}" href="${esc(rootHref(n.link || "#"))}"
           onclick="KPLayout.openNotification('${esc(n.id)}')">
          <b>${esc(n.title)}</b>
          ${n.body ? `<small>${esc(n.body)}</small>` : ""}
          <small>${esc(new Date(n.created_at).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }))}</small>
        </a>`).join("")}`;
  }

  // メンバー: PCでは左サイドメニュー、スマホでは画面下のタブ。
  // 両方を描いて CSS で出し分ける。同じ画面幅で2つ出ることはない。
  function renderMemberNav(active, shows = {}, stage = null) {
    if (isPreparing(stage)) return renderPreparingNav(active);
    // 出す・出さないの条件は3つ。
    //   when  … 使う人にだけ（設備予約・会計）
    //   stage … いまの段階で開いている画面だけ（入社準備は5つだけ）
    //   lms   … 無限道場の URL が設定されているときだけ
    const allowed = stage?.allowed || null;
    const items = dropEmptySections(MEMBER_SIDE_NAV
      .filter((n) => n.section || !n.when || shows[n.when])
      .filter((n) => n.section || !allowed || allowed.includes(n.key))
      // 入社手続きは、入社準備のあいだだけ出す
      .filter((n) => n.key !== "onboarding" || (stage?.preparingOnly || []).includes("onboarding"))
      // 別システムは、行き先が設定されているものだけ
      .filter((n) => !n.urlKey || shows[n.urlKey])
      .map((n) => (n.urlKey ? { ...n, href: shows[n.urlKey] } : n)));
    renderSidebar(active, items, "member");

    const el = document.createElement("nav");
    el.className = "kp-tabbar";
    el.innerHTML = MEMBER_NAV.filter((n) => !allowed || allowed.includes(n.key)).map((n) => {
      const on = n.key === active || n.match?.includes(active);
      const cls = `kp-tab${on ? " on" : ""}${n.ready ? "" : " soon"}`;
      const inner = `${icon(n.icon, 22)}<span>${esc(n.label)}</span>`;
      return n.ready
        ? `<a class="${cls}" href="${n.href}">${inner}</a>`
        : `<span class="${cls}" title="準備中">${inner}</span>`;
    }).join("");
    document.body.appendChild(el);
    document.body.classList.add("kp-has-tabbar");
  }

  /** 入社準備中のメニュー。PCは左、スマホは下のタブ（どちらも同じ4つ） */
  function renderPreparingNav(active) {
    // 給与管理はマイページの中の#cond-card。同じ画面なので、どちらを見ているかは # で決める
    const key = active === "mypage" && /^#cond/.test(location.hash) ? "payroll" : active;
    renderSidebar(key, PREPARING_NAV, "member");

    const el = document.createElement("nav");
    el.className = "kp-tabbar";
    el.innerHTML = PREPARING_NAV.filter((n) => !n.section).map((n) => {
      const on = n.key === key || (n.match || []).includes(key);
      return `<a class="kp-tab${on ? " on" : ""}" href="${n.href}">${icon(n.icon, 22)}<span>${esc(n.key === "settings_self" ? "設定" : n.label)}</span></a>`;
    }).join("");
    document.body.appendChild(el);
    document.body.classList.add("kp-has-tabbar");

    // マイページの中で「給与管理」と「設定」を行き来したとき（同じ画面で # だけ変わる）、選んだ状態を合わせる
    window.addEventListener("hashchange", () => {
      const k = active === "mypage" && /^#cond/.test(location.hash) ? "payroll" : active;
      for (const a of document.querySelectorAll(".kp-sidebar .kp-side-item, .kp-tabbar .kp-tab")) {
        const item = PREPARING_NAV.find((n) => n.href === a.getAttribute("href"));
        if (item) a.classList.toggle("on", item.key === k || (item.match || []).includes(k));
      }
    });
  }

  /**
   * 中身が1つも残らなかった見出しを落とす。
   * 別システムがどれも未設定のとき、「つながっている仕組み」だけが
   * 宙に浮いて残るのを防ぐ
   */
  function dropEmptySections(items) {
    return items.filter((n, i) => {
      if (!n.section) return true;
      const next = items[i + 1];
      return Boolean(next) && !next.section;
    });
  }

  /** いま見ている画面が入っている Office のカテゴリ（人・組織／請求・支払／契約・書類／端末・貸与品） */
  const groupOf = (active) =>
    OFFICE_GROUPS.find((g) => g.items.some((i) => i.key === active || (i.match || []).includes(active))) || null;

  /**
   * 管理者: 左サイドメニュー（管理（⚙）・経営の領域と、社労士）。
   * Office は左メニューを持たない（renderOfficeNav の横タブ）
   */
  function renderAdminNav(active, items = null, shows = {}) {
    if (items) return renderSidebar(active, items, "admin");
    const area = areaOf(active);
    if (area === "keiei") return renderSidebar(active, KEIEI_ITEMS.filter((n) => !n.when || shows[n.when]), "admin");
    return renderSidebar(active, SETTINGS_ITEMS, "admin");
  }

  /**
   * 経営（/keiei/）の横タブ。Office と同じ作り：共通ヘッダー（採用HR／Sales／Office／経営）のすぐ下に、タブを2段で出す。
   *   1段目：ダッシュボード／売上・営業／人・組織／財務／リスク・権限
   *   2段目：いまのタブの中の画面（人・組織＝チーム状況・入社準備・給与管理…、財務＝人件費、リスク・権限＝経営設定・セキュリティ・権限・アクセス分析）
   * 左サイドバーは持たない。画面の中の切り替えは URL のハッシュ（#sales など）で、ページは作り直さない。
   * 行き先（view）は keiei/index.html の RENDER と同じ。1段目の鍵に、その中の view を match で持たせる
   */
  const KEIEI_TABS = [
    { key: "home",    label: "ダッシュボード", icon: "dashboard", views: ["home"] },
    { key: "sales",   label: "売上・営業",   icon: "storefront", views: ["sales"] },
    // 人・組織を押すと、メンバー実行状況（/keiei/#members）を開く。
    // 日報・勤怠の提出確認・未提出対応は Office の「人・組織」（2026-10-07 メニュー整理・権限分担）
    // 経営者が毎日見る入口は「メンバー実行状況」（日報・今日の3つ・明日の3つ・期限超過をまとめて見る。keiei/members.js）
    { key: "people",  label: "人・組織",     icon: "groups",    views: ["members", "weekly", "people", "onboarding", "pay"], href: "/keiei/#members",
      sub: [
        { view: "members", label: "メンバー実行状況" },
        { view: "weekly",  label: "日報まとめ" },
        { href: "/admin-team.html",  label: "チーム状況" },
        { href: "/admin-tasks.html", label: "全員のタスク" },
        { view: "onboarding", label: "入社準備" },
        { view: "pay",        label: "給与管理" },
        { view: "people",     label: "概要" },
      ] },
    { key: "finance", label: "財務",         icon: "payments",  views: ["finance", "payroll"],
      sub: [
        { view: "finance", label: "お金" },
        { view: "payroll", label: "人件費" },
      ] },
    // 権限・セキュリティ（2026-10-07）：管理者の任命・重要な権限の付与は経営。権限の画面はメンバー一覧の「権限」
    { key: "risk",    label: "リスク・権限", icon: "warning",   views: ["risk", "security"],
      sub: [
        { view: "risk",     label: "リスク・未処理" },
        { view: "security", label: "経営設定・セキュリティ" },
        { href: "/admin-members.html#roles",  label: "権限" },
        { href: "/admin-analytics.html",      label: "アクセス分析" },
      ] },
  ];
  /** URL のハッシュ（#onboarding/<ID>・#pay/<ID> など）から、画面の鍵（view）を取る */
  const keieiViewOf = (hash = location.hash) => {
    const v = String(hash || "").replace(/^#/, "").split("/")[0] || "home";
    return v === "pay-audit" || v === "pay-candidates" ? "pay" : v;
  };
  const keieiTabOf = (view) => KEIEI_TABS.find((t) => t.views.includes(view)) || KEIEI_TABS[0];
  // 経営の画面の外（チーム状況・全員のタスク・全員の日報＝admin-*.html）でも、経営の横タブを出す。
  // そのときのタブの行き先は /keiei/#… （ページを移る）。いま開いている外の画面は、2段目で選んだ状態にする
  const KEIEI_EXT_OF = { team: "/admin-team.html", tasks: "/admin-tasks.html", goals: "/admin-tasks.html", analytics: "/admin-analytics.html", blocks: "/admin-analytics.html" };
  const onKeieiPage = () => /^\/keiei(\/|$)/.test(location.pathname);
  function keieiNavHtml(view, extActive = null) {
    const ext = extActive ? KEIEI_EXT_OF[extActive] || null : null;
    const here = ext ? KEIEI_TABS.find((t) => (t.sub || []).some((n) => n.href === ext)) || KEIEI_TABS[0] : keieiTabOf(view);
    const base = onKeieiPage() ? "#" : "/keiei/#";
    const row1 = KEIEI_TABS.map((t) => `<a class="kp-otab${t === here ? " on" : ""}" href="${t.href ? esc(t.href) : `${base}${t.key}`}" data-ktab="${t.key}" data-ic="${t.icon}"${t === here ? ' aria-current="page"' : ""}><span>${esc(t.label)}</span></a>`).join("");
    const row2 = (here.sub || []).map((n) => {
      const on = n.view ? !ext && n.view === view : n.href === ext;
      const cur = on ? ' aria-current="page"' : "";
      return n.view
        ? `<a class="kp-ostab${on ? " on" : ""}" href="${base}${n.view}" data-kview="${n.view}"${cur}><span>${esc(n.label)}</span></a>`
        : `<a class="kp-ostab ext${on ? " on" : ""}" href="${esc(n.href)}"${cur}><span>${esc(n.label)}</span></a>`;
    }).join("");
    return `<div class="kp-otabs" role="list">${row1}</div>` + (row2 ? `<div class="kp-ostabs" aria-label="${esc(here.label)}">${row2}</div>` : "");
  }
  function renderKeieiNav(active) {
    const el = document.createElement("nav");
    el.className = "kp-officenav";
    el.id = "kp-keiei-nav";
    el.setAttribute("aria-label", "経営");
    el.innerHTML = onKeieiPage() ? keieiNavHtml(keieiViewOf()) : keieiNavHtml(null, active);
    const bar = document.querySelector(".topbar");
    if (bar && bar.parentNode) bar.parentNode.insertBefore(el, bar.nextSibling);
    else document.body.insertBefore(el, document.body.firstChild);
    document.body.classList.add("kp-has-officenav");
  }
  /** 経営の画面を切り替えたとき、タブの強調だけ更新する（ページは作り直さない） */
  function setKeieiView(view) {
    const nav = document.getElementById("kp-keiei-nav");
    if (nav) nav.innerHTML = keieiNavHtml(view || keieiViewOf());
  }

  /**
   * Office のナビゲーション：共通ヘッダー（採用HR／Sales／Office／経営）のすぐ下に、横タブを2段で出す。
   *   1段目：ホーム／人・組織／請求・支払／契約・書類／端末・貸与品（カテゴリ。OFFICE_TOP と OFFICE_GROUPS）
   *   2段目：いまのカテゴリの中の画面（日報・勤怠／メンバー／入退社／… など。OFFICE_GROUPS の items）
   *   3段目：画面の中の切り替え（勤怠／休暇・稟議 など）は、これまでどおり見出しの下の帯（renderSubnav）
   * 左サイドバー・狭い画面のドロワーは持たない（採用HR・Sales と同じ、上のタブで行き来する）。
   * 見える・見えないは when（/api/me の access）だけ。見える画面の無いカテゴリは出さない。
   * 項目の行き先は、その人に見える先頭のタブ（月次業務のように、中のタブを担当で出し分ける項目）
   */
  function renderOfficeNav(active, shows = {}) {
    const vis = (n) => !n.when || Boolean(shows[n.when]);
    const first = (n) => {
      const t = (n.tabs || []).find(vis);
      return t && t.href !== n.href ? { ...n, href: t.href } : n;
    };
    const hit = (n) => n.key === active || (n.match || []).includes(active);
    const here = groupOf(active);
    const groups = OFFICE_GROUPS.filter((g) => vis(g) && g.items.some(vis));
    const top = OFFICE_TOP.filter(vis);

    // アイコン＋名前（採用HR・Sales のヘッダーのタブと同じ）。アイコンは CSS（data-ic → ::before）で描き、タブの文字には混ぜない
    // 新着・要対応の表示は左メニューと通知に集約し、各メニューに重ねない。
    const cat = (key, href, label, on, ic) => `<a class="kp-otab${on ? " on" : ""}" href="${esc(rootHref(href))}" data-cat="${esc(key)}" data-ic="${esc(ic)}"${on ? ' aria-current="page"' : ""}>`
      + `<span>${esc(label)}</span></a>`;
    const row1 = top.map((n) => cat(n.key, n.href, n.label, hit(n), n.icon)).join("")
      + groups.map((g) => cat(g.key, first(g.items.find(vis)).href, g.label, Boolean(here && here.key === g.key), g.icon)).join("");

    const items = here ? here.items.filter(vis).map(first) : [];
    const row2 = (items.length > 1 ? items : []).map((n) => {
      const on = hit(n);
      return `<a class="kp-ostab${on ? " on" : ""}${n.external ? " ext" : ""}" href="${esc(rootHref(n.href))}"${on ? ' aria-current="page"' : ""}>`
        + `<span>${esc(n.label)}</span></a>`;
    }).join("");

    const el = document.createElement("nav");
    el.className = "kp-officenav";
    el.id = "kp-office-nav";
    el.setAttribute("aria-label", "Office");
    el.innerHTML = `<div class="kp-otabs" role="list">${row1}</div>`
      + (row2 ? `<div class="kp-ostabs" aria-label="${esc(here.label)}">${row2}</div>` : "");
    const bar = document.querySelector(".topbar");
    if (bar && bar.parentNode) bar.parentNode.insertBefore(el, bar.nextSibling);
    else document.body.insertBefore(el, document.body.firstChild);
    document.body.classList.add("kp-has-officenav");
  }

  /**
   * ページの上に出す切り替え帯。
   *
   * ■ なぜ左メニューに置かないのか
   *   「勤怠」と「休暇・稟議」は、どちらも同じ仕事の続きで開くもの。
   *   左メニューに2つ並べると、毎日見る一覧が1行ずつ長くなっていく。
   *   左には「勤怠管理」1つだけ置き、行き来は開いた先でする。
   *
   * ■ 各HTMLには何も書かせない
   *   どの画面がどのタブに属するかは、この1か所（tabs）だけで決まる。
   *   HTML側に帯を書き写すと、増やしたときに書き忘れる画面が出る。
   *   .wrap の最初の見出しの直後に差し込む。
   */
  function renderSubnav(active, navs, shows = {}) {
    const owner = navs.find((n) => (n.tabs || []).some((t) => t.key === active));
    // when が付いたタブは、その権限（shows）のある人にだけ出す
    const tabs = owner ? owner.tabs.filter((t) => !t.when || shows[t.when]) : [];
    if (!owner || tabs.length < 2) return;

    const wrap = document.querySelector(".wrap");
    const head = wrap && wrap.querySelector("h1");
    if (!head) return;
    // 描き直しても2本にならない
    for (const old of wrap.querySelectorAll(".kp-subnav")) old.remove();

    const box = document.createElement("nav");
    box.className = "kp-subnav";
    box.setAttribute("aria-label", esc(owner.label));
    box.innerHTML = tabs.map((t) => {
      const on = t.key === active;
      return on
        ? `<span class="kp-subtab on" aria-current="page">${esc(t.label)}</span>`
        : `<a class="kp-subtab" href="${esc(rootHref(t.href))}">${esc(t.label)}</a>`;
    }).join("");
    head.insertAdjacentElement("afterend", box);
  }

  /**
   * その項目が背負う件数の鍵。
   *
   * 2階層目をページの上のタブへ移したので、中の件数が外から見えなくなる。
   * たとえば「契約書」をマイページの中へ入れると、未署名が1件あっても
   * 左メニューには何も出ない。開かないと気づけないのでは、畳んだ意味が無い。
   * 自分の鍵と、タブの鍵をまとめて背負う
   */
  const badgeKeys = (n) => [...new Set([n.key, ...(n.tabs || []).map((t) => t.key)])]
    .filter(Boolean);

  function sideItem(n, active) {
    // match が書いてあれば、そこに挙げた画面のどれでも選ばれた状態にする
    const on = n.key === active || (n.match || []).includes(active);
    const cls = `kp-side-item${on ? " on" : ""}${n.ready ? "" : " soon"}${n.external ? " ext" : ""}`;
    // 件数はあとから /api/badges で入れる。ここでは器だけ置く
    const inner = `${icon(n.icon, 19)}<span>${esc(n.label)}</span>`
      + `<b class="kp-side-badge hidden" data-badge="${esc(badgeKeys(n).join(" "))}"></b>`
      + `${n.ready ? "" : '<em>準備中</em>'}`;
    return n.ready
      ? `<a class="${cls}" href="${rootHref(n.href)}">${inner}</a>`
      : `<span class="${cls}">${inner}</span>`;
  }

  /**
   * サイドメニューに「対応が要る件数」を出す。
   *
   * ■ なぜ必要か
   *   メッセージが届いても、経費の申請が上がっても、
   *   その画面を開くまで気づけなかった。
   *   ベルの通知は流れていくが、こちらは「片づくまで消えない」。
   *
   * ■ 0 は出さない
   *   いつも数字が付いているバッジは、そこにある時点で意味を失う。
   *   件数が返ってこない項目は、器ごと隠したままにする。
   *
   * ■ 取れなくても画面は動く
   *   バッジのために画面が止まる理由はない。
   */
  //
  // ■ 30〜60秒は覚えておく
  //   前回の数字（45秒以内）をすぐ出し、取り直さない。古ければ取り直して、違えば入れ直す。
  //   何かを更新したら（GET 以外）覚えている数字は捨てるので、片づけた件数は次の画面で消える
  const BADGE_FRESH = 45;
  function loadBadges() {
    return API.swr("badges", () => API.badges(), (res) => applyBadges(res?.badges || {}),
      { ttl: 600, fresh: BADGE_FRESH, quiet: true })
      .catch(() => { /* 数字が出ないだけ。黙って戻る */ });
  }
  function applyBadges(badges) {
    for (const node of document.querySelectorAll("[data-badge]")) {
      // 「mypage contracts」のように、複数の鍵を背負っていることがある。
      // 空白区切りにしてあるので、CSS からは [data-badge~="contracts"] で引ける
      const n = String(node.dataset.badge).split(/\s+/).filter(Boolean)
        .reduce((a, k) => a + (badges[k] || 0), 0);
      node.textContent = n > 99 ? "99+" : String(n);
      node.classList.toggle("hidden", !n);
    }
  }

  function renderSidebar(active, items, variant) {
    const el = document.createElement("nav");
    el.className = `kp-sidebar${variant === "member" ? " member" : ""}`;
    el.innerHTML = items.map((n) =>
      n.section
        ? `<div class="kp-side-section">${esc(n.section)}</div>`
        : sideItem(n, active)).join("");
    document.body.appendChild(el);
    // html にも付ける。次に開く画面で、最初の描画から余白を確保するため
    document.body.classList.add("kp-has-sidebar");
    document.documentElement.classList.add("kp-has-sidebar");
  }

  // 前回の権限を覚えておき、次の画面では /api/me を待たずに枠を描く。
  // 待ってから描くと、画面を移るたびにメニューが消えて出て、本文がずれる。
  // 覚えた内容は毎回 /api/me で確かめ、違っていれば描き直す。
  const CACHE_KEY = "kp_layout";
  const loadCache = () => {
    try { return JSON.parse(localStorage.getItem(CACHE_KEY) || "null"); } catch { return null; }
  };
  const saveCache = (v) => {
    try { localStorage.setItem(CACHE_KEY, JSON.stringify(v)); } catch { /* 保存できなくても動く */ }
  };

  // /api/me の答えそのものも覚えておく。
  //
  // ■ なぜ枠だけでは足りないのか
  //
  //   枠（権限・名前）を覚えて先に描いていたので、見た目はすぐ出ていた。
  //   ところが各画面は init() の戻りを待ってから自分のデータを取りにいく。
  //   その init() が /api/me を待っていたので、
  //   画面の中身は結局1往復ぶん遅れて出ていた。「読み込み中…」はここ。
  //
  //   覚えているなら、それを先に返して、確かめるのは裏でやる。
  //   違っていれば描き直すか、送り返す（下の verify）。
  //
  // ■ 覚えておくのは短いあいだだけ
  //
  //   毎回かならず裏で確かめるので古いままにはならないが、
  //   何日も前のものを入口にはしない
  //
  //   覚え方（kp_me・12時間・誰のぶんか）は js/api-client.js の rememberedMe / rememberMe に1つにまとめた。
  //   HR・Sales・Office・経営の専用ヘッダーも同じものを使う（そちらは毎回 /api/me を待っていた）。
  //   誰のぶんかを必ず見る：覚えていた人と、いま入っている人が違えば使わない
  const loadMe = () => API.rememberedMe();
  const saveMe = (me) => API.rememberMe(me);
  const clearCache = () => {
    try { localStorage.removeItem(CACHE_KEY); localStorage.removeItem("kp_me"); } catch { /* 同上 */ }
  };

  /**
   * 急がない通信を、画面のデータより後ろに回す。
   *
   * バッジも端末の合図も、その画面の中身より先に出す理由がない。
   * 先に投げると、ブラウザの手が空くのを待つあいだ、本体が並んで待つことになる
   */
  function soon(fn) {
    if (typeof requestIdleCallback === "function") requestIdleCallback(fn, { timeout: 1500 });
    else setTimeout(fn, 200);
  }

  /**
   * 身元と権限を、サーバに確かめる。
   *
   * 覚えているぶんで先に描いたときは、これを待たずに画面が動き出す。
   * 違っていたら、ここで描き直すか、開けない画面から送り返す。
   *
   * @param {{active?:string, roles?:string[]}} opts
   * @param {object|null} painted 先に描いた内容（描いていなければ null）
   * @returns {Promise<{me:object, appRole:string}|null>}
   */
  async function verify(opts, painted) {
    let me, cfg;
    try {
      // 身元と公開設定は、互いを待つ理由がない。同時に出す。
      // 直列にしていたぶん、そのまま1往復ぶんの待ちになっていた
      [me, cfg] = await Promise.all([API.me(), API.config().catch(() => null)]);
    } catch (e) {
      // トークン切れ等。ログイン画面に戻す
      API.logout();
      clearCache();
      showLogin("セッションが切れました。もう一度ログインしてください。");
      return null;
    }

    const appRole = me.appRole || (me.isAdmin ? "admin" : "member");
    const name = me.gw?.employee?.display_name || me.email || "";
    const shows = showsFor({ ...me, lmsUrl: cfg?.lmsUrl || null, timecardUrl: cfg?.timecardUrl || null });
    const stage = me.gw?.stage || null;
    saveCache({ appRole, name, shows, stage });
    saveMe(me);
    mfaNudge(me.mfa);

    // 退職者（left）は、どの画面を開いても退職者ポータルへ送る（サーバーも API を止めている：lib/auth.js）
    if (stage && stage.key === "left" && !/^\/retiree(\/|$)/.test(location.pathname)) {
      location.replace("/retiree/");
      return null;
    }

    // 入社準備のあいだは、開いていない画面へ直接来ても中身を出さない。
    // メニューから消すだけだと、ブックマークや共有リンクで入れてしまう
    if (stageBlocks(appRole, stage, opts)) {
      location.replace(rootHref(homeFor(appRole, stage)));
      return null;
    }

    const allowed = opts.roles;
    if (allowed && !allowed.includes(appRole)) {
      location.replace(rootHref(homeFor(appRole, stage)));
      return null;
    }

    // roles（appRole）では表せない権限（例：人事・経理など、複数ロールにまたがるもの）は
    // access で見る。appRole は owner/admin/sr/tax_advisor/member で、権限ロールだけの人も
    // "member" になる。roles だけで入口を絞ると、API は通るのに画面へ入れない食い違いが起きる
    // access は1つでも、複数（どれか1つ）でもよい。例: Office のダッシュボードは ["officeHr", "officeFinance"]。
    // 社労士（sr）は Office・管理の画面を開かない（管理者を兼ねていても、advisor の画面だけ）
    // Office の業務ごとの権限（officeHr / officeFinance）は、サーバ（/api/me の access）の判定。
    // 古い応答（その2つのキーが無い）のときだけ、管理者（admin/owner）を入れる（showsFor と同じ代替。デプロイの切り替わり中の保険）
    const need = [].concat(opts.access || []);
    if (need.length && !need.some((k) => hasAccess(me, k))) {
      location.replace(rootHref(homeFor(appRole, stage)));
      return null;
    }

    // メンバーが開けない画面（管理用）を開いたら、確認モードは終わりにする。
    // 下タブのままサイドメニューの画面に居ると、どちらの立場なのか分からなくなる
    if (isMemberView() && ((allowed && !allowed.includes("member")) || opts.access)) {
      setMemberView(false);
      painted = null;
    }

    // 覚えていた内容と違っていたときだけ描き直す
    if (!painted || painted.appRole !== appRole || painted.name !== name
        || JSON.stringify(painted.shows || {}) !== JSON.stringify(shows)
        || JSON.stringify(painted.stage || null) !== JSON.stringify(stage)) {
      renderChrome({ name, appRole, shows, stage }, opts.active);
    }

    return { me, appRole };
  }

  /**
   * 二段階認証の案内。対象で、まだ登録していない人にだけ、画面の上に1行。
   * 期限を過ぎたら、機密の API が mfa_required を返してマイページへ送るので、
   * ここで止めることはしない（登録の場所へ行く道を塞がない）
   */
  function mfaNudge(mfa) {
    if (!mfa?.required || mfa.enrolled) return;
    if (document.querySelector(".kp-mfa-nudge")) return;
    if (/mypage\.html/.test(location.pathname)) return;
    const wrap = document.querySelector(".wrap");
    if (!wrap) return;
    const box = document.createElement("div");
    box.className = "banner warn kp-mfa-nudge";
    box.style.marginBottom = "16px";
    box.innerHTML = `${icon("verified_user", 20)}<div>${mfa.enforced
      ? "二段階認証の登録が必要です。個人情報の画面は、登録するまで開けません。"
      : `二段階認証を <b>${esc(mfa.enrollUntil)}</b> までに登録してください。${esc(mfa.enforceFrom)} から必須になります。`}
      　<a href="mypage.html#mfa">マイページで登録する</a></div>`;
    wrap.insertBefore(box, wrap.firstChild);
  }

  /**
   * 在籍の段階（lib/stages.js の allowed）で、この画面を止めるか。
   *   ・入社準備中（preparing＝invited）は、段階の表に無い画面を止める（これまでどおり）
   *   ・在籍中（member）・退職手続き中（leaving）の人が、アプリの画面（Office・採用HR などの access で入口を決める画面）を
   *     開くときは、段階の表ではなく、このあとの access の判定を正とする。
   *     段階の表（SCREENS）はグループウェアの画面の鍵だけで、office_home などのアプリの鍵を持たないため、
   *     Office ON・人事／経理の人でも /office/ からホームへ戻されていた（2026-10-07）
   *   ・退職（left）は、別に退職者ポータルへ送る（ここでは見ない）
   */
  function stageBlocks(appRole, stage, opts) {
    if (appRole !== "member" || !stage || !Array.isArray(stage.allowed) || !opts.active) return false;
    if ((stage.key === "member" || stage.key === "leaving") && [].concat(opts.access || []).length) return false;
    return !stage.allowed.includes(opts.active);
  }

  function clearChrome() {
    for (const sel of [".topbar", ".kp-sidebar", ".kp-tabbar", ".kp-officenav"]) {
      for (const n of document.querySelectorAll(sel)) n.remove();
    }
    document.body.classList.remove("kp-has-sidebar", "kp-has-tabbar", "kp-has-officenav");
    document.documentElement.classList.remove("kp-has-sidebar");
  }

  // 管理者が「メンバーにはどう見えるか」を確かめるための表示切替。
  //
  // 別アカウントに切り替える形にしなかった理由:
  //   デモ用のアカウントを作ると、そのパスワードを配って回ることになり、
  //   使われなくなったあとも生き続ける。見たいのは「メニューと画面の見え方」で、
  //   他人のデータではないので、自分のアカウントのまま枠だけメンバー用にする。
  //   データは自分のものが出る。権限は一切変わらない（管理者のままなので、
  //   この状態で管理用の画面を開けばそのまま開ける。そこで表示も元に戻す）。
  const VIEW_KEY = "kp_view";
  const isMemberView = () => {
    try { return localStorage.getItem(VIEW_KEY) === "member"; } catch { return false; }
  };
  const setMemberView = (on) => {
    try {
      if (on) localStorage.setItem(VIEW_KEY, "member");
      else localStorage.removeItem(VIEW_KEY);
    } catch { /* 保存できなくても、その画面の中では切り替わる */ }
  };

  function renderChrome({ name, appRole, shows, stage }, active) {
    clearChrome();
    const canPreview = appRole === "admin" || appRole === "owner";
    const memberView = canPreview && isMemberView();

    renderTopbar({ name, appRole, memberView, shows, active, stage });
    // 管理者は段階では絞らない。管理画面の並びになるので、この表は使わない
    // 管理者もホーム領域は全員と同じ左メニュー。Office・管理（⚙）に入ったときだけ専用の左メニュー
    // Office の担当者（人事・経理。管理者ではない）は、Office の領域の中だけ専用の左メニュー（自分の担当グループだけ）。
    // 管理（⚙）・経営の領域は管理者・経営者だけ
    // Office の領域（業務の管理画面・/office/）は、Office に入れる人なら役割に関係なく同じ左メニュー（担当の分だけ見える）。
    // 経営・管理（⚙）の領域は管理者・経営者だけ
    const areaNow = areaOf(active);
    const officeArea = areaNow === "office" && Boolean(shows.officeEntry) && !memberView;
    // 経営（/keiei/）は経営者だけ。Office と同じ横タブ（左メニューは持たない）。
    // チーム状況・全員のタスク・全員の日報（admin-*.html）も、経営者には経営の横タブで出す（経営の中を移っているように見せる）。
    // 経営に入れない管理者（会計の管理者）は、これまでどおり管理の左メニュー（経営のタブの行き先が開けないため）
    const keieiApp = areaNow === "keiei" && Boolean(shows.keiei) && !memberView
      && (/^\/keiei(\/|$)/.test(location.pathname) || Boolean(KEIEI_EXT_OF[active]));
    const adminArea = officeArea || keieiApp || (areaNow !== "home" && canPreview && !memberView);
    // 独立 Marketing の画面内ナビは MarketingLayout が描く。Office/本人用メニューは混ぜない。
    if (areaNow === "marketing") { /* shared header only */ }
    else if (officeArea) renderOfficeNav(active, shows);
    else if (keieiApp) renderKeieiNav(active);
    else if (adminArea) renderAdminNav(active, null, shows);
    else if (appRole === "sr") renderAdminNav(active, ADVISOR_NAV);
    else if (appRole === "tax_advisor") renderAdminNav(active, TAX_ADVISOR_NAV);
    else renderMemberNav(active, shows, stage);

    // 2階層目の帯。左メニューには出さず、ページの上に出す。
    // 管理者側は、いまどの領域を見ているかに関わらず全領域ぶんのタブ定義から探す
    // （領域をまたいで active を特定できるようにする。表示するサイドメニューとは別）
    if (areaNow !== "marketing") renderSubnav(active, !adminArea
      ? MEMBER_SIDE_NAV
      : [...OFFICE_TOP, ...OFFICE_GROUPS.flatMap((g) => g.items), ...KEIEI_ITEMS, ...SETTINGS_ITEMS], shows);

    // メニューを描いたあとで件数を入れる。取れなくても画面は動く。
    // その画面のデータより先に投げない（バッジのために本文を待たせない）
    soon(() => {
      loadBadges();
      // この端末から社内システムに入っていることを、5分ごとに知らせる。
      // 送るのは端末の印と種類だけで、どの画面を見ていたかは送らない
      if (window.KPDevice) KPDevice.start();
    });
  }

  /**
   * 人によって出す・出さないメニューを決める。
   *   booking    … 設備を使う人。予約を1件でも持っているか、管理側の人
   *   accounting … 会計のメンバーシップを持っている人（経理・管理担当）
   * 判断できないときは出さない。使わないものが見えているほうが迷う
   */
  function showsFor(me) {
    const gwRoles = me?.gw?.roles || [];
    const roles = me?.roles || [];
    const staff = me?.isAdmin || gwRoles.includes("owner") || gwRoles.includes("hr");
    // 管理画面（admin-*.html）を開ける人（appRole が admin / owner）
    const adminApp = ["admin", "owner"].includes(me?.appRole || (me?.isAdmin ? "admin" : ""));
    // Office の業務ごと（人事・労務／経理・事務）。サーバの判定（canOfficeHr / canOfficeFinance。/api/me の access）そのもの。
    // 古い応答（そのキーが無い）のときだけ、管理者（admin/owner）を入れる。社労士（sr）は入れない
    const acc = me?.access || {};
    const restrictedAdvisor = ["sr", "tax_advisor"].includes(me?.appRole);
    const flag = (k) => !restrictedAdvisor && (k in acc ? Boolean(acc[k]) : adminApp);
    const officeHr = flag("officeHr");
    const officeFinance = flag("officeFinance");
    return {
      booking: staff || gwRoles.includes("booking"),
      adminApp,
      // 採用HR（/hr）・Sales（/sales）の入口。
      // サーバが判定した結果（/api/me の access = lib/gw.js の canAccessHr / canAccessSales）をそのまま使う。
      // 役割の並びを画面側で持たない（ヘッダーに出たのに 403、を作らない）。
      // access が無いのは、前の版の /api/me を覚えていたときだけ。採用HR・Sales は同じ基準で数える
      // 社内権限（メンバー管理のチェック）だけで決まる。会計の管理者・IT・管理だけでは出さない。
      hr: me?.access ? Boolean(me.access.recruit)
        : ["owner", "manager", "hr", "recruiter"].some((r) => gwRoles.includes(r)),
      sales: me?.access ? Boolean(me.access.sell)
        : ["owner", "manager", "sales"].some((r) => gwRoles.includes(r)),
      // 月末月初業務（/office/monthly.html・/api/office）。access.office だけ（金額を扱うので、access が無いときは出さない）
      officeApp: Boolean(me?.access?.office),
      // 管理画面（⚙管理）の業務ごと（人事・労務／経理・事務）。サーバの判定（canOfficeHr / canOfficeFinance）そのもの。
      // access が無い古い応答のときは、管理者（admin/owner）だけ両方に入れる。社労士（sr）は入れない。
      officeHr: officeHr,
      officeFinance: officeFinance,
      officeProfessionals: Boolean(acc.officeProfessionals),
      officeAny: officeHr || officeFinance || Boolean(acc.officeProfessionals),
      // Office に入れる人（人事・労務／経理・事務／月末月初業務のどれか）。ヘッダーの Office・Office ホーム（/office/）・左メニュー
      // officeApp ＝ Office の利用権限（アプリへ入れる）。入っても、中身は内部ロールが決める（人事・労務／経理・事務／月末月初）
      // 社労士・税理士は専門家タスクだけ（ヘッダーの Office は /office/professionals.html へ。js/layout.js と同じ）
      officeEntry: officeHr || officeFinance || Boolean(me?.access?.office) || Boolean(me?.access?.officeApp) || Boolean(acc.officeProfessionals),
      officeHome: officeHr || officeFinance || Boolean(me?.access?.office) || Boolean(me?.access?.officeApp),
      // マーケティング（独立アプリ /marketing/ のヘッダー入口）。サーバの判定（access.marketing＝経営者か、使える業務で付けた人）そのもの。
      // そのキーが無い前の版の応答では出さない（Office の権限だけでは入れない）。社労士・税理士には出さない
      marketing: !restrictedAdvisor && Boolean(me?.access?.marketing),
      // 月次業務の入口：月末月初業務（officeApp）か、月次締め・月初作業管理（officeFinance）のどちらか
      officeMonthly: officeFinance || Boolean(me?.access?.office),
      // Office の業務のどれか（人事・労務／経理・事務／月末月初）。定例業務（/office/recurring.html）の入口
      office: Boolean(me?.access?.office),
      // 経営（/keiei）は経営者だけ。サーバの判定（canKeiei）そのもの
      keiei: me?.access ? Boolean(me.access.keiei) : gwRoles.includes("owner"),
      // 全員のタスク・日報・チーム状況（管理画面）を開ける人。経営の入口（管理者はここから）
      team: adminApp,
      // 会計は経理・管理担当だけ。一般メンバーには入口を出さない。
      // memberships の role は、登録すると全員 'client' が付くので、
      // それでは判定にならない。admin / staff と社内ロールで見る
      accounting: staff || roles.includes("admin") || roles.includes("staff"),
      // 別システムの入口。同じ auth.users を使うので、別のIDもパスワードも要らない
      lmsUrl: me?.lmsUrl || null,
      timecardUrl: me?.timecardUrl || null,
    };
  }

  // ボタンの押し心地。押した直後に無効化して回転アイコンに差し替え、
  // 終わったら元に戻す。「押せたのか分からない時間」を作らないため。
  async function withBusy(btn, label, fn) {
    if (!btn) return fn();
    const before = btn.innerHTML;
    btn.disabled = true;
    btn.innerHTML =
      `<span class="material-symbols-outlined icon-inline kp-spin">progress_activity</span>${esc(label || "処理中…")}`;
    try {
      return await fn();
    } finally {
      btn.disabled = false;
      btn.innerHTML = before;
    }
  }

  // ---- 大きく見る -------------------------------------------------------------
  //
  // 契約書のように「細かい字を確かめる」ものは、画面の半分では読めない。
  // 枠を広げる代わりに、画面いっぱいに出す器を1つ用意して、
  // どの画面からも同じ形で使う。閉じ方（Esc と ✕）も1つに揃う。
  //
  // 中身は2つだけ。PDF（src）か、文字（text）。
  // どちらも「元の画面はそのまま」なので、閉じれば続きから作業できる。
  let viewerEsc = null;

  function openViewer(opts = {}) {
    closeViewer();

    const box = document.createElement("div");
    box.className = "kp-viewer";
    box.id = "kp-viewer";
    box.innerHTML = `
      <div class="kp-viewer-bar">
        <span class="t">${esc(opts.title || "")}</span>
        ${opts.actions || ""}
        ${opts.src ? `<button type="button" data-kp-viewer-open>
          <span class="material-symbols-outlined">open_in_new</span>別のタブで開く</button>` : ""}
        <button type="button" data-kp-viewer-close>
          <span class="material-symbols-outlined">close</span>閉じる</button>
      </div>
      <div class="kp-viewer-body">
        ${opts.src
          ? `<iframe title="${esc(opts.title || "プレビュー")}" src="${esc(opts.src)}"></iframe>`
          : `<div class="kp-viewer-text"><div></div></div>`}
      </div>`;

    // 文字は textContent で入れる。契約書の本文に < が入っていても、
    // 消えたり壊れたりしない
    if (!opts.src) box.querySelector(".kp-viewer-text > div").textContent = opts.text || "";

    box.querySelector("[data-kp-viewer-close]").addEventListener("click", closeViewer);
    const openBtn = box.querySelector("[data-kp-viewer-open]");
    if (openBtn) openBtn.addEventListener("click", () => window.open(opts.src, "_blank", "noopener"));

    document.body.appendChild(box);
    // 後ろの画面が一緒に動くと、閉じたときに見ていた場所が変わる
    document.body.style.overflow = "hidden";

    viewerEsc = (e) => { if (e.key === "Escape") closeViewer(); };
    document.addEventListener("keydown", viewerEsc);
    return box;
  }

  // ファイルを保存させる。
  //
  // location.href に入れると、URLが切れていたときにJSONのエラー画面へ飛んでしまい、
  // いま開いていた画面ごと失う。a を作って押すと、うまくいけば保存、
  // ダメでも今の画面は残る（保存になるかは、返ってくる
  // Content-Disposition: attachment で決まる。別のドメインなので download 属性は効かない）
  function saveFile(url, filename) {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename || "";
    a.rel = "noopener";
    a.style.display = "none";
    document.body.appendChild(a);
    a.click();
    setTimeout(() => a.remove(), 1000);
  }

  function closeViewer() {
    const box = document.getElementById("kp-viewer");
    if (box) box.remove();
    if (viewerEsc) document.removeEventListener("keydown", viewerEsc);
    viewerEsc = null;
    document.body.style.overflow = "";
  }

  function showLogin(message) {
    document.body.innerHTML = `
      <div class="topbar"><div class="brand">
        <img src="${rootHref("img/logo.svg")}" alt="" class="kp-logo">エイト</div></div>
      <div class="wrap">
        <div class="card" style="max-width:420px;margin:40px auto;">
          <div style="text-align:center;margin-bottom:18px;">
            <img src="${rootHref("img/logo.svg")}" alt="エイト" style="width:64px;height:64px;">
          </div>
          <h2>${icon("login")}ログイン</h2>
          ${message ? `<div class="banner warn">${icon("warning")}<div>${esc(message)}</div></div>` : ""}
          <div style="margin-bottom:12px;">
            <label>メールアドレス</label>
            <input id="kp-email" type="email" autocomplete="username" placeholder="you@8grp.co.jp">
          </div>
          <div style="margin-bottom:16px;">
            <label>パスワード</label>
            <input id="kp-pw" type="password" autocomplete="current-password" placeholder="••••••••">
          </div>
          <button id="kp-login" class="btn btn-primary" style="width:100%;justify-content:center;">ログイン</button>
          <div id="kp-login-err" class="err-text"></div>
        </div>
      </div>`;
    const btn = document.getElementById("kp-login");
    const go = async () => {
      const email = document.getElementById("kp-email").value.trim();
      const pw = document.getElementById("kp-pw").value;
      const err = document.getElementById("kp-login-err");
      err.textContent = "";
      if (!email || !pw) { err.textContent = "メールとパスワードを入力してください"; return; }
      btn.disabled = true; btn.textContent = "ログイン中…";
      try { await API.login(email, pw); location.reload(); }
      catch (e) { err.textContent = e.message || "ログインに失敗しました"; btn.disabled = false; btn.textContent = "ログイン"; }
    };
    btn.addEventListener("click", go);
    document.getElementById("kp-pw").addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
  }

  // アプリとして入れられるようにする（PWA）。
  //
  // manifest と theme-color を、画面ごとの HTML に書き足すのではなく
  // ここで足す。40近いファイルに同じ2行を貼ると、必ず貼り忘れが出る。
  //
  // Service Worker は、通知をすでに許可している人にだけ登録する。
  // 許可していない人に登録しても、できることが無い
  function setupPwa() {
    if (!document.querySelector('link[rel="manifest"]')) {
      const l = document.createElement("link");
      l.rel = "manifest";
      l.href = "/manifest.json";
      document.head.appendChild(l);
    }
    if (!document.querySelector('meta[name="theme-color"]')) {
      const m = document.createElement("meta");
      m.name = "theme-color";
      m.content = "#2b6cb0";
      document.head.appendChild(m);
    }
    if (window.KPPush) KPPush.warm();
  }

  /**
   * /api/me の access を、画面の入口として読む。サーバの判定そのもの（画面で役割を並べ直さない）。
   * 古い応答（Office の業務ごとの権限 officeHr / officeFinance のキーが無い）のときだけ、管理者（admin/owner）を入れる。
   * 社労士（sr）は Office の画面を開かない
   */
  function hasAccess(me, key) {
    const role = me?.appRole || (me?.isAdmin ? "admin" : "member");
    if (key === "officeProfessionals") return Boolean(me?.access?.officeProfessionals);
    if (["sr", "tax_advisor"].includes(role)) return false;
    if (me?.access && key in me.access) return Boolean(me.access[key]);
    return (key === "officeHr" || key === "officeFinance") && (role === "admin" || role === "owner");
  }

  window.KPLayout = {
    hasAccess,
    /** 経営（/keiei/）の横タブの強調を、画面の切り替えに合わせて直す */
    setKeieiView,
    keieiViewOf,
    /**
     * 画面のデータを、枠（権限の確認）を待たずに取りにいき始める（API.warm）。
     * 覚えている身元が、その画面の access（どれか1つ）を持っているときだけ出す。持っていない人のためには呼ばない。
     * あとで同じ鍵で API.swr を呼べば、取りにいっている最中のものを待つ（2本出さない）
     * @param {string|string[]} access
     */
    warm(access, key, fetcher) {
      const need = [].concat(access || []);
      API.warm(key, fetcher, (me) => need.some((k) => hasAccess(me, k)));
    },
    /**
     * ログイン確認 → 権限確認 → レイアウト描画。
     * 権限が無ければ本来の画面へ送り返し、null を返す（呼び出し側は何もしない）。
     * @param {{active?:string, roles?:string[], access?:string}} opts
     * @returns {Promise<{me:object, appRole:string}|null>}
     */
    async init(opts = {}) {
      if (!API.isLoggedIn()) { clearCache(); showLogin(); return null; }
      setupPwa();

      const cached = loadCache();
      const cachedMe = loadMe();

      // 覚えている権限で、この画面を開いてよいか。
      // 入社準備のあいだの制限も、覚えているぶんで一度見る。
      // access（roles では表せない権限。Office の人事・労務／経理・事務など）を使う画面は、
      // 覚えている身元（kp_me。/api/me の応答そのもの）の access で同じ判定をする。
      // 判定できない（覚えていない・社労士・メンバー表示で確認中）ときは、これまでどおり verify() を待つ。
      // ここは表示の順番だけ。入れるかどうかの最終判断は verify()（違えば送り返す）と、各 API の権限チェック
      const need = [].concat(opts.access || []);
      const okAccess = !need.length || (Boolean(cachedMe) && !isMemberView()
        && need.some((k) => hasAccess(cachedMe, k)));
      const okRole = cached?.appRole && (!opts.roles || opts.roles.includes(cached.appRole)) && okAccess;
      // 覚えている形が古いことがある（allowed を持たない頃のもの）。
      // そこで落ちると、画面が真っ白のまま何も出ない
      const okStage = !stageBlocks(cached?.appRole, cached?.stage, opts)
        && cached?.stage?.key !== "left";   // 退職者は、覚えている枠を描かず、確かめて退職者ポータルへ送る

      // 覚えている権限があれば、通信を待たずに先に描く。
      // この画面を開いてよい権限のときだけ描く（違えばこのあと送り返される）
      let painted = null;
      if (okRole && okStage) {
        painted = cached;
        renderChrome(cached, opts.active);
      }

      // 正しいかどうかは、いつも裏で確かめる。
      // 違っていれば描き直すか、送り返す
      const fresh = verify(opts, painted);

      // 覚えているものが使えるなら、確かめ終わるのを待たずに返す。
      // ここで待つと、各画面が自分のデータを取りにいくのが1往復ぶん遅れる。
      // それが「読み込み中…」の正体だった
      if (painted && cachedMe) {
        fresh.catch(() => { /* 送り返し・ログイン画面は verify の中で済ませる */ });
        API.perfMark("init");
        return { me: cachedMe, appRole: cached.appRole, remembered: true };
      }
      return fresh.then((r) => { API.perfMark("init"); return r; });
    },

    /**
     * 「社内情報」の中の切り替え。
     * お知らせ・社内文書・社員名簿は、どれも「調べにいく」ときに開くもの。
     * サイドメニューの入口は1つにして、中はこの帯で行き来する。
     */
    infoTabs(active) {
      const tabs = [
        // 社内文書を先頭に。お知らせはホームで読むものなので、ここでは控えに回す
        { key: "library",   href: "library.html",   label: "社内文書・様式" },
        { key: "notices",   href: "notices.html",   label: "お知らせ" },
        { key: "directory", href: "directory.html", label: "社員名簿" },
      ];
      return `<div class="kp-subnav">${tabs.map((t) =>
        `<a class="kp-subtab${t.key === active ? " on" : ""}" href="${t.href}">${esc(t.label)}</a>`
      ).join("")}</div>`;
    },

    toggleBell() {
      const panel = document.getElementById("kp-bell-panel");
      if (!panel) return;
      if (!panel.classList.contains("hidden")) return closeBell();
      renderBell();
      panel.classList.remove("hidden");
      document.getElementById("kp-bell-btn")?.setAttribute("aria-expanded", "true");
      // 開いたときは最新を取りにいく。
      loadNotifications({ force: true });
    },

    closeBell() { closeBell({ restoreFocus: true }); },

    // ⚙管理のドロップダウン開閉。中身は固定なので、通知と違って毎回組み立て直す必要はない
    toggleAdminMenu() {
      const panel = document.getElementById("kp-admin-menu-panel");
      if (panel) panel.classList.toggle("hidden");
    },

    // リンク先へ移動しつつ既読にする。移動が先に走ってもよいよう待たない
    openNotification(id) {
      const n = notifications.find((x) => x.id === id);
      if (n && !n.read_at) API.markNotificationRead(id).catch(() => {});
    },

    async readAllNotifications() {
      try {
        await API.markAllNotificationsRead();
        for (const n of notifications) n.read_at = n.read_at || new Date().toISOString();
        renderBell();
        const badge = document.getElementById("kp-bell-badge");
        if (badge) badge.classList.add("hidden");
      } catch (e) {
        alert(e.detail || e.message || "既読にできませんでした");
      }
    },

    busy: withBusy,

    // 画面いっぱいに出す。{ title, src }（PDF）か { title, text }（本文）。
    // actions に HTML を渡すと、閉じるボタンの左に並ぶ
    viewer: openViewer,
    closeViewer,
    // 保存させる（開かずに落とす）
    save: saveFile,


    // メンバーに見える画面を、このアカウントのまま確認する／やめる
    viewAsMember() { setMemberView(true); location.href = rootHref("/home.html"); },
    exitMemberView() { setMemberView(false); location.href = rootHref("/office/"); },
    isMemberView,

    logout() { API.logout(); clearCache(); setMemberView(false); location.href = "index.html"; },
    homeFor,
    friendlyError,
    esc, strong,
    icon,
    // 業務ツールの定義（HR・Sales・Office・経営）。/keiei など、別アプリの画面が切替を出すときに使う
    tools: TOOLS,
  };
})();

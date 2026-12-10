// Display one current state and one next action from the recorded hiring facts.
// No state transitions or applicant details are persisted by this module.
(function (root) {
  const ended = new Set(['passed', 'declined', 'position_closed']);
  const categories=[{key:'executive_employee',label:'正社員・幹部候補',icon:'badge'},{key:'trial_2weeks',label:'2週間トライアル',icon:'date_range'},{key:'training',label:'育成枠',icon:'eco'},{key:'contractor',label:'業務委託',icon:'handshake'},{key:'part_time',label:'パート・アルバイト',icon:'schedule'},{key:'spot',label:'スポット・副業',icon:'bolt'}];
  const categoryOf=a=>categories.some(c=>c.key===a?.offerType)?a.offerType:null;
  const isTraining = a => a?.leadCategory === 'mugendojo' || a?.offerType === 'training';
  const rejected = a => a?.decision==='rejected' && a?.leadCategory!=='mugendojo';
  const isClosed = a => rejected(a) || ended.has(a?.status) || a?.status === 'done' || ['declined', 'cancelled', 'joined'].includes(a?.pdfFlow?.phase);
  const accepted = a => Boolean(a?.pdfFlow?.acceptedAt || a?.status === 'accepted' || a?.employeeId) && !ended.has(a?.status) && !['cancelled','declined'].includes(a?.pdfFlow?.phase);
  const officeUrl = a => `/admin-hr.html#agreement-${encodeURIComponent(a.id)}`;
  // 受付の表示先だけを決める。手動の進捗・PDFの公開だけで本人合意や入社を確定しない。
  function officeTarget(a) {
    if(!a?.id||isClosed(a)||isTraining(a)||a.decision==='rejected')return null;
    if(a.employeeId&&!['contractor','spot'].includes(a.offerType))return '/office/onboarding-checklist.html?employeeId='+encodeURIComponent(a.employeeId);
    if(a.decision==='hold')return null;
    const assigned=Object.hasOwn(a,'officeRequestSource')?a.officeRequestSource:a.manualProgress?.phase==='office'||a.handoffState==='done';
    if(!assigned&&!(a.decision==='hired'&&a.agreementSource))return null;
    return '/office/hiring-documents.html?applicantId='+encodeURIComponent(a.id);
  }
  function queueStage(a) {
    if(officeTarget(a))return 'office';
    const stage=pipeline(a).stage;
    return ['terms','agreement','office'].includes(stage)?'offer':stage;
  }
  function queueLabel(a,current=view(a)) {
    if(officeTarget(a))return 'OFFICE';
    if(a.status==='accepted'&&!a.employeeId&&!isTraining(a)&&!a.agreementSource)return '回答記録を確認';
    if(a.manualProgress||a.pdfFlow||isClosed(a)||a.decision==='hold'||current.stage==='trial')return current.label;
    return ({eval_pending:'評価待ち',ceo_recommend_pending:'推薦待ち',ceo_interview_pending:'代表面談調整',ceo_decision_pending:'代表判断待ち'})[a.status]||current.label;
  }
  const manualLabels={screening:'事前選考',interview:'カジュアル面談',final:'代表面談',offer:'合格通知の準備',trial:'トライアルの準備・確認',terms:'条件通知書の準備・確認',agreement:'合意内容の確認',office:'OFFICE'};
  function manualView(a,p) {
    if(!a.manualProgress||p.stage!==a.manualProgress.phase||!manualLabels[p.stage]||a.employeeId||a.handoffState==='done')return null;
    if(p.stage==='trial')return {...p,label:'トライアル評価',tone:'active',cta:'相性を評価する',key:'detail',tab:'interviews',instruction:'コミュニケーションやMVVなど、エイトとの相性を選んで評価してください。'};
    const tab=['offer','terms','agreement','office'].includes(p.stage)?'docs':['interview','final'].includes(p.stage)?'interviews':'overview';
    return {...p,label:manualLabels[p.stage],tone:'active',key:'detail',tab,cta:tab==='docs'?'書類・契約を確認する':tab==='interviews'?'面談・評価を確認する':'応募内容を確認する',instruction:({screening:'応募内容と提出書類を確認してください。',interview:'電話・面談で確認した内容と、面談の予定・記録を確認してください。',final:'代表面談の記録・評価を確認し、採用判断を記録してください。',offer:'内定通知書に記載する条件と、PDF・送付の状況を確認してください。',terms:'電話・面談で話した条件を確認し、条件通知書を準備してください。',agreement:'電話・面談での確認内容と、本人の合意・契約の記録を確認してください。',office:'OFFICEへの依頼内容と本人の回答状況を確認してください。'})[p.stage]};
  }
  // 見送り候補（評価は出たが、見送りはまだ確定していない）。選考終了としては扱わず、確定の操作を出す。
  const pendingReject = a => a?.status==='passed' && a.decision!=='rejected' && a.nextActionKey==='reject' && !a.pdfFlow;
  // 「面談を実施済みにする」は、実施する面談（nextInterviewId）があるときだけ。無ければ面談予定の確認を案内する。
  const noInterviewToConduct = a => a?.nextActionKey==='conduct' && !a.nextInterviewId;
  function view(a) {
    const f=a.pdfFlow,p=pipeline(a);
    if(pendingReject(a))return {...p,label:'見送り候補',tone:'active',cta:a.nextActionCta||'見送りを確定',key:'reject'};
    if(p.stage==='complete')return {...p,tone:'done',cta:'履歴を確認',key:'detail'};
    if(p.stage==='closed')return {...p,tone:'muted',cta:a.contact?.state==='pending'?'本人へ連絡':'履歴を確認',key:a.contact?.state==='pending'?'contact':'detail'};
    const manual=manualView(a,p);if(manual)return manual;
    if(accepted(a)&&a.offerType==='training')return {stage:'agreement',label:'参加合意済み',tone:'done',cta:a.nextActionCta||'育成手続きを確認',key:a.nextActionKey||'detail'};
    if(p.stage==='office')return {...p,tone:'done',cta:'OFFICEを開く',href:officeUrl(a),key:'office'};
    if(p.stage==='trial')return {...p,tone:'active',cta:'相性を評価する',key:'detail',tab:'interviews'};
    if(a.pdfFlowEnabled&&a.pdfFlowReady===false)return {stage:'offer',label:'書類の状態を確認',tone:'wait',cta:'再確認する',key:'detail'};
    if(f)return {...p,label:({offer_preparing:'合格通知の準備',offer_waiting:'合格通知への回答待ち',terms_preparing:'条件通知書の準備',terms_waiting:'条件への合意待ち'})[f.phase]||p.label,tone:'wait',cta:p.stage==='agreement'?'回答状況を確認':'書類を確認する',href:`/hr/pdf-flow.html?applicantId=${encodeURIComponent(a.id)}`,key:'pdf'};
    if(accepted(a))return {...p,label:'条件への合意済み',tone:'done',cta:a.nextActionCta||'契約・引継ぎを確認する',key:a.nextActionKey||'detail'};
    if(p.stage==='terms')return {...p,label:'条件通知書の準備・確認',tone:'active',cta:a.nextActionCta||'条件通知書を確認する',key:a.nextActionKey||'detail'};
    const waiting=['offer_sent','offer_viewed','offer_response_pending'].includes(a.status);
    const labels={offer_draft_pending:'合格通知の作成待ち',offer_review_pending:'合格通知の社内確認待ち',offer_send_pending:'合格通知の送信待ち',offer_resend_pending:'合格通知の再送待ち',offer_sent:p.stage==='agreement'?'条件への合意待ち':'合格通知への回答待ち',offer_viewed:p.stage==='agreement'?'条件への合意待ち':'合格通知への回答待ち',offer_response_pending:p.stage==='agreement'?'条件への合意待ち':'合格通知への回答待ち'};
    const label=a.decision==='hold'?'保留中':labels[a.status]||String(a.statusLabel||'未対応').replace(/社長面談/g,'代表面談');
    return {...p,label,tone:waiting?'wait':'active',cta:waiting?'回答状況を確認':a.nextActionKey==='createOffer'?'PDFを作成・確認':a.nextActionKey==='registerEmail'?'面談を設定する':noInterviewToConduct(a)?'面談予定を確認する':a.nextActionCta||'詳細を確認',key:waiting?'detail':noInterviewToConduct(a)?'checkInterviews':a.nextActionKey||'detail'};
  }
  const fingerprint = a => JSON.stringify([a.stage, a.status, a.decision, a.offerType, a.pdfFlow?.phase || null, a.pdfFlow?.acceptedAt || null, a.contact?.state || null, a.handoffState || null, Boolean(a.employeeId),a.progressRevision||null]);
  function tracker(storage, key) {
    let data = { known: {}, unread: {}, kinds: {} };
    try { const saved = JSON.parse(storage.getItem(key) || 'null'); if (saved?.known && saved?.unread) data = saved; } catch {}
    data.kinds ||= {};
    const save = () => { try { storage.setItem(key, JSON.stringify(data)); } catch {} };
    return {
      update(rows) {
        const first = !Object.keys(data.known).length;
        const ids = new Set(rows.map(a => a.id));
        for (const a of rows) { const f = fingerprint(a); if (!first && data.known[a.id] !== f) { data.unread[a.id] = f; data.kinds[a.id] = data.known[a.id] ? 'status' : 'application'; } data.known[a.id] = f; }
        for (const id of Object.keys(data.known)) if (!ids.has(id)) { delete data.known[id]; delete data.unread[id]; }
        save();
      },
      has: id => Boolean(data.unread[id]),
      kind: id => data.kinds[id] || "status",
      seed(states) { for(const a of states) { if(a.unread) {data.unread[a.id]=true;data.kinds[a.id]=a.kind;} else {delete data.unread[a.id];} } save(); },
      read(id, row) { if(row) data.known[id]=fingerprint(row); delete data.unread[id]; save(); },
      count: rows => rows.filter(a => Boolean(data.unread[a.id])).length,
    };
  }
  function deadline(a,now=new Date()) {
    if(!a.decisionDueOn || ['accepted','done','passed','declined','position_closed'].includes(a.status)) return null;
    const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Tokyo'}).format(now);
    const days=(Date.parse(a.decisionDueOn+'T00:00:00Z')-Date.parse(today+'T00:00:00Z'))/86400000;
    return days<=2 ? {overdue:days<0,label:(days<0?'期限超過：':'対応期限：')+a.decisionDueOn} : null;
  }
  function documents(a) {
    // 一覧は提出状態を二値で表示。確認待ち・不備などのレビュー結果は
    // 詳細の「書類・契約」に残し、アップロード済みの書類を未提出扱いしない。
    const d=a.docs||{};
    const contractor=a.talentCategory==='contractor'||['contractor','spot'].includes(a.offerType)||a.employmentType==='業務委託';
    const lead=a.leadCategory==='mugendojo';
    const offer=['offer','joining_scheduled'].includes(a.stage)||a.decision==='hired';
    const skilled=/エンジニア|engineer|開発|IT|技術/i.test(a.jobTitle||'');
    const uploaded=(v)=>Boolean(v);
    const rows=[
      {key:'resume',required:!lead&&!contractor,label:'履歴書',icon:'description',present:uploaded(d.resume)},
      {key:'work_history',required:!lead&&!contractor&&!['パート','アルバイト','パート・アルバイト'].includes(a.employmentType),label:'職務経歴書',icon:'work_history',present:uploaded(d.workHistory)},
      {key:'skill_sheet',required:!lead&&contractor&&skilled,label:'スキルシート',icon:'assignment_ind',present:uploaded(d.skillSheet)},
      {key:'notice',required:offer,label:contractor?'業務委託オファー（HR）':'内定通知書（HR）',icon:'article',present:uploaded(d.conditions?.offer)},
      {key:'contract',required:offer&&!lead,label:contractor?'業務委託契約書（Office）':'契約書（Office）',icon:'contract',present:uploaded(d.conditions?.contract)}
    ];
    return rows.map(row=>({...row,state:row.present?'uploaded':'not-uploaded',text:row.present?'アップロード済み':'未アップロード'}));
  }
  function pipeline(a) {
    const f=a.pdfFlow;
    if(a.status==='done'||f?.phase==='joined')return {stage:'complete',label:isTraining(a)?'対応完了':'採用完了'};
    if(rejected(a)&&!ended.has(a.status))return {stage:'closed',label:'不採用'};
    if(ended.has(a.status)||['declined','cancelled'].includes(f?.phase))return {stage:'closed',label:f?.phase==='cancelled'?'案内取消':f?.phase==='declined'?'辞退':a.statusLabel||'選考終了'};
    if(a.employeeId||a.handoffState==='done')return {stage:'office',label:'OFFICE'};
    if(manualLabels[a.manualProgress?.phase])return {stage:a.manualProgress.phase,label:manualLabels[a.manualProgress.phase]};
    if(['onboarding','ready'].includes(f?.phase))return {stage:'office',label:'OFFICE'};
    if(a.currentTrial?.status==='active')return {stage:'trial',label:'トライアル'};
    if(f?.phase==='terms_waiting')return {stage:'agreement',label:'合意'};
    if(f?.phase==='terms_preparing')return {stage:'terms',label:'条件通知書'};
    if(['offer_preparing','offer_waiting'].includes(f?.phase))return {stage:'offer',label:'合格通知'};
    if(a.status==='accepted'||['guided','formal_waiting','signed_before_consent'].includes(a.contractState))return {stage:'agreement',label:'合意'};
    if(['conditions','request_pending','requested','review_pending','returned','guide_prep','approved'].includes(a.contractState)&&!(a.contractState==='conditions'&&['offer_draft_pending','offer_review_pending'].includes(a.status)))return {stage:'terms',label:'条件通知書'};
    if(['offer_sent','offer_viewed','offer_response_pending'].includes(a.status)&&a.docs?.conditions?.notice)return {stage:'agreement',label:'合意'};
    if(['offer','joining_scheduled'].includes(a.stage)||String(a.status).startsWith('offer_'))return {stage:'offer',label:'合格通知'};
    if(['ceo_interview','ceo_recommend'].includes(a.stage))return {stage:'final',label:'代表面談'};
    if(a.stage==='casual_interview')return {stage:'interview',label:'カジュアル面談'};
    return {stage:'screening',label:'事前選考'};
  }
  // Guidance follows the recorded next action; it never decides or changes hiring facts.
  function guidance(a) {
    const current=view(a), closed=isClosed(a)&&!pendingReject(a);
    if(manualView(a,pipeline(a)))return current;
    const fallback={applied:'応募内容と提出書類を確認してください。',screening:'応募内容を確認し、面談へ進めるか判断してください。',interview:'面談の予定・記録を確認してください。',final:'面談の評価を確認し、最終判断を行ってください。',offer:'合格通知の内容と送信状況を確認してください。',terms:'条件通知書の内容と確認状況を確認してください。',agreement:'本人の回答状況を確認してください。',office:'本人の合意を確認しました。Officeで契約・入社準備を進めてください。',complete:'採用手続きは完了しています。必要に応じて履歴を確認してください。',closed:'選考は終了しています。必要に応じて履歴を確認してください。'};
    if(current.stage==='trial')return {...current,key:'detail',cta:'相性を評価する',tab:'interviews',instruction:'コミュニケーションやMVVなど、エイトとの相性を選んで評価してください。'};
    if(current.href)return {...current,instruction:fallback[current.stage]||a.nextAction||'次の手続きを確認してください。'};
    const key=!closed&&!a.pdfFlow&&a.nextActionKey?(noInterviewToConduct(a)?'checkInterviews':a.nextActionKey):current.key;
    const messages={registerEmail:'面談の日時を設定してください。メールで日程案内を送るときだけ、メールアドレスの登録が必要です。',sendSchedulingLink:'面談日程の案内を作成し、送信前に内容を確認してください。',schedule:a.nextAction||'面談の日程を設定してください。',conduct:'面談を行い、実施記録を残してください。',checkInterviews:'面談予定の記録を確認してください。',reject:'見送り候補です。内容を確認して、見送りを確定してください。',evaluate:'面談の回答・実績を確認し、評価を記録してください。',recommend:'評価の根拠をまとめて、最終判断を依頼してください。',decide:a.nextAction||'面談の評価を確認し、採用・保留・見送りを判断してください。',chooseOfferType:'採用区分を選び、通知書に記載する条件を設定してください。',createOffer:'採用条件を入力し、通知書のPDFを作成して内容を確認してください。作成しただけでは本人に送信されません。',reviewOffer:'採用条件と通知書の内容を確認してください。',sendOffer:'通知書・宛先・文面を確認して、本人への送信を進めてください。',reissueOffer:'回答期限を確認し、必要に応じて案内を作り直してください。',contact:'決定した内容を本人へ伝えてください。',openContract:a.nextAction||'契約書の準備・確認を進めてください。',formalContract:'正式な契約の締結状況を確認してください。',handoff:'本人の合意・契約を確認し、Officeへの引継ぎを進めてください。',advance:a.nextAction||'次の採用手続きを確認してください。'};
    const instruction=a.pdfFlowEnabled&&a.pdfFlowReady===false?'書類の状態を取得できません。書類・契約から再確認してください。':messages[key]||(!closed?a.nextAction:null)||fallback[current.stage]||fallback[pipeline(a).stage]||fallback.applied;
    const cta={checkInterviews:'面談予定を確認する',createOffer:'PDFを作成・確認',registerEmail:'面談を設定する',detail:closed?'履歴を見る':pipeline(a).stage==='terms'?'条件通知書を確認する':a.pdfFlowEnabled&&a.pdfFlowReady===false?'書類を確認する':['offer_sent','offer_viewed','offer_response_pending'].includes(a.status)?'回答状況を確認する':'応募者情報を見る'}[key]||a.nextActionCta||current.cta||'応募者情報を見る';
    // メール未登録でも面談設定は進められる。メール登録は補助操作（送信するときにだけ必要）。
    const secondary=key==='registerEmail'?{key:'registerEmail',cta:'メールアドレスを登録する'}:['createOffer','reviewOffer'].includes(key)?{key:'uploadOffer',cta:'作成済みPDFをアップロード'}:null;
    return {...current,key,primaryKey:key==='registerEmail'?'scheduleInterview':key,secondary,instruction,cta,tab:pipeline(a).stage==='terms'?'docs':closed||['offer_sent','offer_viewed','offer_response_pending'].includes(a.status)?'activity':a.pdfFlowEnabled&&a.pdfFlowReady===false?'docs':'overview'};
  }
  // Select the requested document type only, from the current version. Never fall back to a different file.
  function resolveDocument(kind,{documents=[],conditionDocs=null,contract=null,managed=[]}={}) {
    if(['resume','work_history','skill_sheet'].includes(kind)) {
      const file=documents.find(g=>g.docType===kind)?.latest;
      return file?{source:'application',file}:null;
    }
    const kinds=kind==='contract'?['employment_contract','labor_notice_contract','contractor_contract']:['labor_notice','labor_notice_contract','contractor_terms'];
    const formal=(contract?.docs||[]).filter(d=>!['superseded','returned'].includes(d.status)&&(!contract.offer?.id||d.offerId===contract.offer.id)&&kinds.includes(d.docKind)).sort((a,b)=>(b.revision||0)-(a.revision||0))[0];
    if(formal)return {source:'official',file:formal,allowed:Boolean(contract.perms?.salary)};
    const pdf=managed.find(d=>d.current&&!['superseded','revoked'].includes(d.state)&&d.kind==='terms'&&(kind==='notice'||d.responseMode==='contract_agree'));
    if(pdf)return {source:'managed',file:pdf};
    if(kind==='notice') {
      const row=conditionDocs?.rows?.find(r=>r.key==='notice'&&r.applicable!==false&&r.file);
      if(row&&conditionDocs.offerId)return {source:'offer',file:row,offerId:conditionDocs.offerId};
    }
    return null;
  }

  // 実際に次に行う操作を1つだけ示す。書類はローカルで作成したPDFをアップロードする。
  // 送信・公開・本人合意は従来の別操作とし、ここでは確定しない。
  function pdfUploadTarget(a) {
    if (!a?.id || isClosed(a) || ['hold','rejected'].includes(a.decision) || a.employeeId || a.handoffState === 'done') return null;
    const contractor=a.offerType === 'contractor' || a.offerType === 'spot' || a.employmentType === '業務委託';
    // 「内定通知書をまだ出せていない」というメモから、管理上の準備段階だけを選んだ場合。
    // 採用決定前のPDFは社内の下書きのみ。本人への公開はサーバ側で別に制限する。
    if (a.manualProgress?.phase==='offer'&&!a.pdfFlow)
      return {kind:'offer',title:contractor?'業務委託オファー':'合格通知書',cta:contractor?'オファーPDFをアップロード':'合格通知PDFをアップロード'};
    if (a.decision!=='hired') return null;
    if (!a.pdfFlow && a.stage === 'offer' && ['createOffer','reviewOffer'].includes(a.nextActionKey))
      return {kind:'offer',title:contractor?'業務委託オファー':'合格通知書',cta:contractor?'オファーPDFをアップロード':'合格通知PDFをアップロード'};
    // 労働条件通知書と契約書はOfficeの担当。HRのNEXTから直接登録・送信しない。
    return null;
  }

  // NEXTの選択肢は「対応段階」のメモだけを更新する。ステージ・採用判断・面談済み・契約・合意は変更しない。
  const NEXT_PHASES=[
    {key:'screening',label:'事前選考'},
    {key:'interview',label:'カジュアル面談'},
    {key:'final',label:'代表面談の準備'},
    {key:'offer',label:'内定通知書の準備（未発行）'},
    {key:'trial',label:'トライアルの準備'},
    {key:'terms',label:'条件通知書の準備'},
  ];
  function memoSuggestedPhase(note){
    const t=String(note||'').normalize('NFKC');
    if(!t||/(発行済|送信済|提出済|完了済|作成済)/.test(t))return null;
    if(/(?:内定通知|合格通知|オファー).*(?:まだ|未|できておりません|できていません|出せていません|出しておりません)/.test(t))return 'offer';
    if(/(?:条件通知|労働条件).*(?:まだ|未|できておりません|できていません)/.test(t))return 'terms';
    if(/(?:カジュアル面談|社長面談|代表面談).*(?:未|これから|必要|予定|待ち|進め|実施|スケジューリング|日程調整|予約)/.test(t))return t.includes('カジュアル')?'interview':'final';
    return null;
  }
  function nextStageChoices(a) {
    if(!a?.id||isTraining(a)||isClosed(a)||a.pdfFlow||a.employeeId||a.handoffState==='done'||['accepted','done'].includes(a.status))return [];
    const now=a.manualProgress?.phase||pipeline(a).stage;
    const suggested=memoSuggestedPhase(a.note);
    const options=NEXT_PHASES.filter(x=>x.key!==now&&(!['rejected','hold'].includes(a.decision)||x.key!=='offer')&&(['screening','interview','final','offer'].includes(x.key)||a.decision==='hired'))
      .map(x=>({...x,value:'phase:'+x.key,recommended:x.key===suggested}));
    return options.sort((x,y)=>Number(y.recommended)-Number(x.recommended));
  }

  // ---- 面談の起動（その応募者・その面談IDだけ） ----
  const interviewKinds = new Set(['casual','ceo']);
  const interviewUrl = (applicantId, interviewId) => '/hr/interviews.html?applicantId='+encodeURIComponent(applicantId)+'&interviewId='+encodeURIComponent(interviewId);
  // 開始できるのは「有効な面談記録があり、予定日時あり、未実施・未キャンセル」のときだけ。架空の面談は作らない。
  const startable = iv => Boolean(iv && iv.id && iv.scheduledAt && !iv.done && !iv.canceled && interviewKinds.has(iv.kind));
  // 一覧の行（APIが決めた nextInterviewId / nextInterviewAt / nextInterviewKind）から判定する。
  function listInterview(a) {
    if (!a?.id || isClosed(a) || a.status !== 'interview_scheduled' || !a.nextInterviewId || !a.nextInterviewAt) return null;
    if (a.nextInterviewKind && !interviewKinds.has(a.nextInterviewKind)) return null;
    return {id:a.nextInterviewId, kind:a.nextInterviewKind||null, scheduledAt:a.nextInterviewAt, href:interviewUrl(a.id,a.nextInterviewId)};
  }
  // 詳細（その応募者の面談一覧）から判定する。別の応募者の面談IDは決して返さない。
  function detailInterview(a, interviews) {
    if (!a?.id || isClosed(a) || !a.nextInterviewId) return null;
    const iv = (interviews || []).find(x => x.id === a.nextInterviewId && (!x.applicantId || x.applicantId === a.id));
    return startable(iv) ? {...iv, href:interviewUrl(a.id, iv.id)} : null;
  }
  const kindLabel = kind => kind === 'ceo' ? '最終面談' : kind === 'casual' ? 'カジュアル面談' : '面談';

  // ---- プロフィールURL（表示・埋込の前に必ず検証する） ----
  function safeUrl(value) {
    const text = String(value == null ? '' : value).trim();
    if (!text || text.length > 500 || /[\s<>"'`\\]/.test(text)) return null;
    let u; try { u = new URL(text); } catch { return null; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
    if (u.username || u.password || !u.hostname.includes('.')) return null;
    return u.href;
  }
  // iframe を禁止していることが分かっているサイト。回避はせず、別タブで開く案内だけを出す。
  const noEmbedHosts = ['wantedly.com','offerbox.jp','linkedin.com','facebook.com','instagram.com','x.com','twitter.com','github.com','green-japan.com','indeed.com','youtrust.jp','bizreach.jp','notion.so','google.com'];
  function profileLink(value) {
    const href = safeUrl(value);
    if (!href) return null;
    const host = new URL(href).hostname.toLowerCase().replace(/^www\./, '');
    const embed = href.startsWith('https:') && !noEmbedHosts.some(h => host === h || host.endsWith('.'+h));
    return {href, host, embed};
  }
  // 職種プルダウンの候補。既存の職種名（履歴）はそのまま残し、重複だけ除く。
  function jobTitleOptions(options, rows) {
    const out = [], seen = new Set();
    const add = v => { const t = String(v == null ? '' : v).trim(); if (t && !seen.has(t)) { seen.add(t); out.push(t); } };
    (options || []).forEach(add); (rows || []).forEach(a => add(a?.jobTitle));
    return out;
  }
  root.HRApplicantList = { queueStage, queueLabel, officeTarget, pdfUploadTarget, memoSuggestedPhase, nextStageChoices, listInterview, detailInterview, interviewUrl, interviewKindLabel:kindLabel, safeUrl, profileLink, jobTitleOptions, view, accepted, isClosed, fingerprint, tracker, deadline, documents, pipeline, guidance, resolveDocument, categories, categoryOf };
})(globalThis);

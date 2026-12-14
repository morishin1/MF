// EIGHT専用の試行評価。既存Level・給与・雇用判断には使わない。
export const EIGHT_DEVELOPMENT_TENANT = "4c19bc4d-ad43-4e6a-9d93-9e6091d0dbac";
export const DEVELOPMENT_TEMPLATE = {
  "version": "eight-development-v1",
  "status": "trial",
  "criteria": [
    {
      "key": "individual_outcome",
      "label": "個人としての成果",
      "weights": {
        "individual": 30,
        "manager": 10
      },
      "evidence": "合意したKPI・品質・納期・顧客課題解決"
    },
    {
      "key": "team_outcome",
      "label": "チームとしての成果",
      "weights": {
        "individual": 10,
        "manager": 30
      },
      "evidence": "チーム目標・役割分担・改善実績"
    },
    {
      "key": "autonomy",
      "label": "主体性・課題解決力",
      "weights": {
        "individual": 25,
        "manager": 15
      },
      "evidence": "仮説・判断・相談・実行と改善"
    },
    {
      "key": "growth",
      "label": "学習・成長",
      "weights": {
        "individual": 20,
        "manager": 10
      },
      "evidence": "学習内容の実務適用・改善前後の差"
    },
    {
      "key": "enablement",
      "label": "人材育成・仕組み化",
      "weights": {
        "individual": 5,
        "manager": 25
      },
      "evidence": "引継ぎ・標準化・業務委譲・育成実績"
    },
    {
      "key": "reliability",
      "label": "誠実さ・信頼性",
      "weights": {
        "individual": 10,
        "manager": 10
      },
      "evidence": "約束・報連相・情報管理・品質"
    }
  ],
  "scale": [
    {
      "value": null,
      "label": "未確認"
    },
    {
      "value": 0,
      "label": "0：基準未達（具体的事実・支援を記録）"
    },
    {
      "value": 1,
      "label": "1：支援を受けても一部達成"
    },
    {
      "value": 2,
      "label": "2：必要な支援を受け概ね達成"
    },
    {
      "value": 3,
      "label": "3：基準を安定して達成"
    },
    {
      "value": 4,
      "label": "4：基準を超える成果・再現性"
    }
  ],
  "managerFields": [
    [
      "expectations",
      "育成対象・期待成果"
    ],
    [
      "support",
      "必要な教育・支援"
    ],
    [
      "delegation",
      "任せた業務・権限・相談条件"
    ],
    [
      "outcomes",
      "本人の自走・成果の変化"
    ],
    [
      "continuity",
      "品質・継続性・属人化の変化"
    ]
  ],
  "roles": [
    {
      "key": "individual",
      "label": "一般社員・専門職"
    },
    {
      "key": "manager",
      "label": "管理職"
    }
  ],
  "courses": [
    {
      "key": "core",
      "slug": "eight-employee-core-v1",
      "title": "社員基礎研修",
      "audience": "育成人材",
      "practice": "担当業務1件を完了条件に従って実行する"
    },
    {
      "key": "self",
      "slug": "eight-employee-self-v1",
      "title": "自走型人材育成",
      "audience": "一般・中途社員",
      "practice": "4週間の改善テーマで目標・結果・差分・次の施策を記録"
    },
    {
      "key": "system",
      "slug": "eight-employee-system-v1",
      "title": "中堅社員育成",
      "audience": "経験者・専門職",
      "practice": "他の社員が安全に再現できる手順・仕組みをつくる"
    },
    {
      "key": "lead",
      "slug": "eight-employee-lead-v1",
      "title": "リーダー・管理職育成",
      "audience": "リーダー候補・管理職",
      "practice": "90日間の委譲・育成実践（受講修了とは別）"
    },
    {
      "key": "biz",
      "slug": "eight-employee-biz-v1",
      "title": "経営・事業責任者育成",
      "audience": "事業責任者・幹部候補",
      "practice": "事業改善提案と承認範囲での実践・報告"
    }
  ]
};
export function developmentScore(role,ratings){
  if(!["individual","manager"].includes(role))throw new Error("評価対象の役割を選択してください");
  let units=0, checkedWeight=0, unconfirmed=[];
  for(const item of DEVELOPMENT_TEMPLATE.criteria){
    const v=ratings?.[item.key]?.rating;
    if(v===undefined||v===null){unconfirmed.push(item.key);continue;}
    if(!Number.isInteger(v)||v<0||v>4)throw new Error("評価値は0〜4または未確認です");
    const w=item.weights[role];units+=w*v;checkedWeight+=w;
  }
  const checkedScore=Math.round(units*2.5)/10;
  return {checkedScore,checkedWeight,unconfirmed,finalScore:unconfirmed.length?null:checkedScore};
}
export function normalizeDevelopmentTrial(input){
  if(input===null)return null;
  if(!input||typeof input!=="object"||Array.isArray(input)||!["individual","manager"].includes(input.role))throw new Error("育成評価の役割が正しくありません");
  if(input.version!==DEVELOPMENT_TEMPLATE.version)throw new Error("評価基準のバージョンを確認してください");
  const trim=v=>typeof v==="string"?v.trim().slice(0,1200):"";
  const ratings={};
  for(const c of DEVELOPMENT_TEMPLATE.criteria){
    const raw=input.ratings?.[c.key]??{};
    const rating=raw.rating??null;
    if(rating!==null&&(!Number.isInteger(rating)||rating<0||rating>4))throw new Error(c.label+"の評価値が正しくありません");
    const evidence=trim(raw.evidence);
    if(rating!==null&&!evidence)throw new Error(c.label+"の具体的な評価根拠を記入してください");
    ratings[c.key]={rating,evidence};
  }
  const managerEvidence={};
  if(input.role==="manager"){
    for(const [key,label] of DEVELOPMENT_TEMPLATE.managerFields){
      managerEvidence[key]=trim(input.managerEvidence?.[key]);
      if(ratings.enablement.rating!==null&&!managerEvidence[key])throw new Error(label+"を記入してください（未確認なら育成評価も未確認にしてください）");
    }
  }
  return {version:DEVELOPMENT_TEMPLATE.version,status:"trial",role:input.role,ratings,managerEvidence,score:developmentScore(input.role,ratings)};
}

// 既存社員名簿の認証IDを利用。表示名で照合しない。RLSと同じ在籍条件を追加確認する。
// 呼び出し元が本人／担当者のアクセスを認可した場合にのみ呼ぶ。コース未公開・未割当のリンクは返さない。
export async function loadEmployeeDevelopment(sb, tenantId, employeeId, expectedUserId = null) {
  if (tenantId !== EIGHT_DEVELOPMENT_TENANT) return null;
  const catalog = DEVELOPMENT_TEMPLATE.courses;
  const result = (status, items = catalog.map(c => ({...c,status}))) => ({status, courses:items});
  try {
    const {data:e,error:ee} = await sb.from("gw_employees").select("id,user_id,status,employee_kind,employment_type,joined_on,left_on").eq("id",employeeId).eq("tenant_id",tenantId).maybeSingle();
    if(ee) throw ee;
    if(!e || (expectedUserId && e.user_id !== expectedUserId)) return result("not_linked");
    const today = new Date(Date.now()+9*3600000).toISOString().slice(0,10);
    if(e.status!=="active" || e.employee_kind!=="proper" || !["正社員","契約社員","アルバイト"].includes(e.employment_type) || (e.joined_on && e.joined_on>today) || (e.left_on && e.left_on<today)) return result("not_eligible");
    if(!e.user_id) return result("not_linked");
    const lms = sb.schema("lms");
    const read = async q => { const {data,error}=await q; if(error)throw error; return data||[]; };
    const all = await read(lms.from("courses").select("id,slug,internal_released,delivery_mode").in("slug",catalog.map(c=>c.slug)).eq("delivery_mode","internal").is("archived_at",null));
    const released=all.filter(c=>c.internal_released===true);
    const enrollments=released.length?await read(lms.from("enrollments").select("course_id").eq("user_id",e.user_id).in("course_id",released.map(c=>c.id))):[];
    const enrolledIds=new Set(enrollments.map(r=>r.course_id));
    const active=released.filter(c=>enrolledIds.has(c.id));
    const now=new Date().toISOString();
    const sprints=active.length?await read(lms.from("sprints").select("id,course_id").in("course_id",active.map(c=>c.id)).is("archived_at",null).or("publish_at.is.null,publish_at.lte."+now)):[];
    const lessons=sprints.length?await read(lms.from("lessons").select("id,sprint_id").in("sprint_id",sprints.map(s=>s.id)).is("archived_at",null).or("publish_at.is.null,publish_at.lte."+now)):[];
    const progress=lessons.length?await read(lms.from("lesson_progress").select("lesson_id").eq("user_id",e.user_id).eq("completed",true).in("lesson_id",lessons.map(l=>l.id))):[];
    const done=new Set(progress.map(p=>p.lesson_id));
    return result("ok",catalog.map(c=>{
      const row=all.find(r=>r.slug===c.slug);
      if(!row||!row.internal_released)return {...c,status:"preparing"};
      if(!enrolledIds.has(row.id))return {...c,status:"unassigned"};
      const ids=new Set(sprints.filter(s=>s.course_id===row.id).map(s=>s.id));
      const ls=lessons.filter(l=>ids.has(l.sprint_id));
      return {...c,status:"enrolled",completedLessons:ls.filter(l=>done.has(l.id)).length,totalLessons:ls.length,href:"https://mugendojo.jp/student/courses/"+encodeURIComponent(row.id)};
    }));
  } catch { return result("unavailable"); }
}

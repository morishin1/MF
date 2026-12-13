const $ = key => document.getElementById("campaign-trend-" + key);
const format = n => n.toLocaleString("ja-JP");
const measured = n => Number.isSafeInteger(n) && n >= 0;
const shortDate = date => date.slice(5).replace("-", "/");

function svg(tag, attrs, label) {
  const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
  if (label !== undefined) el.textContent = label;
  return el;
}

function lineChart(days, metric, label) {
  const chart = svg("svg", { viewBox: "0 0 390 154", role: "img",
    "aria-label": label + "の日別推移 " + days[0].date + "〜" + days.at(-1).date });
  const max = Math.max(1, ...days.map(d => d[metric] ?? 0));
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1, max / 3)));
  const step = [1, 2, 5, 10].map(n => n * magnitude).find(n => n >= max / 3);
  const ceiling = Math.ceil(max / step) * step;
  const left = 56, right = 368, bottom = 126;
  const x = i => left + i * (right - left) / (days.length - 1);
  const y = value => bottom - (bottom - 12) * value / ceiling;
  for (let n = 0; n <= ceiling; n += step) {
    chart.append(svg("line", { x1: left, x2: right, y1: y(n), y2: y(n), class: "trend-grid" }),
      svg("text", { x: left - 7, y: y(n) + 4, "text-anchor": "end" }, format(n)));
  }
  for (const i of [0, Math.floor(days.length / 2), days.length - 1]) {
    chart.append(svg("text", { x: x(i), y: 147, "text-anchor": "middle" }, shortDate(days[i].date)));
  }
  const segments = [], dots = [];
  let connected = false;
  days.forEach((day, i) => {
    const value = day[metric];
    if (!measured(value)) { connected = false; return; }
    segments.push((connected ? "L" : "M") + x(i) + " " + y(value));
    const dot = svg("circle", { cx: x(i), cy: y(value), r: days.length > 7 ? 2.5 : 3.5 });
    dot.append(svg("title", {}, day.date + "　" + label + " " + format(value)));
    dots.push(dot);
    connected = true;
  });
  chart.append(svg("path", { d: segments.join(" "), fill: "none" }), ...dots);
  return chart;
}

function dataTable(days, metric, label) {
  const details = document.createElement("details"), toggle = document.createElement("summary");
  toggle.textContent = "日別の数値を見る";
  const table = document.createElement("table"), head = table.createTHead().insertRow();
  for (const heading of ["日付", label]) {
    const th = document.createElement("th"); th.scope = "col"; th.textContent = heading; head.append(th);
  }
  const body = table.createTBody();
  for (const day of [...days].reverse()) {
    const row = body.insertRow();
    row.insertCell().textContent = day.date;
    row.insertCell().textContent = measured(day[metric]) ? format(day[metric]) : "未計測";
  }
  details.append(toggle, table);
  return details;
}

function emptyMessage(state, metric) {
  const press = metric === "prViews";
  switch (state) {
    case "no_url": return press ? "PR TIMESの公開URLを登録してください。" : "LPの公開URLを登録してください。";
    case "unconfigured": return press ? "PR TIMESの日別レポートが未連携です。" : "このLPのドメインに対するGA4連携を確認してください。";
    case "missing_tab": return "PR TIMES連携レポートに「日別」シートを追加してください。";
    case "no_access": return press ? "PR TIMESレポートの閲覧権限を確認してください。" : "GA4の閲覧権限とData APIの設定を確認してください。";
    case "restricted": return "GA4の集計制限により、正確な日別の数値を表示できません。";
    case "hash_route": return "このLPは # でページを切り替えるため、URL別に集計できません。";
    case "ok":
      if (metric === "registrations") return "この期間に会員登録の記録がありません。LP側で sign_up イベントを計測しているか確認してください。";
      if (metric === "inquiries") return "この期間に問い合わせの記録がありません。LP側で generate_lead イベントを計測しているか確認してください。";
      return press ? "日別レポートに、この期間の記事閲覧数の記録がありません。" : "GA4に、この期間・流入条件に該当するLP訪問の記録がありません。";
    default: return "集計元から取得できませんでした。時間をおいて開き直してください。";
  }
}

export function mountDailyTrend(labels, fetchTrend) {
  const metric = $("metric"), period = $("period"), status = $("status"), plot = $("plot");
  let generation = 0, report, campaign;
  function draw() {
    if (!report) return;
    plot.replaceChildren();
    const key = metric.value, days = report.days.slice(-Number(period.value));
    const isPress = key === "prViews";
    const scope = isPress ? "PR TIMESの記事閲覧" : campaign.pressUrl ? "PR経由と確認できたLP流入" : "登録LPへの流入";
    if (!days.some(day => measured(day[key]))) {
      status.textContent = emptyMessage(report.sources[isPress ? "press" : "lp"], key);
      return;
    }
    status.textContent = scope + "。当日分は集計途中です。記録のない日はグラフに点を表示しません。";
    plot.append(lineChart(days, key, labels[key]), dataTable(days, key, labels[key]));
  }
  metric.onchange = period.onchange = draw;
  return { async open(item) {
    const current = ++generation;
    campaign = item; report = null; plot.replaceChildren(); metric.replaceChildren();
    for (const [key, label] of Object.entries(labels)) {
      if (key === "prViews" ? item.pressUrl : item.lpUrl) metric.add(new Option(label, key));
    }
    metric.value = item.lpUrl ? "visits" : "prViews";
    period.value = "30";
    metric.disabled = period.disabled = true;
    if (!metric.length) { status.textContent = "公開URLを登録すると日別の推移を確認できます。"; return; }
    status.textContent = "日別の実績を読み込み中…";
    try {
      const result = await fetchTrend(item.id);
      if (current !== generation) return;
      if (result.id !== item.id || result.version !== item.version || !Array.isArray(result.days) ||
          result.days.length !== 30 || !result.sources) throw Error("trend_unavailable");
      report = result;
      if (!report.days.some(day => measured(day[metric.value]))) {
        const first = [...metric.options].find(opt => report.days.some(day => measured(day[opt.value])));
        if (first) metric.value = first.value;
      }
      metric.disabled = metric.length === 1; period.disabled = false;
      draw();
    } catch {
      if (current === generation) status.textContent = "日別の推移を取得できませんでした。施策を開き直してください。";
    }
  } };
}

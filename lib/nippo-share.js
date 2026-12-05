// 共有欄に載せるのは、提出された日報の公開対象項目だけ。
import { isDone } from "./nippo.js";

export const PROMPT_VERSION = "share_counts_v1";
export const isConfigured = () => false;

export function publicSource(n) {
  const items = (n.work_items || []).filter((w) => w.task && !w.schedule_event_id);
  return {
    date: n.work_date,
    topPriority: n.top_priority || null,
    // task と result だけ。undone_reason（できなかった理由）は渡さない。
    // done は、一言を書いていなくても できた ことを伝えるために添える
    items: items.map((w) => ({ task: w.task, result: w.result || null, done: isDone(w) })),
    doneCount: items.filter(isDone).length,
    itemCount: items.length,
    kpiName: n.goal_today || null,
    kpiTarget: n.kgi_target ?? null,
    kpiActual: n.kgi_actual ?? null,
    tomorrow: n.tomorrow_plan || null,
  };
}

/** 共有するだけの中身があるか。空の日報からサマリーを作らない */
export const hasShareable = (src) =>
  Boolean(src.itemCount || src.tomorrow);

export async function summarizeForShare(nippo) {
  const src = publicSource(nippo);
  if (!hasShareable(src)) return { ok: false, detail: "nothing_to_share", attempts: 0 };
  return {
    ok: true,
    model: null,
    attempts: 0,
    result: {
      did: src.itemCount ? `記録した業務 ${src.itemCount}件` : "日報を提出しました",
      result: src.itemCount ? `完了 ${src.doneCount}件` : null,
      learn: null,
      tomorrow: null,
    },
  };
}

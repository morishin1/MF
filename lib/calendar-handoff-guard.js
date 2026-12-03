import { json } from "./http.js";

export function requireHandoff(res) {
  return json(res,409,{error:"consent_required",hint:"今日のおしごと・カレンダーの「仕事の受け渡し」から依頼してください。",url:"/calendar.html"});
}

/** Preview deployments sharing the live database may read but cannot perform the new writes. */
export function previewUsesLiveCalendar() {
  return process.env.VERCEL_ENV === "preview" && process.env.SUPABASE_URL?.includes("htglvascsuqkixpmclwr");
}

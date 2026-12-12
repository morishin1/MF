// PR TIMES article identity is the same on the .jp and .com domains.
export function pressPage(value) {
  if (typeof value !== "string" || value.length > 1900 || /\s/.test(value)) return null;
  try {
    const u = new URL(value);
    if (!["https://prtimes.jp", "https://prtimes.com"].includes(u.origin) || u.username || u.password ||
        !/^\/main\/html\/rd\/p\/\d+\.\d+\.html$/.test(u.pathname)) return null;
    return u.origin + u.pathname;
  } catch { return null; }
}

export const pressKey = url => new URL(url).pathname.split("/").pop().replace(/\.html$/, "");
export const campaignCode = press => "prtimes-" + pressKey(press);

export function trackingLink(press, lp) {
  if (!pressPage(press) || !lp) return "";
  try {
    const u = new URL(lp);
    if (u.protocol !== "https:" || u.username || u.password) return "";
    u.searchParams.set("utm_source", "prtimes");
    u.searchParams.set("utm_medium", "press_release");
    u.searchParams.set("utm_campaign", campaignCode(press));
    return u.href;
  } catch { return ""; }
}

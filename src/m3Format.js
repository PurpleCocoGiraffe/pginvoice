// Display formatting shared by the Material 3 modules (Ad Reporting, Client
// Goals). It lives here rather than inside either module so the two cannot
// print the same figure two different ways.
//
// Null always prints as "n/a", never as 0 -- the same rule as wagesFormat.js. A
// figure we were not given is not a zero, and showing it as one is how a blank
// month comes to look like a bad month.

export const NA = "n/a";

export const fmtMoney = (v, currency = "AUD") => (v === null || v === undefined ? NA
  : `$${Math.round(v).toLocaleString("en-AU")}${currency && currency !== "AUD" ? ` ${currency}` : ""}`);
export const fmtMoney2 = (v) => (v === null || v === undefined ? NA : `$${v.toFixed(2)}`);
export const fmtNum = (v) => (v === null || v === undefined ? NA : Math.round(v).toLocaleString("en-AU"));
export const fmtPct = (v, dp = 2) => (v === null || v === undefined ? NA : `${(v * 100).toFixed(dp)}%`);
export const fmtSignedPct = (v) => (v === null || v === undefined ? NA
  : `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${Math.abs(v * 100).toFixed(0)}%`);
// Hours, written the way the rest of the app writes them.
export const fmtHours = (v) => (v === null || v === undefined ? NA : `${Number(v).toFixed(1)}h`);

export function monthLabel(month) {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return month || NA;
  const [y, m] = month.split("-").map(Number);
  // Day 1 at noon UTC: far enough from either boundary that no timezone can
  // shift it into the neighbouring month (the off-by-one this codebase has
  // been bitten by before).
  return new Date(Date.UTC(y, m - 1, 1, 12)).toLocaleDateString("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });
}

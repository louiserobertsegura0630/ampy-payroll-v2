// Dates as plain strings ("2026-11-26", "2026-11-26T07:00"). Everything is local Melbourne time written down, never
// shifted through a time zone, so a Thursday is always a Thursday. Pure — no clock, no database.
const DAY_MS = 86400000;
export const at = (s) => { const [d, t = "00:00"] = s.split("T"); const [y, m, dd] = d.split("-").map(Number); const [hh, mm] = t.split(":").map(Number); return Date.UTC(y, m - 1, dd, hh, mm); };
export const dayOf = (s) => s.slice(0, 10);
export const toDay = (ms) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (day, n) => toDay(at(day) + n * DAY_MS);
export const weekday = (day) => new Date(at(day)).getUTCDay(); // 0 Sun … 6 Sat
export const isWeekend = (day) => [0, 6].includes(weekday(day));
export const hoursBetween = (a, b) => Math.round(((at(b) - at(a)) / 3600000) * 10000) / 10000;
/** The first Thursday on or after a day. */
export const thursdayFrom = (day) => addDays(day, (4 - weekday(day) + 7) % 7);
/** The pay week a day falls in: Thu → Wed, paid on the Thursday after. */
export function payWeekOf(day) {
  const back = (weekday(day) - 4 + 7) % 7; const start = addDays(day, -back);
  return { start, end: addDays(start, 6), payDay: addDays(start, 7) };
}
export const round2 = (n) => Math.round(Number((n * 100).toFixed(6))) / 100; // cents, half up — 133.875 → 133.88 (plain Math.round gives 133.87 from float noise)
export const money = (n) => "$" + round2(n).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const dayLabel = (day) => new Date(at(day)).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

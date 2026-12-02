// Hours worked → paid hours → wages. Pure. Mirrors Finance's processes:
//   · hours worked = the union of a person's clocked intervals (job + non-job), overlaps merged, each block on the day it starts
//   · unpaid lunch: a day over lunchAfterHours loses lunchMinutes unless the timesheets already have a gap that long
//   · hour fixes (approved) replace the day's clocked hours
//   · weekly split: first 38 h ordinary, next 2 h at 1.5×, the rest at 2×; weekend days at 1.5×; public holidays at 2.5×
//   · leave never counts toward the 38
import { at, dayOf, hoursBetween, isWeekend, round2 } from "./dates.js";

/** Merge a person's timesheet rows ({ from, to }) into non-overlapping blocks, grouped by the day they start. */
export function mergeDays(rows) {
  const sorted = rows.filter((r) => r.from && r.to && at(r.to) > at(r.from)).slice().sort((a, b) => at(a.from) - at(b.from));
  const blocks = [];
  for (const r of sorted) {
    const last = blocks[blocks.length - 1];
    if (last && at(r.from) <= at(last.to)) { if (at(r.to) > at(last.to)) last.to = r.to; } else blocks.push({ from: r.from, to: r.to });
  }
  const days = {};
  for (const b of blocks) { const d = dayOf(b.from); (days[d] ||= []).push(b); }
  return days;
}

/** One day's paid hours: worked (merged) minus unpaid lunch when no gap covers it. */
export function dayHours(blocks, s) {
  const worked = blocks.reduce((a, b) => a + hoursBetween(b.from, b.to), 0);
  let gap = 0; for (let i = 1; i < blocks.length; i++) gap = Math.max(gap, hoursBetween(blocks[i - 1].to, blocks[i].from));
  const lunch = worked > s.lunchAfterHours && gap * 60 < s.lunchMinutes ? s.lunchMinutes / 60 : 0;
  return { worked: round2(worked), lunch: round2(lunch), paid: round2(Math.max(0, worked - lunch)), gapTaken: lunch === 0 && gap * 60 >= s.lunchMinutes, from: blocks[0]?.from ?? null, to: blocks[blocks.length - 1]?.to ?? null };
}

/**
 * A pay week for one person. rows = timesheets; fixes = approved hour fixes [{ day, hours }]; days = the 7 days of the week.
 * → { days: [{ day, worked, lunch, paid, kind }], buckets: { ordinary, ot1, ot2, weekend, holiday }, pay: {...}, total, hours }
 */
export function weekHours({ rows, fixes = [], days, rate, settings: s }) {
  const merged = mergeDays(rows);
  const out = days.map((day) => {
    const fix = fixes.find((f) => f.day === day);
    const h = merged[day] ? dayHours(merged[day], s) : { worked: 0, lunch: 0, paid: 0, from: null, to: null };
    const paid = fix ? round2(fix.hours) : h.paid;
    const kind = s.publicHolidays.includes(day) ? "holiday" : isWeekend(day) ? "weekend" : "weekday";
    return { day, worked: h.worked, lunch: h.lunch, paid, kind, fixed: Boolean(fix), from: h.from, to: h.to };
  });
  const weekdayHours = out.filter((d) => d.kind === "weekday").reduce((a, d) => a + d.paid, 0);
  const buckets = {
    ordinary: round2(Math.min(weekdayHours, s.ordinaryWeeklyHours)),
    ot1: round2(Math.min(Math.max(weekdayHours - s.ordinaryWeeklyHours, 0), s.otFirstHours)),
    ot2: round2(Math.max(weekdayHours - s.ordinaryWeeklyHours - s.otFirstHours, 0)),
    weekend: round2(out.filter((d) => d.kind === "weekend").reduce((a, d) => a + d.paid, 0)),
    holiday: round2(out.filter((d) => d.kind === "holiday").reduce((a, d) => a + d.paid, 0)),
  };
  const r = Number(rate || 0);
  const pay = { ordinary: round2(buckets.ordinary * r), ot1: round2(buckets.ot1 * r * s.otFirstMult), ot2: round2(buckets.ot2 * r * s.otAfterMult), weekend: round2(buckets.weekend * r * s.weekendMult), holiday: round2(buckets.holiday * r * s.publicHolidayMult) };
  const total = round2(Object.values(pay).reduce((a, b) => a + b, 0));
  const hours = round2(Object.values(buckets).reduce((a, b) => a + b, 0));
  return { days: out, buckets, pay, total, hours, rate: r, noRate: !r };
}

// "Forgot to clock out", "still clocked in" and "left early". Pure. Ampy Payroll Manual (Hours):
//   · forgot to clock out (or ServiceTitan clocked them out at midnight) → pay to a PROVEN finish: the last job finished that
//     day (job clock) + the drive back + 6 min. Never to midnight, never clock-in + 7.6 h. The tech confirms it or corrects
//     it; an admin approves any extra time. No job times that day → nothing to prove, the day waits for the office.
//   · still clocked in → the person can't sign off yet; the app shows "You're still clocked in. Please clock out in ServiceTitan."
//   · left early → the app just asks why; it never cuts pay.
import { at, dayOf } from "./dates.js";

const addMinutes = (stamp, m) => new Date(at(stamp) + m * 60000).toISOString().slice(0, 16);
export const clock = (stamp) => { const [h, m] = stamp.slice(11, 16).split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "pm" : "am"}`; };

/** A clock-out ServiceTitan made at midnight (or left at 23:59) counts as no clock-out at all. */
export const isMidnightOut = (t) => Boolean(t.to) && dayOf(t.to) !== dayOf(t.from) ? t.to.slice(11, 16) === "00:00" : Boolean(t.to) && t.to.slice(11, 16) >= "23:59";
/** Is this day-clock row still open (no clock-out, or a midnight one)? */
export const isOpenDay = (t) => t.kind === "day" && (!t.to || isMidnightOut(t));

/** Is the person still clocked in right now (an open row today)? */
export function stillClockedIn({ rows, now }) {
  return rows.some((t) => dayOf(t.from) === dayOf(now) && t.from <= now && (!t.to || t.to > now));
}

/** A day's open day-clock row (no clock-out, or a midnight one) once the day is over → the proven finish, or null. */
export function provenFinish({ day, rows, now, person, settings: s }) {
  const open = rows.find((t) => isOpenDay(t) && dayOf(t.from) === day);
  if (!open || day >= dayOf(now)) return null; // today: still clocked on, nothing to prove yet
  const jobs = rows.filter((t) => t.jobId && t.to && dayOf(t.from) === day).sort((a, b) => at(a.to) - at(b.to));
  const last = jobs[jobs.length - 1];
  const midnight = isMidnightOut(open);
  if (!last) return { day, rowId: open.id, from: open.from, finish: null, midnight, note: `${midnight ? "Clocked out at midnight" : "No clock-out"} and no job times that day — the office needs to set the finish (unpaid until answered)` };
  const drive = person.driveBackMinutes ?? s.driveBackMinutes, unload = s.unloadMinutes;
  const finish = addMinutes(last.to, drive + unload);
  return { day, rowId: open.id, from: open.from, lastJob: last.to, driveMinutes: drive, unloadMinutes: unload, finish, midnight, note: `${midnight ? "Clocked out at midnight · " : ""}Last job finished ${clock(last.to)} + ${drive} min drive back + ${unload} min unload` };
}

/** The rows the pay rules should use: open day rows closed at their proven finish (when there is one). */
export function closeOpenDays({ rows, now, person, settings: s }) {
  const proven = [];
  const out = rows.map((t) => {
    if (!isOpenDay(t)) return t;
    const p = provenFinish({ day: dayOf(t.from), rows, now, person, settings: s });
    if (p?.finish) { proven.push(p); return { ...t, to: p.finish, proven: true }; }
    if (p) proven.push(p);
    return { ...t, to: null }; // a midnight clock-out with nothing to prove is unpaid until answered
  });
  return { rows: out, proven };
}

/** Weekdays paid under a full day (7.6 h) that aren't leave or holidays → "left early?" prompts (never a pay cut). */
export function shortDays({ days, leaveDays = [], settings: s }) {
  return days.filter((d) => d.kind === "weekday" && d.paid > 0 && d.paid < s.leaveHoursPerDay && !leaveDays.includes(d.day) && d.to).map((d) => ({ day: d.day, paid: d.paid, finished: d.to }));
}

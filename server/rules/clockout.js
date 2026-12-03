// "Forgot to clock out" and "left early". Pure. Meeting notes 3 Dec:
//   · forgot to clock out → the app pays to a PROVEN finish: the last job finished that day (job clock) + the drive back to
//     the shed + 10 min unload. The tech confirms it or corrects it; an admin approves any extra time. No job times that day
//     → nothing to prove, the day waits for the office.
//   · left early → the app just asks why; it never cuts pay.
import { at, dayOf } from "./dates.js";

const addMinutes = (stamp, m) => new Date(at(stamp) + m * 60000).toISOString().slice(0, 16);
export const clock = (stamp) => { const [h, m] = stamp.slice(11, 16).split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h >= 12 ? "pm" : "am"}`; };

/** A day's open day-clock row (no clock-out) once the day is over → the proven finish, or null. */
export function provenFinish({ day, rows, now, person, settings: s }) {
  const open = rows.find((t) => t.kind === "day" && !t.to && dayOf(t.from) === day);
  if (!open || day >= dayOf(now)) return null; // today: still clocked on, nothing to prove yet
  const jobs = rows.filter((t) => t.jobId && t.to && dayOf(t.from) === day).sort((a, b) => at(a.to) - at(b.to));
  const last = jobs[jobs.length - 1];
  if (!last) return { day, rowId: open.id, from: open.from, finish: null, note: "No clock-out and no job times that day — the office needs to set the finish" };
  const drive = person.driveBackMinutes ?? s.driveBackMinutes, unload = s.unloadMinutes;
  const finish = addMinutes(last.to, drive + unload);
  return { day, rowId: open.id, from: open.from, lastJob: last.to, driveMinutes: drive, unloadMinutes: unload, finish, note: `Last job finished ${clock(last.to)} + ${drive} min drive back + ${unload} min unload` };
}

/** The rows the pay rules should use: open day rows closed at their proven finish (when there is one). */
export function closeOpenDays({ rows, now, person, settings: s }) {
  const proven = [];
  const out = rows.map((t) => {
    if (t.kind !== "day" || t.to) return t;
    const p = provenFinish({ day: dayOf(t.from), rows, now, person, settings: s });
    if (p?.finish) { proven.push(p); return { ...t, to: p.finish, proven: true }; }
    if (p) proven.push(p);
    return t;
  });
  return { rows: out, proven };
}

/** Weekdays paid under a full day (7.6 h) that aren't leave or holidays → "left early?" prompts (never a pay cut). */
export function shortDays({ days, leaveDays = [], settings: s }) {
  return days.filter((d) => d.kind === "weekday" && d.paid > 0 && d.paid < s.leaveHoursPerDay && !leaveDays.includes(d.day) && d.to).map((d) => ({ day: d.day, paid: d.paid, finished: d.to }));
}

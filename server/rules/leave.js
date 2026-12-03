// Leave → pay lines. Pure. Mirrors Finance: approved leave only; 7.6 h a day at most (weekends and public holidays 0);
// annual leave adds a loading line; sick leave over the certificate-free days is HELD until a certificate is in; unpaid
// leave shows at $0; leave never counts toward the 38 ordinary hours (so it never makes overtime).
import { addDays, at, isWeekend, round2 } from "./dates.js";

export const LEAVE_KINDS = ["annual", "sick", "carers", "unpaid", "other"];

/** The days a leave request covers (whole days from→to, or one part day with hours). */
export function leaveDays(req, s) {
  const days = [];
  if (req.partDay) return [{ day: req.from, hours: round2(Math.min(req.hours, s.leaveHoursPerDay)) }];
  for (let d = req.from; at(d) <= at(req.to); d = addDays(d, 1)) if (!isWeekend(d) && !s.publicHolidays.includes(d)) days.push({ day: d, hours: s.leaveHoursPerDay });
  return days;
}

/** Pay lines for the approved leave that falls in a week. certs = days with a sick certificate. */
export function leaveLines({ requests, weekDays, rate, certs = [], settings: s }) {
  const lines = [], held = [];
  for (const req of requests.filter((r) => r.state === "approved")) {
    const days = leaveDays(req, s).filter((d) => weekDays.includes(d.day));
    const sickDays = days.length;
    days.forEach((d, i) => {
      const paidKind = ["annual", "sick", "carers"].includes(req.kind);
      const amount = paidKind ? round2(d.hours * rate) : 0;
      const line = { kind: "leave", leaveKind: req.kind, day: d.day, hours: d.hours, amount, requestId: req.id };
      if (["sick", "carers"].includes(req.kind) && sickDays > s.sickCertificateAfterDays && !certs.includes(d.day)) { held.push({ ...line, reason: "Held — sick certificate needed" }); return; }
      lines.push(line);
      if (req.kind === "annual" && amount) lines.push({ kind: "leave-loading", day: d.day, hours: 0, amount: round2(amount * s.annualLeaveLoadingPct / 100), requestId: req.id });
    });
  }
  return { lines, held, total: round2(lines.reduce((a, l) => a + l.amount, 0)) };
}

/** Can this request be made? Blocked periods refuse annual / unpaid / other; sick and carer's are always allowed. */
export function leaveAllowed(req, blocked = []) {
  if (["sick", "carers"].includes(req.kind)) return { ok: true };
  const hit = blocked.find((b) => !(at(req.to || req.from) < at(b.from) || at(req.from) > at(b.to)));
  return hit ? { ok: false, reason: `${hit.from} – ${hit.to} · ${hit.message}` } : { ok: true };
}

/** Who gets leave and paid public holidays: employees (full-time / part-time). Contractors and casuals don't. */
export const getsLeave = (person) => !["contractor", "casual"].includes(person?.employmentType) && !person?.offPayroll;

/**
 * Weekday public holidays in the week that the person did NOT work → paid as an ordinary day (7.6 h at their rate).
 * Never counts toward the 38. A holiday they worked is paid at the public holiday rate in hours.js instead.
 */
export function publicHolidayLines({ person, weekDays, workedByDay, rate, settings: s }) {
  if (!getsLeave(person)) return [];
  return weekDays.filter((d) => s.publicHolidays.includes(d) && !isWeekend(d) && !(workedByDay[d] > 0))
    .map((d) => ({ kind: "public-holiday", day: d, hours: s.leaveHoursPerDay, amount: round2(s.leaveHoursPerDay * rate) }));
}

/**
 * Leave balance on a day: the opening balance (as at a date) + what has built up since (full-time: 152 h annual and 76 h
 * sick a year, built up week by week) − approved leave taken since. → { annual, sick, asAt } in hours, or null (no leave).
 */
export function leaveBalance({ person, requests, today, settings: s }) {
  if (!getsLeave(person)) return null;
  const open = person.leaveOpening ?? { asAt: today, annual: 0, sick: 0 };
  const weeks = Math.max(0, Math.floor((at(today) - at(open.asAt)) / (7 * 86400000)));
  const taken = { annual: 0, sick: 0 };
  for (const r of requests.filter((x) => x.personId === person.id && x.state === "approved")) {
    const bucket = r.kind === "annual" ? "annual" : ["sick", "carers"].includes(r.kind) ? "sick" : null; if (!bucket) continue;
    for (const d of leaveDays(r, s)) if (d.day >= open.asAt && d.day <= today) taken[bucket] += d.hours;
  }
  return {
    asAt: today,
    annual: round2(open.annual + (weeks * s.annualLeaveHoursPerYear) / 52 - taken.annual),
    sick: round2(open.sick + (weeks * s.sickLeaveHoursPerYear) / 52 - taken.sick),
    takenSinceOpening: { annual: round2(taken.annual), sick: round2(taken.sick) },
  };
}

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

// Leave → pay lines. Pure. Follows the Ampy Payroll Manual (Leave):
//   · approved leave only; 7.6 h a full day at the rate (weekends and public holidays 0); annual leave adds a 17.5% loading
//     line; sick and carer's leave no loading; unpaid leave $0; leave counts toward the 38 (hours.js)
//   · every sick day needs a certificate or statutory declaration: a missing one blocks that week's Sign button (Cody to
//     decide, #21), but sick pay is still paid on time — unless the setting "Hold sick days without a certificate" is on
//   · no leave balance left → the day becomes unpaid leave / unpaid sick leave; part of a day left → that part is paid and
//     the rest unpaid (Kat #10). Kat: no negative balances unless exceptional, approved and written down — so "pay anyway"
//     needs a written reason. Xero's balance is the real one: the app starts from it (person.leaveOpening).
//   · Christmas shutdown days (Kat #4) are annual leave with loading, taken off the balance; not enough balance → the
//     rest is unpaid for now and flagged for Kat. Real public holidays are never taken off the balance.
import { addDays, at, isWeekend, round2 } from "./dates.js";

export const LEAVE_KINDS = ["annual", "sick", "carers", "unpaid", "other"];

/** The days a leave request covers (whole days from→to, or one part day with hours). */
export function leaveDays(req, s) {
  const days = [];
  if (req.partDay) return [{ day: req.from, hours: round2(Math.min(req.hours, s.leaveHoursPerDay)) }];
  for (let d = req.from; at(d) <= at(req.to); d = addDays(d, 1)) if (!isWeekend(d) && !s.publicHolidays.includes(d)) days.push({ day: d, hours: s.leaveHoursPerDay });
  return days;
}

const PAID_KINDS = ["annual", "sick", "carers"];
const bucketOf = (kind) => (kind === "annual" ? "annual" : ["sick", "carers"].includes(kind) ? "sick" : null);

/**
 * Pay lines for the approved leave that falls in a week. certs = days with a certificate (or the owner's "accept without");
 * ledger = leaveLedger(...).paid (hours of each day the balance covers); no ledger → every day is paid.
 * → { lines, held, certMissing, countByDay, total }
 */
export function leaveLines({ requests, weekDays, rate, certs = [], ledger = null, settings: s }) {
  const lines = [], held = [], certMissing = [], countByDay = {};
  for (const req of requests.filter((r) => r.state === "approved")) {
    const days = leaveDays(req, s).filter((d) => weekDays.includes(d.day));
    days.forEach((d) => {
      const paidKind = PAID_KINDS.includes(req.kind);
      const covered = paidKind ? (ledger ? Number(ledger[`${req.id}:${d.day}`] ?? d.hours) : d.hours) : 0;
      const short = paidKind ? round2(d.hours - covered) : 0;
      const sick = ["sick", "carers"].includes(req.kind);
      if (sick && !certs.includes(d.day)) certMissing.push({ day: d.day, requestId: req.id });
      if (covered > 0) {
        const line = { kind: "leave", leaveKind: req.kind, day: d.day, hours: round2(covered), amount: round2(covered * rate), requestId: req.id, label: `${labelOf(req.kind)}${req.shutdown ? " (shutdown)" : ""} · ${round2(covered)} h`, ...(req.shutdown ? { shutdown: true } : {}) };
        if (sick && s.holdSickWithoutCertificate && !certs.includes(d.day)) { held.push({ ...line, reason: "Held — sick certificate needed" }); return; }
        lines.push(line); countByDay[d.day] = round2((countByDay[d.day] || 0) + covered);
        if (req.kind === "annual") lines.push({ kind: "leave-loading", day: d.day, hours: 0, amount: round2(covered * rate * s.annualLeaveLoadingPct / 100), requestId: req.id, label: `Leave loading ${s.annualLeaveLoadingPct}%` });
      }
      if (short > 0) lines.push({ kind: "leave", leaveKind: sick ? "unpaid-sick" : "unpaid", day: d.day, hours: short, amount: 0, requestId: req.id, label: `${sick ? "Unpaid sick leave" : "Unpaid leave"}${req.shutdown ? " (shutdown)" : ""} · ${short} h`, note: "No leave balance left", ...(req.shutdown ? { shutdown: true } : {}) });
      if (!paidKind) lines.push({ kind: "leave", leaveKind: req.kind, day: d.day, hours: d.hours, amount: 0, requestId: req.id, label: `${labelOf(req.kind)} · ${d.hours} h` });
    });
  }
  return { lines, held, certMissing, countByDay, total: round2(lines.reduce((a, l) => a + l.amount, 0)) };
}
const labelOf = (k) => ({ annual: "Annual leave", sick: "Sick leave", carers: "Carer's leave", unpaid: "Unpaid leave", other: "Other leave" })[k] ?? "Leave";

/**
 * Walk every approved paid-leave day from the opening balance, building up leave week by week, and say how many hours of
 * each day the balance covers. → { paid: { "<requestId>:<day>": hours }, balance: { annual, sick } }
 * No opening balance on the person → null (every day is paid, nothing to check against).
 */
export function leaveLedger({ person, requests, settings: s }) {
  if (!getsLeave(person) || !person.leaveOpening) return null;
  const open = person.leaveOpening, perYear = { annual: s.annualLeaveHoursPerYear, sick: s.sickLeaveHoursPerYear };
  const days = [];
  for (const r of requests.filter((x) => x.personId === person.id && x.state === "approved" && bucketOf(x.kind))) for (const d of leaveDays(r, s)) if (d.day >= open.asAt) days.push({ ...d, req: r });
  days.sort((a, b) => a.day.localeCompare(b.day));
  const taken = { annual: 0, sick: 0 }, paid = {};
  for (const d of days) {
    const bucket = bucketOf(d.req.kind), weeks = Math.floor((at(d.day) - at(open.asAt)) / (7 * 86400000));
    const available = round2(open[bucket] + (weeks * perYear[bucket]) / 52 - taken[bucket]);
    let hours = d.hours;
    if (!d.req.payAnyway && s.noBalance === "unpaid") hours = available >= d.hours ? d.hours : s.partBalance === "split" ? Math.max(0, available) : 0;
    paid[`${d.req.id}:${d.day}`] = round2(hours); taken[bucket] = round2(taken[bucket] + hours);
  }
  return { paid, taken };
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
 * Kat #4: Christmas shutdown days are annual leave, not public holidays. One approved annual-leave request per shutdown
 * weekday the person didn't work and has no other approved leave on, so the days come off the balance like any leave.
 * workedDays / takenDays = days with hours / with approved leave.
 */
export function shutdownRequests({ person, workedDays = [], takenDays = [], settings: s }) {
  if (s.christmasDaysPay !== "annual-leave" || !getsLeave(person)) return [];
  return (s.shutdownDays || [])
    .filter((d) => !isWeekend(d) && !s.publicHolidays.includes(d) && !workedDays.includes(d) && !takenDays.includes(d) && (!person.leftOn || d < person.leftOn) && (!person.startedOn || d >= person.startedOn))
    .map((d) => ({ id: `shutdown:${person.id}:${d}`, personId: person.id, kind: "annual", state: "approved", from: d, to: d, shutdown: true, reason: "Christmas shutdown" }));
}

/**
 * Weekday public holidays in the week that the person did NOT work → paid as an ordinary day (7.6 h at their rate), and
 * counted toward the 38. A holiday they worked is paid at the public holiday rate in hours.js instead. Christmas shutdown
 * days (settings.shutdownDays) pay here only when christmasDaysPay is "public-holiday"; as "annual-leave" (Kat #4) they
 * are leave requests (shutdownRequests) and come off the balance.
 */
export function publicHolidayLines({ person, weekDays, workedByDay, rate, settings: s }) {
  if (!getsLeave(person)) return [];
  const out = [];
  for (const d of weekDays) {
    if (isWeekend(d) || workedByDay[d] > 0) continue;
    const shutdown = (s.shutdownDays || []).includes(d) && !s.publicHolidays.includes(d) && s.christmasDaysPay !== "annual-leave";
    if (!s.publicHolidays.includes(d) && !shutdown) continue;
    const h = s.leaveHoursPerDay, amount = round2(h * rate);
    out.push({ kind: "public-holiday", day: d, hours: h, amount, label: `${shutdown ? "Shutdown day (public holiday)" : "Public holiday"} · ${h} h` });
  }
  return out;
}

/**
 * Leave balance on a day: the opening balance (as at a date) + what has built up since (full-time: 152 h annual and 76 h
 * sick a year, built up week by week) − the approved leave paid since (unpaid days never take the balance below 0).
 * → { annual, sick, asAt } in hours, or null (no leave).
 */
export function leaveBalance({ person, requests, today, settings: s }) {
  if (!getsLeave(person)) return null;
  const open = person.leaveOpening ?? { asAt: today, annual: 0, sick: 0 };
  const weeks = Math.max(0, Math.floor((at(today) - at(open.asAt)) / (7 * 86400000)));
  const ledger = leaveLedger({ person: { ...person, leaveOpening: open }, requests, settings: s });
  const taken = { annual: 0, sick: 0 };
  for (const [key, hours] of Object.entries(ledger?.paid ?? {})) {
    const [reqId, day] = [key.slice(0, key.lastIndexOf(":")), key.slice(key.lastIndexOf(":") + 1)];
    const r = requests.find((x) => String(x.id) === reqId); const bucket = r && bucketOf(r.kind);
    if (bucket && day <= today) taken[bucket] += hours;
  }
  return {
    asAt: today,
    annual: round2(open.annual + (weeks * s.annualLeaveHoursPerYear) / 52 - taken.annual),
    sick: round2(open.sick + (weeks * s.sickLeaveHoursPerYear) / 52 - taken.sick),
    takenSinceOpening: { annual: round2(taken.annual), sick: round2(taken.sick) },
  };
}

/** Is this leave request given with enough notice? Sick and carer's leave never need notice; otherwise 2 weeks, or a reason. */
export function noticeOk(req, today, s) {
  if (["sick", "carers"].includes(req.kind)) return { ok: true };
  if (req.from >= addDays(today, s.leaveNoticeDays)) return { ok: true };
  return String(req.reason || "").trim().length >= 3 ? { ok: true, short: true } : { ok: false, reason: `Less than ${s.leaveNoticeDays / 7} weeks' notice — say why` };
}

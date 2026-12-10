// Leave → pay lines. Pure. Follows the Ampy Payroll Manual (Leave):
//   · approved leave only; 7.6 h a full day at the rate (weekends and public holidays 0); annual leave adds a 17.5% loading
//     line; sick and carer's leave no loading; unpaid leave $0; leave counts toward the 38 (hours.js)
//   · every sick day needs a certificate or statutory declaration: a missing one blocks that week's Sign button (Cody to
//     decide, #21), but sick pay is still paid on time — unless the setting "Hold sick days without a certificate" is on
//   · no leave balance left → the day becomes unpaid leave / unpaid sick leave; part of a day left → that part is paid and
//     the rest unpaid (Kat #10). Sick or carer's leave that runs out comes from annual leave first, then unpaid (Cody #21 —
//     the person must agree, so it's flagged for Kat). No negative balances unless the owner approves it with a written
//     reason ("pay anyway", Kat #10, Cody #21). Xero's balance is the real one: the app starts from it (person.leaveOpening).
//   · leaving (Cody #7): the final pay pays out the unused annual leave, with loading (leavePayout)
//   · Christmas shutdown days (Kat #4) are annual leave with loading, taken off the balance; not enough balance → the
//     rest is unpaid for now and flagged for Kat. Real public holidays are never taken off the balance.
import { addDays, at, isWeekend, payWeekOf, round2 } from "./dates.js";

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
 * ledger = leaveLedger(...).paid (hours of each day the balance covers); no ledger → every day is paid. fromAnnual =
 * leaveLedger(...).fromAnnual (hours of a sick day paid from annual leave, Cody #21).
 * → { lines, held, certMissing, countByDay, total }
 */
export function leaveLines({ requests, weekDays, rate, certs = [], ledger = null, fromAnnual = {}, noConsent = {}, settings: s }) {
  const lines = [], held = [], certMissing = [], countByDay = {};
  for (const req of requests.filter((r) => r.state === "approved")) {
    const days = leaveDays(req, s).filter((d) => weekDays.includes(d.day));
    days.forEach((d) => {
      const paidKind = PAID_KINDS.includes(req.kind);
      const covered = paidKind ? (ledger ? Number(ledger[`${req.id}:${d.day}`] ?? d.hours) : d.hours) : 0;
      const sick = ["sick", "carers"].includes(req.kind);
      const annualForSick = sick ? Number(fromAnnual[`${req.id}:${d.day}`] || 0) : 0;
      const short = paidKind ? round2(d.hours - covered - annualForSick) : 0;
      if (sick && !certs.includes(d.day)) certMissing.push({ day: d.day, requestId: req.id });
      if (covered > 0) {
        const line = { kind: "leave", leaveKind: req.kind, day: d.day, hours: round2(covered), amount: round2(covered * rate), requestId: req.id, label: `${labelOf(req.kind)}${req.shutdown ? " (shutdown)" : ""} · ${round2(covered)} h`, ...(req.shutdown ? { shutdown: true } : {}) };
        if (sick && s.holdSickWithoutCertificate && !certs.includes(d.day)) { held.push({ ...line, reason: "Held — sick certificate needed" }); return; }
        lines.push(line); countByDay[d.day] = round2((countByDay[d.day] || 0) + covered);
        if (req.kind === "annual") lines.push({ kind: "leave-loading", day: d.day, hours: 0, amount: round2(covered * rate * s.annualLeaveLoadingPct / 100), requestId: req.id, label: `Leave loading ${s.annualLeaveLoadingPct}%` });
      }
      if (annualForSick > 0) { // Cody #21: no sick leave left → paid from annual leave (with its loading)
        const h = round2(annualForSick), line = { kind: "leave", leaveKind: "annual", fromSick: true, day: d.day, hours: h, amount: round2(h * rate), requestId: req.id, consent: req.annualConsent ?? null, label: `Annual leave (${labelOf(req.kind).toLowerCase()}, none left) · ${h} h` };
        const loading = { kind: "leave-loading", day: d.day, hours: 0, amount: round2(h * rate * s.annualLeaveLoadingPct / 100), requestId: req.id, fromSick: true, label: `Leave loading ${s.annualLeaveLoadingPct}%` };
        if (s.holdSickWithoutCertificate && !certs.includes(d.day)) held.push({ ...line, reason: "Held — sick certificate needed" }, { ...loading, reason: "Held — sick certificate needed" });
        else { lines.push(line, loading); countByDay[d.day] = round2((countByDay[d.day] || 0) + h); }
      }
      const nc = sick ? Number(noConsent[`${req.id}:${d.day}`] || 0) : 0; // Kat (10 Dec): annual leave could have covered this, but no consent was ticked
      if (short > 0) lines.push({ kind: "leave", leaveKind: sick ? "unpaid-sick" : "unpaid", day: d.day, hours: short, amount: 0, requestId: req.id, label: `${sick ? "Unpaid sick leave" : "Unpaid leave"}${req.shutdown ? " (shutdown)" : ""} · ${short} h`, note: "No leave balance left", ...(nc > 0 ? { noConsent: nc } : {}), ...(req.shutdown ? { shutdown: true } : {}) });
      if (!paidKind) lines.push({ kind: "leave", leaveKind: req.kind, day: d.day, hours: d.hours, amount: 0, requestId: req.id, label: `${labelOf(req.kind)} · ${d.hours} h` });
    });
  }
  return { lines, held, certMissing, countByDay, total: round2(lines.reduce((a, l) => a + l.amount, 0)) };
}
const labelOf = (k) => ({ annual: "Annual leave", sick: "Sick leave", carers: "Carer's leave", unpaid: "Unpaid leave", other: "Other leave" })[k] ?? "Leave";

/**
 * Walk every approved paid-leave day from the opening balance, building up leave week by week, and say how many hours of
 * each day the balance covers. Sick or carer's hours the sick balance can't cover come from annual leave when sickRunsOut is
 * "annual-then-unpaid" (Cody #21). → { paid: { "<requestId>:<day>": hours }, fromAnnual: { "<requestId>:<day>": hours }, taken }
 * No opening balance on the person → null (every day is paid, nothing to check against).
 */
export function leaveLedger({ person, requests, settings: s }) {
  if (!getsLeave(person) || !person.leaveOpening) return null;
  const open = person.leaveOpening, perYear = { annual: s.annualLeaveHoursPerYear, sick: s.sickLeaveHoursPerYear };
  const days = [];
  for (const r of requests.filter((x) => x.personId === person.id && x.state === "approved" && bucketOf(x.kind))) for (const d of leaveDays(r, s)) if (d.day >= open.asAt) days.push({ ...d, req: r });
  days.sort((a, b) => a.day.localeCompare(b.day));
  const taken = { annual: 0, sick: 0 }, paid = {}, fromAnnual = {}, noConsent = {};
  const cover = (want, available) => (available >= want ? want : s.partBalance === "split" ? Math.max(0, available) : 0);
  for (const d of days) {
    const bucket = bucketOf(d.req.kind), weeks = Math.floor((at(d.day) - at(open.asAt)) / (7 * 86400000)), key = `${d.req.id}:${d.day}`;
    const available = (b) => round2(open[b] + (weeks * perYear[b]) / 52 - taken[b]);
    let hours = d.hours;
    if (!d.req.payAnyway && s.noBalance === "unpaid") hours = cover(d.hours, available(bucket));
    paid[key] = round2(hours); taken[bucket] = round2(taken[bucket] + hours);
    const short = round2(d.hours - hours);
    if (short > 0 && bucket === "sick" && s.sickRunsOut === "annual-then-unpaid") {
      const fa = round2(cover(short, available("annual")));
      // Kat (10 Dec): only with the person's consent, ticked on that request; without it the rest is unpaid
      if (fa > 0 && s.sickAnnualNeedsConsent && !d.req.annualConsent?.given) noConsent[key] = fa;
      else if (fa > 0) { fromAnnual[key] = fa; taken.annual = round2(taken.annual + fa); }
    }
  }
  return { paid, fromAnnual, noConsent, taken };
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
  for (const [key, hours] of Object.entries(ledger?.fromAnnual ?? {})) if (key.slice(key.lastIndexOf(":") + 1) <= today) taken.annual += hours; // sick days paid from annual leave (Cody #21)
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

/**
 * Cody #7: a leaver's final pay (the pay week they leave in) pays out every unused hour of annual leave (the NES), with the
 * 17.5% loading (Electrical 21.4(c), Clerks 32.3(b)) — no loading under the Electrical Award when dismissed for misconduct
 * (person.leftFor "misconduct"). Sick leave is never paid out. Xero's balance is the real one, so it's flagged to check.
 * → null (not their final pay) | { lines, hours, amount, negative, noOpening }
 */
export function leavePayout({ person, week, requests, rate, award = "electrical", settings: s }) {
  if (!person?.leftOn || !s.leaverPaysOutAnnualLeave || !getsLeave(person) || payWeekOf(person.leftOn).payDay !== week.payDay) return null;
  if (!person.leaveOpening) return { lines: [], hours: null, amount: 0, noOpening: true };
  const hours = leaveBalance({ person, requests, today: person.leftOn, settings: s }).annual;
  if (hours <= 0) return { lines: [], hours, amount: 0, negative: hours < 0 };
  const loading = !(person.leftFor === "misconduct" && award === "electrical");
  const lines = [{ kind: "leave-payout", day: person.leftOn, hours, amount: round2(hours * rate), label: `Annual leave paid out (leaving) · ${hours} h` }];
  if (loading) lines.push({ kind: "leave-payout-loading", day: person.leftOn, hours: 0, amount: round2(hours * rate * s.annualLeaveLoadingPct / 100), label: `Leave loading on the payout ${s.annualLeaveLoadingPct}%` });
  return { lines, hours, amount: round2(lines.reduce((a, l) => a + l.amount, 0)) };
}

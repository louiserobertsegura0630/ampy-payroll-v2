// The weekly pay run. Pure (takes the data it needs; the service in server/service.js reads it from the store).
// Ampy Payroll Manual (Sign-off and Pay Run):
//   · a Thu → Wed week, paid the Thursday after; the draft is built from hours (+ allowances and overtime meals) + leave +
//     public holidays + bonuses due that Thursday + reviews + memberships + bookings + Extra Pay + approved money back
//   · each person's sign-off decides what pays: challenged lines held, not answered = bonuses roll a week
//   · a bonus already paid (its sourceRef on an approved run) is never paid twice; a rolled or held bonus comes back next week
//   · approve needs everyone signed, or a written reason; approving LOCKS every line (a snapshot that never changes)
//   · changed after payment: a locked line whose would-be amount now differs by more than $1 is listed, never silently changed
//   · super: 12% on top of wages, allowances and leave; bonuses and Extra Pay already include theirs; money back never
import { round2, dayOf } from "./dates.js";
import { weekHours, payRate, allowanceLines, mealLines } from "./hours.js";
import { leaveLines, leaveLedger, publicHolidayLines, leaveDays } from "./leave.js";
import { jobBonus, reviewLines, reviewPayDay, reviewMissed, membershipLine, bookingLines, withSuper, weightOf } from "./bonus.js";
import { applySignOff } from "./signoff.js";
import { taxEstimate } from "./tax.js";

import { weekDaysOf } from "./weekdays.js";
import { withLabour } from "./labour.js";
export { weekDaysOf };

export const BONUS_KINDS = ["sales", "install", "review", "membership", "booking"];

/** Receipts claimed on a job go on that job's cost (ex GST — the GST is claimed back): { "#4102": 78.55 }. */
export function receiptCostByJob(receipts = []) {
  const out = {};
  for (const r of receipts) {
    if (!r.jobNumber || !((r.paidWith === "reimburse" && ["approved", "paid"].includes(r.state)) || (r.paidWith === "card" && r.state === "filed"))) continue;
    out[r.jobNumber] = round2((out[r.jobNumber] || 0) + Number(r.total || 0) - Number(r.gst || 0));
  }
  return out;
}

/** Every bonus line in the company with the pay day it is due, keyed by sourceRef "<jobId>:<personId>:<kind>". */
export function bonusBook({ jobs, people, reviews, memberships, bookings, receipts = [], timesheets = [], settings: s }) {
  const peopleById = Object.fromEntries(people.map((p) => [p.id, p]));
  const extra = receiptCostByJob(receipts);
  const due = [], held = [], missed = [], results = {};
  for (const job0 of jobs) {
    const { job, labour } = withLabour(job0, timesheets, peopleById, s); // a job with `materials` gets its true cost (labour at burden, with overtime) worked out
    const r = jobBonus(job, peopleById, s, extra[job.number] || 0);
    if (labour?.noBurdenRate.length) r.flags.push({ kind: "no-burden-rate", text: `No burden rate yet for ${labour.noBurdenRate.map((id) => peopleById[id]?.name ?? id).join(", ")} — pay rate used` });
    results[job.id] = { ...r, receiptCost: extra[job.number] || 0, labour };
    const catchUp = Boolean(s.firstPayDay && r.payDay && r.payDay < s.firstPayDay);
    for (const l of r.lines) due.push({ ...l, ref: `${job.id}:${l.personId}:${l.kind}`, jobId: job.id, jobNumber: job.number, payDay: r.payDay, status: r.status, ...(catchUp ? { catchUp: true, note: `Catch-up — was due ${r.payDay} (before the first pay day ${s.firstPayDay}) · ${l.note}` } : {}) });
    for (const m of r.missed) missed.push({ ...m, jobId: job.id, jobNumber: job.number });
    if (r.status === "held") for (const id of r.earners) held.push({ personId: id, jobId: job.id, jobNumber: job.number, reason: r.reason, payDay: r.payDay ?? null });
  }
  for (const rv of reviews) {
    for (const l of reviewLines(rv, s, peopleById)) due.push({ ...l, ref: `review:${rv.id}:${l.personId}`, payDay: reviewPayDay(rv), status: "paid" });
    const m = reviewMissed(rv, s); if (m) missed.push({ ...m, reviewId: rv.id });
  }
  for (const m of memberships) { const l = membershipLine(m, s, peopleById); if (l) due.push({ ...l, ref: `membership:${m.id}`, payDay: m.payDay, status: "paid" }); }
  for (const l of bookingLines(bookings, s, peopleById)) { const b = bookings.find((x) => x.id === l.bookingId); due.push({ ...l, ref: `booking:${b.id}`, payDay: b.payDay, status: "paid" }); }
  return { due, held, missed, results };
}

/** Office or technicians (the Pay Run filter). */
export const groupOf = (p) => (p.isOffice ? "office" : "tech");

/**
 * Build one person's week. paidRefs = refs already paid on an approved run. leave = ALL of the person's leave requests
 * (the balance is walked from the opening balance). certs = sick days with a certificate (or accepted without one).
 * extras = Extra Pay rows. waivedMeals = days an admin ticked "told the day before".
 * → { personId, wages, allowances, meals, leave, lines, total, superTotal, tax, net, problems, certMissing, … }
 */
export function personWeek({ person: person0, week, timesheets, fixes, leave, certs, book, receipts, adjustments = [], extras = [], waivedMeals = [], signOff, signState, paidRefs, settings: s }) {
  const person = person0.employmentType === "contractor" ? { ...person0, offPayroll: true } : person0; // contractors: no wages, leave or wage super here
  const days = weekDaysOf(week), pr = payRate(person, s), rate = pr.rate;
  // a full day of approved annual leave ignores a stray clock-in (no extra pay, no clock-out check)
  const fullLeaveDays = new Set(leave.filter((r) => r.state === "approved" && r.kind === "annual" && !r.partDay).flatMap((r) => leaveDays(r, s).map((d) => d.day)));
  const rows = timesheets.filter((t) => !fullLeaveDays.has(dayOf(t.from)));
  const ledger = leaveLedger({ person, requests: leave, settings: s });
  const lv0 = leaveLines({ requests: leave, weekDays: days, rate, certs, ledger: ledger?.paid ?? null, settings: s });
  const first = weekHours({ rows, fixes, days, rate, settings: s, person });
  const workedByDay = Object.fromEntries(first.days.map((d) => [d.day, d.paid]));
  const ph = publicHolidayLines({ person, weekDays: days, workedByDay, rate, settings: s });
  const leaveByDay = { ...lv0.countByDay };
  for (const l of ph.filter((x) => x.hours > 0)) leaveByDay[l.day] = round2((leaveByDay[l.day] || 0) + l.hours);
  const wages = weekHours({ rows, fixes, days, rate, settings: s, person, leaveByDay });
  const lv = { ...lv0, lines: [...lv0.lines, ...ph], total: round2(lv0.total + ph.reduce((a, l) => a + l.amount, 0)) };
  const allowances = person.offPayroll ? [] : allowanceLines({ person, wages, settings: s });
  const meals = person.offPayroll ? [] : mealLines({ person, wages, waived: waivedMeals, settings: s });
  const allowanceTotal = round2(allowances.reduce((a, l) => a + l.amount, 0)), mealTotal = round2(meals.reduce((a, l) => a + l.amount, 0));

  const bonusLines = book.due.filter((l) => l.personId === person.id && !paidRefs.has(l.ref) && l.payDay && l.payDay <= week.payDay); // due this Thursday, or earlier and still unpaid (rolled / held before)
  const moneyBack = receipts.filter((r) => r.personId === person.id && r.paidWith === "reimburse" && r.state === "approved" && r.decidedOn && r.decidedOn < week.payDay && !paidRefs.has(`receipt:${r.id}`)).map((r) => ({ ref: `receipt:${r.id}`, kind: "reimbursement", personId: person.id, pay: r.total, pot: r.total, superAmount: 0, receiptId: r.id, note: r.shop }));
  const adjust = adjustments.filter((a) => a.personId === person.id && a.payDay === week.payDay).map((a) => ({ ref: `adjust:${a.id}`, kind: "adjustment", personId: person.id, pay: a.amount, pot: a.amount, superAmount: 0, note: a.reason }));
  const extra = extras.filter((x) => x.personId === person.id && x.payDay === week.payDay && !paidRefs.has(`extra:${x.id}`)).map((x) => ({ ref: `extra:${x.id}`, kind: "extra-pay", personId: person.id, ...withSuper(x.amount, s, person), note: x.reason }));
  const all = [...bonusLines, ...moneyBack, ...adjust, ...extra];
  const { paid, held, rolled } = applySignOff(all, signState, signOff?.challengedRefs ?? []);
  const sum = (kinds) => round2(paid.filter((l) => kinds.includes(l.kind)).reduce((a, l) => a + l.pay, 0));
  const bonuses = sum(BONUS_KINDS), reimb = sum(["reimbursement"]), adj = sum(["adjustment"]), extraPay = sum(["extra-pay"]);
  const earned = person.offPayroll ? 0 : round2(wages.total + allowanceTotal + mealTotal + lv.total);
  const total = round2(earned + bonuses + adj + extraPay); // money back is on top, never in the pay total
  const superWage = person.offPayroll ? 0 : round2((wages.total + allowanceTotal + lv.total) * s.superRatePct / 100);
  const superBonus = round2(paid.reduce((a, l) => a + (l.superAmount || 0), 0));
  const tax = taxEstimate(total, s);
  const problems = [
    ...(pr.note ? [{ kind: pr.below ? "apprentice-below-minimum" : "apprentice-rate", text: pr.note }] : []),
    ...(wages.noRate && !person.offPayroll ? [{ kind: "no pay rate", text: "No pay rate in Xero" }] : []),
    ...lv0.certMissing.map((c) => ({ kind: "certificate-missing", day: c.day, text: `Sick day ${c.day} — no certificate yet (Sign is blocked)` })),
    ...lv0.lines.filter((l) => l.note === "No leave balance left").map((l) => ({ kind: "leave-unpaid", day: l.day, text: `${l.label} — no balance left` })),
    ...(!weightOf(person, s).noLevel || person.isOffice || person.offPayroll ? [] : [{ kind: "no-level", text: "No level set — counted as 100" }]),
  ];
  return { personId: person.id, name: person.name, group: groupOf(person), week, payRate: pr,
    wages: person.offPayroll ? { ...wages, total: 0, offPayroll: true } : wages, allowances, allowanceTotal, meals, mealTotal, leave: lv,
    lines: paid, heldLines: held, rolledLines: rolled, bonuses, moneyBack: reimb, adjustments: adj, extraPay, total, superWage, superBonus,
    superTotal: round2(superWage + superBonus), tax, net: round2(total - tax), signState, certMissing: lv0.certMissing, problems };
}

/** Approve → the run's lines become locked snapshots; nothing about them can change afterwards. */
export function lockLines(run, weeks) {
  const lines = [];
  for (const w of weeks) {
    lines.push({ ref: `wages:${w.personId}:${run.payDay}`, personId: w.personId, kind: "wages", pay: w.wages.total, superAmount: w.superWage, snapshot: { buckets: w.wages.buckets, pay: w.wages.pay, rate: w.wages.rate, hours: w.wages.hours, method: w.wages.method } });
    for (const l of w.allowances || []) lines.push({ ref: `allowance:${w.personId}:${run.payDay}:${l.name}`, personId: w.personId, kind: "allowance", pay: l.amount, superAmount: 0, snapshot: l });
    for (const l of w.meals || []) lines.push({ ref: `meal:${w.personId}:${l.day}${l.second ? ":2" : ""}`, personId: w.personId, kind: "meal", pay: l.amount, superAmount: 0, snapshot: l });
    for (const l of w.leave.lines) lines.push({ ref: `leave:${w.personId}:${l.day}:${l.kind}:${l.leaveKind ?? ""}`, personId: w.personId, kind: l.kind, pay: l.amount, superAmount: 0, snapshot: l });
    for (const l of w.lines) lines.push({ ref: l.ref, personId: l.personId, kind: l.kind, pay: l.pay, superAmount: l.superAmount || 0, snapshot: { pot: l.pot, note: l.note ?? null, jobNumber: l.jobNumber ?? null } });
  }
  return lines.map((l) => ({ ...l, runId: run.id, payDay: run.payDay, lockedAt: new Date().toISOString() }));
}

/** Locked bonus lines vs what they would be now → the list for Changed After Payment (never an automatic clawback). */
export function changedAfterPayment(lockedLines, book) {
  const out = [];
  for (const l of lockedLines.filter((x) => ["sales", "install"].includes(x.kind))) {
    const now = book.due.find((d) => d.ref === l.ref);
    const wouldBe = now ? now.pay : 0;
    if (Math.abs(wouldBe - l.pay) > 1) out.push({ ref: l.ref, personId: l.personId, kind: l.kind, paid: l.pay, wouldBe, diff: round2(wouldBe - l.pay), runId: l.runId });
  }
  return out;
}

/** The Xero sheet: one row per person (payroll part; money back goes to Xero as a separate bill). */
export function xeroRows(weeks) {
  return weeks.map((w) => {
    const b = w.wages.buckets, leaveH = (kind) => round2(w.leave.lines.filter((l) => (kind === "public-holiday" ? l.kind === "public-holiday" : l.kind === "leave" && l.leaveKind === kind)).reduce((a, l) => a + l.hours, 0));
    return { name: w.name, group: w.group, ordinary: b.ordinary, ot1: b.ot1, ot2: b.ot2, saturday: round2(b.saturday1 + b.saturday2), sunday: b.sunday, holiday: b.holiday, officeSaturday: b.officeSaturday,
      wages: w.wages.total, allowances: w.allowanceTotal ?? 0, meals: w.mealTotal ?? 0, annualH: leaveH("annual"), sickH: round2(leaveH("sick") + leaveH("carers")), publicHolidayH: leaveH("public-holiday"),
      leave: w.leave.total, bonuses: w.bonuses, extraPay: w.extraPay ?? 0, superInBonuses: w.superBonus, moneyBack: w.moneyBack, adjustments: w.adjustments, total: w.total,
      needsInfo: (w.problems || []).filter((p) => ["no pay rate", "apprentice-rate"].includes(p.kind)).map((p) => p.text) };
  });
}
export const xeroCsv = (rows) => ["Name,Ordinary h,OT 1.5x h,OT 2x h,Saturday h,Sunday h,Public holiday worked h,Office Sat 1.25x h,Wages,Allowances,Overtime meals,Annual leave h,Sick/carer's h,Public holiday h,Leave $,Bonuses (super inside),Extra Pay (super inside),Super in bonuses,Money back (Xero bill),Adjustments,Total before tax,Needs info",
  ...rows.map((r) => [JSON.stringify(r.name), r.ordinary, r.ot1, r.ot2, r.saturday, r.sunday, r.holiday, r.officeSaturday, r.wages, r.allowances, r.meals, r.annualH, r.sickH, r.publicHolidayH, r.leave, r.bonuses, r.extraPay, r.superInBonuses, r.moneyBack, r.adjustments, r.total, JSON.stringify(r.needsInfo.join("; "))].join(","))].join("\n");

// The weekly pay run. Pure (takes the data it needs; the service in server/service.js reads it from the store).
// Mirrors Finance's processes:
//   · a Thu → Wed week, paid the Thursday after; the draft is built from hours + leave + bonuses due that Thursday +
//     reviews + memberships + bookings + approved money back + adjustments
//   · each person's sign-off decides what pays: challenged lines held, not answered = bonuses roll a week
//   · a bonus already paid (its sourceRef on an approved run) is never paid twice; a rolled or held bonus comes back next week
//   · approve needs everyone signed, or a written reason; approving LOCKS every line (a snapshot that never changes)
//   · changed after payment: a locked line whose would-be amount now differs by more than $1 is listed, never silently changed
import { round2 } from "./dates.js";
import { weekHours } from "./hours.js";
import { leaveLines, publicHolidayLines } from "./leave.js";
import { jobBonus, reviewLines, membershipLine, bookingLines } from "./bonus.js";
import { applySignOff } from "./signoff.js";
import { taxEstimate } from "./tax.js";

import { weekDaysOf } from "./weekdays.js";
import { withLabour } from "./labour.js";
export { weekDaysOf };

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
    const { job, labour } = withLabour(job0, timesheets, peopleById, s); // a job with `materials` gets its labour (with overtime) worked out
    const r = jobBonus(job, peopleById, s, extra[job.number] || 0);
    results[job.id] = { ...r, receiptCost: extra[job.number] || 0, labour };
    const catchUp = Boolean(s.firstPayDay && r.payDay && r.payDay < s.firstPayDay);
    for (const l of r.lines) due.push({ ...l, ref: `${job.id}:${l.personId}:${l.kind}`, jobId: job.id, jobNumber: job.number, payDay: r.payDay, status: r.status, ...(catchUp ? { catchUp: true, note: `Catch-up — was due ${r.payDay} (before the first pay day ${s.firstPayDay}) · ${l.note}` } : {}) });
    for (const m of r.missed) missed.push({ ...m, jobId: job.id, jobNumber: job.number });
    if (r.status === "held") for (const id of r.earners) held.push({ personId: id, jobId: job.id, jobNumber: job.number, reason: r.reason, payDay: r.payDay ?? null });
  }
  for (const rv of reviews) for (const l of reviewLines(rv, s, peopleById)) due.push({ ...l, ref: `review:${rv.id}:${l.personId}`, payDay: rv.payDay, status: "paid" });
  for (const m of memberships) { const l = membershipLine(m, s, peopleById); if (l) due.push({ ...l, ref: `membership:${m.id}`, payDay: m.payDay, status: "paid" }); }
  for (const l of bookingLines(bookings, s, peopleById)) { const b = bookings.find((x) => x.id === l.bookingId); due.push({ ...l, ref: `booking:${b.id}`, payDay: b.payDay, status: "paid" }); }
  return { due, held, missed, results };
}

/**
 * Build one person's week. paidRefs = refs already paid on an approved run; rolledRefs = bonus refs rolled into this week.
 * → { personId, wages, leave, lines, total, superTotal, tax, net, signOff }
 */
export function personWeek({ person: person0, week, timesheets, fixes, leave, certs, book, receipts, adjustments = [], signOff, signState, paidRefs, settings: s }) {
  const person = person0.employmentType === "contractor" ? { ...person0, offPayroll: true } : person0; // contractors: no wages, leave or wage super here — bonuses only
  const days = weekDaysOf(week);
  const wages = weekHours({ rows: timesheets, fixes, days, rate: person.rate, settings: s });
  const lv0 = leaveLines({ requests: leave, weekDays: days, rate: person.rate, certs, settings: s });
  const workedByDay = Object.fromEntries(wages.days.map((d) => [d.day, d.paid]));
  const ph = publicHolidayLines({ person, weekDays: days, workedByDay, rate: person.rate, settings: s });
  const lv = { ...lv0, lines: [...lv0.lines, ...ph], total: round2(lv0.total + ph.reduce((a, l) => a + l.amount, 0)) };
  const bonusLines = book.due.filter((l) => l.personId === person.id && !paidRefs.has(l.ref) && (l.payDay === week.payDay || (l.payDay < week.payDay))); // due this Thursday, or earlier and still unpaid (rolled / held before)
  const moneyBack = receipts.filter((r) => r.personId === person.id && r.paidWith === "reimburse" && r.state === "approved" && r.decidedOn && r.decidedOn < week.payDay && !paidRefs.has(`receipt:${r.id}`)).map((r) => ({ ref: `receipt:${r.id}`, kind: "reimbursement", personId: person.id, pay: r.total, pot: r.total, superAmount: 0, receiptId: r.id, note: r.shop }));
  const extra = adjustments.filter((a) => a.personId === person.id && a.payDay === week.payDay).map((a) => ({ ref: `adjust:${a.id}`, kind: "adjustment", personId: person.id, pay: a.amount, pot: a.amount, superAmount: 0, note: a.reason }));
  const all = [...bonusLines, ...moneyBack, ...extra];
  const { paid, held, rolled } = applySignOff(all, signState, signOff?.challengedRefs ?? []);
  const bonuses = round2(paid.filter((l) => ["sales", "install", "review", "membership", "booking"].includes(l.kind)).reduce((a, l) => a + l.pay, 0));
  const reimb = round2(paid.filter((l) => l.kind === "reimbursement").reduce((a, l) => a + l.pay, 0));
  const adj = round2(paid.filter((l) => l.kind === "adjustment").reduce((a, l) => a + l.pay, 0));
  const total = round2(person.offPayroll ? bonuses + adj : wages.total + lv.total + bonuses + adj); // money back is on top, never in the pay total
  const superWage = person.offPayroll ? 0 : round2((wages.total + lv.total) * s.superRatePct / 100);
  const superBonus = round2(paid.reduce((a, l) => a + (l.superAmount || 0), 0));
  const tax = taxEstimate(total, s);
  return { personId: person.id, name: person.name, week, wages: person.offPayroll ? { ...wages, total: 0, offPayroll: true } : wages, leave: lv, lines: paid, heldLines: held, rolledLines: rolled, bonuses, moneyBack: reimb, adjustments: adj, total, superWage, superBonus, superTotal: round2(superWage + superBonus), tax, net: round2(total - tax), signState };
}

/** Approve → the run's lines become locked snapshots; nothing about them can change afterwards. */
export function lockLines(run, weeks) {
  const lines = [];
  for (const w of weeks) {
    lines.push({ ref: `wages:${w.personId}:${run.payDay}`, personId: w.personId, kind: "wages", pay: w.wages.total, superAmount: w.superWage, snapshot: { buckets: w.wages.buckets, pay: w.wages.pay, rate: w.wages.rate } });
    for (const l of w.leave.lines) lines.push({ ref: `leave:${w.personId}:${l.day}:${l.kind}`, personId: w.personId, kind: l.kind, pay: l.amount, superAmount: 0, snapshot: l });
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

/** The Xero sheet: one row per person. */
export function xeroRows(weeks) {
  return weeks.map((w) => ({ name: w.name, ordinary: w.wages.buckets.ordinary, ot1: w.wages.buckets.ot1, ot2: w.wages.buckets.ot2, weekend: w.wages.buckets.weekend, holiday: w.wages.buckets.holiday, wages: w.wages.total, leave: w.leave.total, bonuses: w.bonuses, superInBonuses: w.superBonus, moneyBack: w.moneyBack, adjustments: w.adjustments, total: w.total }));
}
export const xeroCsv = (rows) => ["Name,Ordinary h,OT 1.5x h,OT 2x h,Weekend h,Public holiday h,Wages,Leave,Bonuses (super inside),Super in bonuses,Money back,Adjustments,Total before tax", ...rows.map((r) => [JSON.stringify(r.name), r.ordinary, r.ot1, r.ot2, r.weekend, r.holiday, r.wages, r.leave, r.bonuses, r.superInBonuses, r.moneyBack, r.adjustments, r.total].join(","))].join("\n");

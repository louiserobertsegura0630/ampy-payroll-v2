// The weekly pay run. Pure (takes the data it needs; the service in server/service.js reads it from the store).
// Ampy Payroll Manual (Sign-off and Pay Run):
//   · a Thu → Wed week, paid the Thursday after; the draft is built from hours (+ allowances and overtime meals) + leave +
//     public holidays + bonuses due that Thursday + reviews + memberships + bookings + Extra Pay + approved money back
//   · each person's sign-off decides what pays: challenged lines held, not answered = bonuses roll a week
//   · a bonus already paid (its sourceRef on an approved run) is never paid twice; a rolled or held bonus comes back next week
//   · approve needs everyone signed, or a written reason; approving LOCKS every line (a snapshot that never changes)
//   · changed after payment: a locked line whose would-be amount now differs by more than $1 is listed, never silently changed
//   · super (Kat #11): 12% on top of ordinary time earnings only — ordinary hours, paid leave, public holidays and the
//     allowances ticked in settings.superOn. Never on overtime, the all-purpose top-up on overtime hours, or overtime
//     meals. Bonuses and Extra Pay already include theirs; money back never. Contractors: only when "super applies".
//   · Awards (Kat #26): a person on an Award the app doesn't pay yet (Plumbing) has their wages, leave and allowances done by
//     hand by Kat — flagged, never guessed. Bonuses still pay. A trade in settings.awardToConfirm (HVAC) with no Award set
//     is flagged for Cody to confirm.
import { round2, dayOf, payWeekOf, addDays } from "./dates.js";
import { weekHours, payRate, allowanceLines, mealLines, awardOf } from "./hours.js";
import { leaveLines, leaveLedger, publicHolidayLines, leaveDays, leavePayout } from "./leave.js";
import { jobBonus, reviewLines, reviewPayDay, reviewMissed, membershipLine, bookingLines, withSuper, weightOf, leaverHeld, lastLeaverPayDay, finalPayDay, nextBusinessDay } from "./bonus.js";
import { applySignOff } from "./signoff.js";
import { taxEstimate } from "./tax.js";

import { weekDaysOf } from "./weekdays.js";
import { withLabour } from "./labour.js";
import { saleLinkOf } from "./salelink.js";
import { isRecallJob, recallsOn } from "./recalls.js";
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
export function bonusBook({ jobs, people, reviews, memberships, bookings, receipts = [], timesheets = [], estimates = [], settings: s }) {
  const peopleById = Object.fromEntries(people.map((p) => [p.id, p]));
  const extra = receiptCostByJob(receipts);
  const due = [], held = [], missed = [], results = {};
  for (const jobIn of jobs) {
    if (isRecallJob(jobIn)) continue; // Cody (14 Dec): a recall or warranty job never earns a bonus of its own — its cost goes on the original job
    // Cody #20: an install made from a sold estimate on a sale job takes its seller from that estimate when it has none of its own
    const link = saleLinkOf(jobIn, { estimates, jobs });
    const job0 = link ? { ...jobIn, soldById: jobIn.soldById ?? link.soldById ?? null, saleJobNumber: link.saleJobNumber } : jobIn;
    const { job: job1, labour } = withLabour(job0, timesheets, peopleById, s); // a job with `materials` gets its true cost (labour at burden, with overtime) worked out
    // Cody (14 Dec): recalls ServiceTitan linked to this job (recallForId). Recall fee charged → nothing comes off; not charged → the recall's
    // labour at burden (overtime after hours) goes on this job; one still open (or not invoiced yet) freezes the bonus
    const rc = recallsOn(job1, { jobs, timesheets, people: peopleById, settings: s });
    const job = rc ? { ...job1, recallOpen: Boolean(job1.recallOpen || rc.open), recallCost: round2(Number(job1.recallCost || 0) + rc.cost), recallReleasedOn: [job1.recallReleasedOn, rc.fixedOn].filter(Boolean).sort().at(-1) ?? null } : job1;
    const r = jobBonus(job, peopleById, s, extra[job.number] || 0);
    if (rc?.open && !job1.recallOpen && r.status === "held") r.reason = rc.reason;
    if (labour?.noBurdenRate.length) r.flags.push({ kind: "no-burden-rate", text: `No burden rate yet for ${labour.noBurdenRate.map((id) => peopleById[id]?.name ?? id).join(", ")} — pay rate used` });
    for (const x of rc?.recalls ?? []) {
      if (x.noBurdenRate?.length) r.flags.push({ kind: "no-burden-rate", text: `Recall ${x.number}: no burden rate yet for ${x.noBurdenRate.map((id) => peopleById[id]?.name ?? id).join(", ")} — pay rate used` });
      if (x.charged === false && !(x.hours > 0)) r.flags.push({ kind: "recall-no-time", text: x.note });
    }
    results[job.id] = { ...r, receiptCost: extra[job.number] || 0, labour, saleLink: link, recallOpen: Boolean(job.recallOpen), recalls: rc?.recalls ?? [] };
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
  // leavers. "final-pay" (Kat, 10 Dec: final pay within 7 days of leaving): a bonus due after the final pay is brought forward onto it
  // when its job was finished and paid in full by the end of the final pay week; anything else is held for review — not paid, not
  // dropped. "review" (Kat #7): every bonus from the leaving date held. "4-weeks" (Cody #7): those due after the 4th weekly pay held.
  const jobById = Object.fromEntries(jobs.map((j) => [j.id, j]));
  for (let i = due.length - 1; i >= 0; i--) {
    const l = due[i], p = peopleById[l.personId];
    if (s.leaversEarn === "as-due") {
      // Kat (14 Dec): nothing is brought forward or cut off. Due by the final pay → in it; due later → the normal weekly pay run.
      if (p?.leftOn && l.payDay && l.payDay > finalPayDay(p)) due[i] = { ...l, afterLeaving: true, note: `${s.formerBonusesSeparate ? "Paid after leaving: listed separately, approved by the owner and paid through Xero on its own" : "Paid after leaving, in the normal weekly pay run"} (Kat, 14 Dec)${l.note ? ` · ${l.note}` : ""}` };
      continue;
    }
    if (s.leaversEarn === "final-pay") {
      if (!p?.leftOn || !l.payDay) continue;
      const fp = finalPayDay(p), weekEnd = payWeekOf(p.leftOn).end;
      if (l.payDay <= fp) continue; // due on or before the final pay: paid as normal
      const j = l.jobId ? jobById[l.jobId] : null, earnedOn = j?.finishedOn && j?.paidOn ? (j.finishedOn > j.paidOn ? j.finishedOn : j.paidOn) : null;
      if (earnedOn && earnedOn <= weekEnd) { due[i] = { ...l, payDay: fp, broughtForward: l.payDay, note: `Brought forward to the final pay (was due ${l.payDay}): the final pay goes out within 7 days of leaving (Kat, 10 Dec)${l.note ? ` · ${l.note}` : ""}` }; continue; }
      held.push({ personId: l.personId, ref: l.ref, kind: l.kind, pay: l.pay, superAmount: l.superAmount, jobId: l.jobId ?? null, jobNumber: l.jobNumber ?? null, payDay: l.payDay, leaver: true, reason: `Left on ${p.leftOn} — not earned by the final pay (${j ? `job finished and paid in full after ${weekEnd}` : `due ${l.payDay}`}): held for review` });
      due.splice(i, 1); continue;
    }
    if (!leaverHeld(p, l.payDay, s)) continue;
    held.push({ personId: l.personId, ref: l.ref, kind: l.kind, pay: l.pay, superAmount: l.superAmount, jobId: l.jobId ?? null, jobNumber: l.jobNumber ?? null, payDay: l.payDay, leaver: true, reason: s.leaversEarn === "review" ? `Left on ${p.leftOn} — held until Cody confirms what leavers get (Kat #7)` : `Left on ${p.leftOn} — due after ${lastLeaverPayDay(p, s)}, the last pay leavers' bonuses go on (Cody #7): held for review` });
    due.splice(i, 1);
  }
  // "final-pay": a leaver's share of a job that isn't finished or paid in full yet (or has a recall open) is held for review too
  // "as-due": a leaver's bonus still waiting (job not finished, not paid in full, recall open) stays open — never cancelled (Kat, 14 Dec)
  if (s.leaversEarn === "as-due") for (const h of held) { const p = peopleById[h.personId]; if (p?.leftOn && !h.leaver) Object.assign(h, { leaver: true, staysOpen: true, reason: `${h.reason} — left on ${p.leftOn}: stays open, ${s.formerBonusesSeparate ? "kept on the former employees' list until it is paid" : "paid in the normal weekly pay run once it clears"} (Kat, 14 Dec)` }); }
  if (s.leaversEarn === "final-pay") for (const h of held) { const p = peopleById[h.personId]; if (p?.leftOn && !h.leaver) Object.assign(h, { leaver: true, reason: `${h.reason} — left on ${p.leftOn}: held for review` }); }
  return { due, held, missed, results };
}

/**
 * When a leaver's final pay must go out (Kat, 14 Dec; Louise, 14 Dec: a separate final pay run when Thursday is too late).
 * Electrical Award 17.6: wages by the end of the next business day after leaving; other Award / NES amounts (annual leave paid
 * out) within 7 days. Clerks Award 17.5: everything within 7 days, which the Thursday after the pay week always meets.
 * → { payDay (the normal Thursday), wagesBy, otherBy, ownRun: true when Thursday is too late for the wages }
 */
export function finalPayPlan(person, s) {
  if (!person?.leftOn) return null;
  const payDay = finalPayDay(person), otherBy = addDays(person.leftOn, 7);
  const wagesBy = awardOf(person) === "electrical" ? nextBusinessDay(person.leftOn, s) : otherBy;
  return { payDay, wagesBy, otherBy, ownRun: wagesBy < payDay };
}

/**
 * A former employee on a pay day (Kat, 14 Dec, second email): they left and their final pay day has passed, so they are not in the
 * Thursday run. Their bonuses are listed separately, the owner approves them and Kat pays them through Xero on their own.
 */
export const isFormer = (person, payDay, s) => Boolean(person?.leftOn) && s?.leaversEarn === "as-due" && Boolean(s?.formerBonusesSeparate) && payDay > finalPayDay(person);

/** The bonus part of a leaver's final-pay note, and the Award deadline (Kat, 14 Dec). */
function asDueNote(person, bonusLines, book, award, week, s) {
  const fp = finalPayDay(person);
  const inPay = bonusLines.length;
  const waiting = book.due.filter((l) => l.personId === person.id && l.payDay && l.payDay > fp).length + book.held.filter((h) => h.leaver && h.personId === person.id).length;
  const plan = finalPayPlan(person, s);
  const deadline = award === "electrical"
    ? `. Electrical Award clause 17.6: wages owed by the end of ${plan.wagesBy}, other amounts within 7 days${plan.ownRun ? `, so pay the final pay in its own final pay run by ${plan.wagesBy}, not on Thursday ${week.payDay}` : ""}`
    : `. Pay the final pay within 7 days of leaving (by ${plan.otherBy})`;
  return `. Bonuses: ${inPay ? `${inPay} finalised and due, in this pay` : "none finalised and due"}${waiting ? `; ${waiting} still waiting stay open and ${s.formerBonusesSeparate ? "are listed separately for the owner to approve, then paid through Xero on their own once they clear" : "are paid in the normal weekly pay run once they clear"}` : ""}. Never cancelled; paid without waiting for sign-off (Kat, 14 Dec)${deadline}`;
}

/** The bonus part of a leaver's final-pay note (Kat, 10 Dec). */
function finalPayNote(person, bonusLines, book) {
  const fwd = bonusLines.filter((l) => l.broughtForward).length, held = book.held.filter((h) => h.leaver && h.personId === person.id).length;
  return `. Bonuses: ${fwd ? `${fwd} brought forward into this pay` : "none brought forward"}${held ? `, ${held} held for review (not earned yet)` : ""}; paid without waiting for sign-off, as the final pay goes out within 7 days of leaving (Kat, 10 Dec)`;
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
  const award = awardOf(person0), awardInfo = s.awards?.[award] ?? { name: award };
  const byHand = person0.employmentType !== "contractor" && awardInfo.built === false; // Kat #26: an Award the app doesn't pay yet
  const person = person0.employmentType === "contractor" || byHand ? { ...person0, offPayroll: true, byHand } : person0; // contractors (and by-hand Awards): no wages, leave or wage super here
  const days = weekDaysOf(week), pr = payRate(person, s, week.start), rate = pr.rate;
  // a full day of approved annual leave ignores a stray clock-in (no extra pay, no clock-out check)
  const fullLeaveDays = new Set(leave.filter((r) => r.state === "approved" && r.kind === "annual" && !r.partDay).flatMap((r) => leaveDays(r, s).map((d) => d.day)));
  const rows = timesheets.filter((t) => !fullLeaveDays.has(dayOf(t.from)));
  const ledger = leaveLedger({ person, requests: leave, settings: s });
  const lv0 = leaveLines({ requests: leave, weekDays: days, rate, certs, ledger: ledger?.paid ?? null, fromAnnual: ledger?.fromAnnual ?? {}, noConsent: ledger?.noConsent ?? {}, settings: s });
  const first = weekHours({ rows, fixes, days, rate, settings: s, person });
  const workedByDay = Object.fromEntries(first.days.map((d) => [d.day, d.paid]));
  const ph = publicHolidayLines({ person, weekDays: days, workedByDay, rate, settings: s });
  const leaveByDay = { ...lv0.countByDay };
  for (const l of ph.filter((x) => x.hours > 0)) leaveByDay[l.day] = round2((leaveByDay[l.day] || 0) + l.hours);
  const wages = weekHours({ rows, fixes, days, rate, settings: s, person, leaveByDay });
  const payout = person.offPayroll ? null : leavePayout({ person, week, requests: leave, rate, award, settings: s }); // Cody #7: leaving → annual leave paid out
  const lv = { ...lv0, lines: [...lv0.lines, ...ph, ...(payout?.lines ?? [])], total: round2(lv0.total + ph.reduce((a, l) => a + l.amount, 0) + (payout?.amount ?? 0)) };
  const paidLeaveHours = round2(lv.lines.filter((l) => ["leave", "public-holiday"].includes(l.kind) && l.amount > 0).reduce((a, l) => a + l.hours, 0));
  const allowances = person.offPayroll ? [] : allowanceLines({ person, wages, settings: s, weekStart: week.start, paidLeaveHours });
  const meals = person.offPayroll ? [] : mealLines({ person, wages, waived: waivedMeals, settings: s });
  const allowanceTotal = round2(allowances.reduce((a, l) => a + l.amount, 0)), mealTotal = round2(meals.reduce((a, l) => a + l.amount, 0));

  const bonusLines = book.due.filter((l) => l.personId === person.id && !paidRefs.has(l.ref) && l.payDay && l.payDay <= week.payDay); // due this Thursday, or earlier and still unpaid (rolled / held before)
  const moneyBack = receipts.filter((r) => r.personId === person.id && r.paidWith === "reimburse" && r.state === "approved" && r.decidedOn && r.decidedOn < week.payDay && !paidRefs.has(`receipt:${r.id}`)).map((r) => ({ ref: `receipt:${r.id}`, kind: "reimbursement", personId: person.id, pay: r.total, pot: r.total, superAmount: 0, receiptId: r.id, note: r.shop }));
  const adjust = adjustments.filter((a) => a.personId === person.id && a.payDay === week.payDay).map((a) => ({ ref: `adjust:${a.id}`, kind: "adjustment", personId: person.id, pay: a.amount, pot: a.amount, superAmount: 0, note: a.reason }));
  const extra = extras.filter((x) => x.personId === person.id && x.payDay === week.payDay && !paidRefs.has(`extra:${x.id}`)).map((x) => ({ ref: `extra:${x.id}`, kind: "extra-pay", personId: person.id, ...withSuper(x.amount, s, person), note: x.reason }));
  const all = [...bonusLines, ...moneyBack, ...adjust, ...extra];
  // Kat (10 Dec): the final pay goes out within 7 days of leaving, so its bonuses never roll for a missing sign-off
  const finalWeek = Boolean(person.leftOn) && ["final-pay", "as-due"].includes(s.leaversEarn) && finalPayDay(person) === week.payDay;
  const { paid, held, rolled } = applySignOff(all, finalWeek && signState === "not-answered" ? "final-pay" : signState, signOff?.challengedRefs ?? []);
  const sum = (kinds) => round2(paid.filter((l) => kinds.includes(l.kind)).reduce((a, l) => a + l.pay, 0));
  const bonuses = sum(BONUS_KINDS), reimb = sum(["reimbursement"]), adj = sum(["adjustment"]), extraPay = sum(["extra-pay"]);
  const earned = person.offPayroll ? 0 : round2(wages.total + allowanceTotal + mealTotal + lv.total);
  const total = round2(earned + bonuses + adj + extraPay); // money back is on top, never in the pay total
  const so = s.superOn || {};
  const superBase = person.offPayroll ? 0 : round2(
    Object.entries(wages.pay).reduce((a, [k, v]) => a + (so[k] ? v : 0), 0) // ordinary hours only — overtime is not OTE
    + allowances.reduce((a, l) => a + (l.superable ?? l.amount), 0)
    + lv.lines.reduce((a, l) => a + ((l.kind === "leave" && so.leave) || (l.kind === "leave-loading" && so.leaveLoading) || (l.kind === "public-holiday" && so.publicHoliday) || (l.kind.startsWith("leave-payout") && so.leavePayout) ? l.amount : 0), 0)
    + (so.meals ? mealTotal : 0));
  const superWage = round2(superBase * s.superRatePct / 100);
  const superBonus = round2(paid.reduce((a, l) => a + (l.superAmount || 0), 0));
  const tax = taxEstimate(total, s);
  const problems = [
    ...(pr.note ? [{ kind: pr.below ? "apprentice-below-minimum" : "apprentice-rate", text: pr.note }] : []),
    ...(wages.noRate && !person.offPayroll ? [{ kind: "no pay rate", text: "No pay rate in Xero" }] : []),
    ...lv0.certMissing.map((c) => ({ kind: "certificate-missing", day: c.day, text: `Sick day ${c.day} — no certificate yet${s.sickCertBlockRollsBonuses ? " (Sign is blocked)" : ""}` })),
    ...lv0.lines.filter((l) => l.note === "No leave balance left").map((l) => (l.shutdown
      ? { kind: "shutdown-short", day: l.day, text: `Shutdown ${l.day} — not enough annual leave (${l.hours} h unpaid). Kat to sort out under the Award (Kat #4)` }
      : l.noConsent ? { kind: "sick-no-consent", day: l.day, text: `${l.day}: no sick leave left and the box to use annual leave wasn't ticked — ${l.hours} h unpaid (Kat, 10 Dec). They can still tick it on that request before this pay is approved` }
      : { kind: "leave-unpaid", day: l.day, text: `${l.label} — no balance left` })),
    ...lv0.lines.filter((l) => l.fromSick && l.kind === "leave").map((l) => ({ kind: "sick-from-annual", day: l.day, consent: l.consent, text: l.consent?.given
      ? `${l.day}: no sick leave left — ${l.hours} h paid from annual leave with loading (Cody #21). ${person.name ?? "They"} ticked the consent on ${l.consent.at.slice(0, 10)} at ${l.consent.at.slice(11, 16)} (leave request ${l.requestId}) (Kat, 10 Dec)`
      : `${l.day}: no sick leave left — ${l.hours} h paid from annual leave (Cody #21). No consent on the request: Kat to check` })),
    ...(payout ? [{ kind: "leaver-final-pay", text: `Leaving ${person.leftOn}: final pay = this week's hours${payout.hours > 0 ? ` + ${payout.hours} h annual leave paid out ($${payout.amount.toFixed(2)} with loading)` : ""}. Check the annual leave balance against Xero's${s.leaversEarn === "as-due" ? asDueNote(person, bonusLines, book, award, week, s) : s.leaversEarn === "final-pay" ? finalPayNote(person, bonusLines, book) : s.leaversEarn === "4-weeks" ? `. Bonuses are paid as they come due until ${lastLeaverPayDay(person, s)} (Cody #7)${s.leaverRuleCheckedByKat ? "" : " — Kat to check with an adviser or Fair Work that earned bonuses can wait"}` : ""}` }] : []),
    ...(finalWeek && finalPayPlan(person, s)?.ownRun ? [{ kind: "final-pay-own-run", payBy: finalPayPlan(person, s).wagesBy, text: `Final pay must go out by the end of ${finalPayPlan(person, s).wagesBy} (Electrical Award 17.6) — approve it as its own final pay run, before Thursday ${week.payDay}` }] : []),
    ...(payout?.noOpening ? [{ kind: "leaver-payout-unknown", text: "No opening leave balance in the app — enter the annual leave payout from Xero's balance by hand" }] : []),
    ...(payout?.negative ? [{ kind: "leaver-negative-leave", text: `Leaving with ${payout.hours} h of annual leave (negative balance) — Kat to sort out; a deduction needs the person's written agreement` }] : []),
    ...fixes.filter((f) => f.workedThroughLunch && days.includes(f.day)).map((f) => ({ kind: "worked-through-lunch", day: f.day, text: `Worked through lunch on ${f.day} — no lunch taken off. The Award meal-break penalty (${award === "clerks" ? "Clerks 200%" : "Electrical 150%"} until a break) isn't worked out by the app yet: Kat to add it` })),
    ...(person0.employmentType === "contractor" && person0.superApplies == null ? [{ kind: "contractor-super", text: "Super not set for this contractor — Kat to tick whether super applies (Kat #3)" }] : []),
    ...book.held.filter((h) => h.leaver && h.personId === person.id && (finalWeek || (h.payDay && h.payDay <= week.payDay))).map((h) => ({ kind: "leaver-bonus-held", text: `${h.kind} bonus $${Number(h.pay || 0).toFixed(2)}${h.jobNumber ? ` (job ${h.jobNumber})` : ""} held — ${h.reason}` })),
    ...(byHand ? [{ kind: "award-by-hand", text: `${awardInfo.name}: the app doesn't pay this Award yet — Kat works out this week's wages, leave and allowances by hand (${wages.hours} h worked). Bonuses are paid as normal (Kat #26)` }] : []),
    ...(!person0.award && !person.offPayroll && (s.awardToConfirm || []).includes(person0.trade) ? [{ kind: "award-to-confirm", text: `${person0.trade} tech paid under the ${awardInfo.name} until Cody confirms their Award (Kat #26)` }] : []),
    ...(!weightOf(person, s).noLevel || person.isOffice || person.offPayroll ? [] : [{ kind: "no-level", text: "No level set — counted as 100" }]),
  ];
  return { personId: person.id, name: person.name, group: groupOf(person), week, payRate: pr, award: { key: award, code: awardInfo.code ?? null, name: awardInfo.name, byHand },
    wages: person.offPayroll ? { ...wages, total: 0, offPayroll: true, byHand } : wages, allowances, allowanceTotal, meals, mealTotal, leave: lv,
    lines: paid, heldLines: held, rolledLines: rolled, bonuses, moneyBack: reimb, adjustments: adj, extraPay, total, superBase, superWage, superBonus,
    superNote: person0.employmentType === "contractor" && person0.superApplies ? "Super applies — pay 12% on the labour part of their invoices in Xero (the app doesn't see invoices)" : null,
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
      wages: w.wages.total, allowances: w.allowanceTotal ?? 0, meals: w.mealTotal ?? 0, annualH: leaveH("annual"), annualPaidOutH: round2(w.leave.lines.filter((l) => l.kind === "leave-payout").reduce((a, l) => a + l.hours, 0)), sickH: round2(leaveH("sick") + leaveH("carers")), publicHolidayH: leaveH("public-holiday"),
      leave: w.leave.total, bonuses: w.bonuses, extraPay: w.extraPay ?? 0, superInBonuses: w.superBonus, moneyBack: w.moneyBack, adjustments: w.adjustments, total: w.total,
      needsInfo: (w.problems || []).filter((p) => ["no pay rate", "apprentice-rate"].includes(p.kind)).map((p) => p.text) };
  });
}
export const xeroCsv = (rows) => ["Name,Ordinary h,OT 1.5x h,OT 2x h,Saturday h,Sunday h,Public holiday worked h,Office Sat 1.25x h,Wages,Allowances,Overtime meals,Annual leave h,Annual leave paid out h,Sick/carer's h,Public holiday h,Leave $,Bonuses (super inside),Extra Pay (super inside),Super in bonuses,Money back (Xero bill),Adjustments,Total before tax,Needs info",
  ...rows.map((r) => [JSON.stringify(r.name), r.ordinary, r.ot1, r.ot2, r.saturday, r.sunday, r.holiday, r.officeSaturday, r.wages, r.allowances, r.meals, r.annualH, r.annualPaidOutH, r.sickH, r.publicHolidayH, r.leave, r.bonuses, r.extraPay, r.superInBonuses, r.moneyBack, r.adjustments, r.total, JSON.stringify(r.needsInfo.join("; "))].join(","))].join("\n");

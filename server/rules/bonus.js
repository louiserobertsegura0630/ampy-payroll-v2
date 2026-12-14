// Job bonuses. Pure. Follows the Ampy Payroll Manual (Job Bonuses; Other Bonuses):
//   · two jars per job: sale (salesPct × price ex GST → the seller) and install (installPct × price, shared by everyone
//     with hours on site by COUNTED hours = hours × level weight). Both need the job to be at least $1,000 ex GST.
//   · margin before bonus = (price − true cost) ÷ price. Targets by trade; floor = target − 10. A membership sold on the job
//     lowers the target 2.5 points; Customer Finance lowers it by half the plan's merchant fee. They stack.
//   · sliding scale: full jars if the margin is still at or above target after the full bonus; nothing (and the job is
//     flagged) if the margin before bonus is at or under the floor; in between, share = (margin before − floor) ÷
//     (10 + bonus % of the price). Sale and install jars are cut the same. `margin` = the margin after the bonus paid.
//   · a bonus INCLUDES super (pay = jar ÷ 1.12)
//   · never earns: the owner and contractors. Someone who left (Cody #7) keeps their bonuses: leaversEarn "as-due" (Kat, 14 Dec) =
//     never cancelled; finalised ones in the final pay, the rest paid in the normal weekly pay run once they clear (see bonusBook);
//     "final-pay" (Kat, 10 Dec:
//     final pay within 7 days of leaving) = earned ones go in the final pay, the rest held for review (see bonusBook);
//     "4-weeks" = paid as they come due up to the 4th weekly pay after their final pay; any due later held for review. "review" = every bonus from the leaving date held (Kat #7); false = nothing from the leaving date
//     (their share goes to the others); true = they earn as normal
//   · old jobs (number below 2000, or on the extra list) never earn
//   · payable on the first Thursday on or after (later of finished, paid in full) + 30 days; not finished / not paid → held
//   · a recall freezes the bonus while it is open; its cost goes on the job; when it is done the 30-day wait starts again
//     (recallRestartsWait, open for Cody: false = no restart, it pays on the later of its first due day and the fix). Recalls
//     ServiceTitan links to the job come from recalls.js (Cody, 14 Dec): recall fee charged → nothing comes off; not charged →
//     the recall's labour at burden rate (overtime after hours) is the recall cost
import { addDays, isWeekend, payWeekOf, round2, thursdayFrom } from "./dates.js";

const round4 = (n) => Math.round(Number((n * 10000).toFixed(6))) / 10000;

/** Split a jar into pay + super. Contractors: no super unless Kat ticked "super applies" on them (Kat #3). */
export const withSuper = (pot, s, person = null) => {
  if (person?.employmentType === "contractor" && !person.superApplies) return { pot: round2(pot), pay: round2(pot), superAmount: 0 };
  const pay = round2(pot / (1 + s.superRatePct / 100)); return { pot: round2(pot), pay, superAmount: round2(pot - pay) };
};
export const isOwner = (p) => Boolean(p?.isOwner);
export const isContractor = (p) => p?.employmentType === "contractor";
/** Has this person left by that day (and leavers don't earn)? */
export const leftBy = (p, day, s) => Boolean(p?.leftOn) && !s?.leaversEarn && (!day || p.leftOn <= day);
/** A leaver's final pay day (the Thursday after the pay week they left in) and the last pay day their bonuses are paid on (Cody #7). */
export const finalPayDay = (p) => payWeekOf(p.leftOn).payDay;
/** Electrical Award clause 17.6 (Kat, 14 Dec): wages owed are due by the end of the next business day after leaving. */
export const nextBusinessDay = (day, s) => { let d = addDays(day, 1); while (isWeekend(d) || (s?.publicHolidays || []).includes(d)) d = addDays(d, 1); return d; };
export const lastLeaverPayDay = (p, s) => addDays(finalPayDay(p), 7 * (s?.leaverBonusWeeks ?? 4));
/** Is a leaver's bonus due on that day held for review? "review" (Kat #7): every one from the leaving date; "4-weeks" (Cody #7): those
 * due after the last pay day leavers get. */
export const leaverHeld = (p, day, s) => {
  if (!p?.leftOn || (day && p.leftOn > day)) return false;
  if (s?.leaversEarn === "review") return true;
  return s?.leaversEarn === "4-weeks" && Boolean(day) && day > lastLeaverPayDay(p, s);
};
/** Can this person earn a bonus at all (on that day)? Never the owner, a contractor, a no-commission person, or a leaver. */
export const canEarn = (p, s = null, day = null) => Boolean(p) && !isOwner(p) && !p.noCommission && !isContractor(p) && !leftBy(p, day, s);
/** Why someone can't earn, for the Missed folder. */
export const whyNot = (p, s, day) => (isOwner(p) ? "The owner never earns a bonus" : isContractor(p) ? "Contractors don't earn bonuses" : leftBy(p, day, s) ? `Left on ${p.leftOn} — nothing from the leaving date` : p?.noCommission ? "No commission" : "Can't earn");

/** A person's level weight: their Rank's weight, or 100 (and a flag) when no level is set. */
export function weightOf(p, s) {
  const w = s.rankWeights[p?.rank];
  return w == null ? { weight: s.noLevelWeight ?? 100, noLevel: true } : { weight: w, noLevel: false };
}

/** Counted-hours shares of the install jar: { personId: share } (shares add to 1). eligible(id) decides who can earn. */
export function installShares(hoursByPerson, people, s, eligible = (id) => canEarn(people[id])) {
  const counted = {};
  for (const [id, h] of Object.entries(hoursByPerson)) { const p = people[id]; if (!eligible(id) || !(h > 0)) continue; counted[id] = h * weightOf(p, s).weight / 100; }
  const sum = Object.values(counted).reduce((a, b) => a + b, 0);
  if (!sum) return {};
  return Object.fromEntries(Object.entries(counted).map(([id, c]) => [id, c / sum]));
}

/** Split cents so the parts add to the whole (largest remainder). shares = { id: 0..1 }. */
export function splitCents(total, shares) {
  const cents = Math.round(total * 100); const ids = Object.keys(shares);
  const raw = ids.map((id) => cents * shares[id]); const floors = raw.map(Math.floor);
  let left = cents - floors.reduce((a, b) => a + b, 0);
  const order = ids.map((id, i) => [i, raw[i] - floors[i]]).sort((a, b) => b[1] - a[1]);
  for (const [i] of order) { if (left <= 0) break; floors[i]++; left--; }
  return Object.fromEntries(ids.map((id, i) => [id, floors[i] / 100]));
}

/** Old system job? Number below legacyBelowJob, or on the extra list. */
export function isLegacyJob(number, s) {
  const n = Number(String(number ?? "").replace(/[^0-9]/g, ""));
  return (Number.isFinite(n) && n > 0 && n < s.legacyBelowJob) || (s.legacyJobNumbers || []).map(String).includes(String(n));
}

/**
 * The trade's target and floor for this job. Drops stack: a membership sold on the job (−2.5) and Customer Finance (half
 * the plan's merchant fee: 12-month no-interest 7% → −3.5, 6-month hybrid 1.75% → −0.875). The job carries its plan
 * (financePlan, from settings.financePlans) or its fee (financeFeePct). → { target, floor, base, drops: [{ label, points }] }
 */
export function targetFor(job, s) {
  const base = s.profitTargets[job.trade] ?? s.profitTargets.Default, drops = [];
  if (job.membershipSold && (!s.membershipDropNeeds2AWeek || job.sellerSells2AWeek)) drops.push({ label: "Membership sold on the job", points: s.membershipTargetDrop });
  const plan = job.financePlan ? (s.financePlans || []).find((x) => x.key === job.financePlan) : null;
  const fee = plan ? Number(plan.feePct) : Number(job.financeFeePct);
  if (fee > 0) drops.push({ label: `Customer Finance (${plan ? `${plan.name}, ${fee}%` : `${fee}% plan`})`, points: s.financeTargetDrop === "flat" ? s.financeFlatDrop : round4(fee / 2) });
  const target = round4(base - drops.reduce((a, d) => a + d.points, 0));
  return { target, floor: round4(target - s.bonusFloorPts), base, drops };
}

/** The sliding-scale share of the jars from the margin BEFORE bonus (exact, not rounded). */
export function shareFor(marginBefore, target, floor, bonusPct, s) {
  if (marginBefore - bonusPct >= target - 1e-9) return 1;
  if (marginBefore <= floor + 1e-9) return 0;
  return (marginBefore - floor) / (s.bonusFloorPts + bonusPct);
}

/**
 * Work out one job's bonus. job = { id, number, trade, subtotal, cost, costParts?, soldById, hoursByPerson, finishedOn,
 * paidOn, recallCost, recallOpen, recallReleasedOn, membershipSold, financeFeePct }. extraCost = receipts on the job (ex GST).
 * → { status: "paid" | "part" | "missed" | "held", payDay, holdEnds, marginBefore, margin, target, floor, share, lines,
 *     missed, estimate, flags, working, reason }
 *   Each line carries fullPot (the jar before the profit check) so a card can say "was $500, now $350". A held job that
 *   isn't finished or paid yet carries `estimate` (the lines "if all goes well").
 */
export function jobBonus(job, people, s, extraCost = 0) {
  const sub = Number(job.subtotal || 0), receipts = round2(Number(extraCost || 0)), recall = round2(Number(job.recallCost || 0));
  const cost = round2(Number(job.cost || 0) + recall + receipts);
  const bonusPct = s.salesPct + s.installPct, bigEnough = sub >= s.minJobSubtotal;
  const { target, floor, base: baseTarget, drops } = targetFor(job, s);
  const before = sub ? ((sub - cost) / sub) * 100 : 0;
  const share = bigEnough ? shareFor(before, target, floor, bonusPct, s) : 0;
  const marginBefore = round2(before), margin = round2(before - (bigEnough ? bonusPct * share : 0));

  // when it pays: (later of finished, paid in full) + 30 days → the next Thursday; a finished recall restarts the 30 days
  let holdEnds = null, payDay = null;
  if (job.finishedOn && job.paidOn) {
    const clockStart = job.finishedOn > job.paidOn ? job.finishedOn : job.paidOn;
    const fixed = job.recallReleasedOn && job.recallReleasedOn > clockStart ? job.recallReleasedOn : null, firstEnd = addDays(clockStart, s.holdDays);
    holdEnds = s.recallRestartsWait === false ? (fixed && fixed > firstEnd ? fixed : firstEnd) : addDays(fixed ?? clockStart, s.holdDays);
    payDay = thursdayFrom(holdEnds);
  }
  const seller = people[job.soldById] ?? null, flags = [];
  if (job.financePlan && !(s.financePlans || []).some((x) => x.key === job.financePlan)) flags.push({ kind: "finance-plan-unknown", text: `Customer Finance plan "${job.financePlan}" isn't in Settings — no target drop until it's added` });
  const everyone = [...new Set([job.soldById, ...Object.keys(job.hoursByPerson || {})].filter(Boolean))];
  const earners = everyone.filter((id) => canEarn(people[id], s, payDay));
  const left = everyone.filter((id) => people[id] && !isOwner(people[id]) && !isContractor(people[id]) && leftBy(people[id], payDay, s));
  const contractors = everyone.filter((id) => isContractor(people[id]));
  for (const id of Object.keys(job.hoursByPerson || {})) if (earners.includes(id) && weightOf(people[id], s).noLevel) flags.push({ kind: "no-level", personId: id, text: `${people[id]?.name ?? id} has no level set — counted as 100` });
  const shares = installShares(job.hoursByPerson || {}, people, s, (id) => earners.includes(id));
  const salesFull = bigEnough && earners.includes(job.soldById) ? sub * s.salesPct / 100 : 0;
  const installFull = bigEnough && Object.keys(shares).length ? sub * s.installPct / 100 : 0;
  const fullBonus = sub * bonusPct / 100; // the profit check always counts the FULL bonus, whoever earns it
  if (bigEnough && share === 0) flags.push({ kind: "under-floor", text: `Margin before bonus ${marginBefore}% is at or under the floor ${floor}%` });

  const formula = !bigEnough ? `Job under the $${s.minJobSubtotal} minimum (before GST) → no bonus` : share === 1 ? `${marginBefore}% − ${bonusPct}% bonus = ${round2(before - bonusPct)}% ≥ ${target}% target → full jars`
    : share === 0 ? `${marginBefore}% is at or under the ${floor}% floor → no bonus`
    : `(${marginBefore} − ${floor}) ÷ (${s.bonusFloorPts} + ${bonusPct}) = ${round2(share * 100)}% of each jar`;
  const working = {
    subtotal: sub, costParts: { ...(job.costParts ?? { cost: Number(job.cost || 0) }), ...(receipts ? { receipts } : {}), ...(recall ? { recall } : {}) }, trueCost: cost,
    marginBefore, bonusPct, fullBonus: round2(fullBonus), baseTarget, drops, target, floor, share: round4(share), formula, marginAfter: margin,
    jars: { sale: { full: round2(sub * s.salesPct / 100), now: round2(sub * s.salesPct / 100 * share) }, install: { full: round2(sub * s.installPct / 100), now: round2(sub * s.installPct / 100 * share) } },
  };
  const base = { marginBefore, margin, target, floor, salesPot: round2(salesFull), installPot: round2(installFull), subtotal: sub, cost, earners, flags, working };
  const cantEarn = [...left, ...contractors].map((id) => ({ personId: id, kind: id === job.soldById ? "sales" : "install", wouldBe: 0, reason: whyNot(people[id], s, payDay) }));
  const allMissed = (reason) => ({ ...base, status: "missed", payDay, holdEnds, reason, lines: [], estimate: [], missed: [...earners.map((id) => ({ personId: id, kind: id === job.soldById ? "sales" : "install", wouldBe: 0, reason })), ...cantEarn] });

  // the lines (pay as the job stands now)
  const note = share === 1 ? `${job.trade} · needs ${target}% after bonus · this job ${margin}% ✓` : share > 0 ? `Margin before bonus ${marginBefore}% — ${formula}` : `Margin before bonus ${marginBefore}% — at or under ${floor}%, so no bonus`;
  const lines = [], missed = [...cantEarn];
  if (salesFull) {
    const pot = round2(salesFull * share);
    if (pot > 0) lines.push({ personId: job.soldById, kind: "sales", fullPot: round2(salesFull), ...withSuper(pot, s, seller), note });
    else missed.push({ personId: job.soldById, kind: "sales", wouldBe: withSuper(salesFull, s, seller).pay, reason: note });
  }
  if (installFull) {
    const fullParts = splitCents(installFull, shares), nowParts = splitCents(round2(installFull * share), shares);
    for (const id of Object.keys(shares)) {
      if (nowParts[id] > 0) lines.push({ personId: id, kind: "install", fullPot: fullParts[id], ...withSuper(nowParts[id], s, people[id]), sharePct: round2(shares[id] * 100), note });
      else missed.push({ personId: id, kind: "install", wouldBe: withSuper(fullParts[id], s, people[id]).pay, reason: note });
    }
  }
  const under = `Job under the $${s.minJobSubtotal} minimum (before GST)`;
  if (!bigEnough) for (const id of earners) missed.push({ personId: id, kind: id === job.soldById ? "sales" : "install", wouldBe: 0, reason: under });

  if (isLegacyJob(job.number, s)) return allMissed(`Old system job (before #${s.legacyBelowJob}) — never earns a bonus`);
  if (!job.finishedOn) return { ...base, status: "held", reason: "Not finished yet", lines: [], estimate: lines, missed: cantEarn };
  if (!job.paidOn) return { ...base, status: "held", reason: "Waiting — not paid in full yet (deposits don't count)", lines: [], estimate: lines, missed: cantEarn };
  if (s.rulesFrom && job.paidOn < s.rulesFrom) return allMissed(`Paid before the new rules started (${s.rulesFrom}) — paid the old way`);
  if (job.recallOpen) return { ...base, status: "held", holdEnds, payDay, reason: "Recall open — frozen until an admin releases it", lines: [], estimate: lines, missed: cantEarn };
  const status = !lines.length ? "missed" : share < 1 ? "part" : "paid";
  return { ...base, status, payDay, holdEnds, share: round4(share), lines, estimate: [], missed, reason: bigEnough ? note : under, ...(job.recallReleasedOn ? { recallRestart: s.recallRestartsWait === false ? `Recall done ${job.recallReleasedOn} — held until then; the 30 days didn't start again` : `Recall done ${job.recallReleasedOn} — the 30 days started again` } : {}) };
}

/**
 * Google review bonus: 5 stars only (edited up to 5 counts), never before reviewsFrom. $30 to the lead installer if the
 * job is $500 or more and paid (a tech named in the review gets it even without a matching job). $30 to one office
 * person: the one named, or — office praised but nobody named — whoever booked the job. Never more than $60 a review.
 * Paid in the week the review was left.
 */
export function reviewLines(review, s, people = {}) {
  if (review.stars < 5 || review.state !== "approved") return [];
  if (review.date && s.reviewsFrom && review.date < s.reviewsFrom) return [];
  const out = [], ok = (id) => canEarn(people[id] ?? { id }, s);
  const jobOk = review.jobSubtotal == null || (Number(review.jobSubtotal) >= s.reviewMinJob && review.jobPaid !== false);
  if (review.leadTechId && ok(review.leadTechId) && (jobOk || review.techNamed)) out.push({ personId: review.leadTechId, kind: "review", ...withSuper(s.reviewAmount, s, people[review.leadTechId]), reviewId: review.id });
  const officeId = review.officeId ?? (review.officePraised ? review.bookedById : null);
  if (officeId && ok(officeId)) out.push({ personId: officeId, kind: "review", ...withSuper(s.reviewOfficeAmount, s, people[officeId]), reviewId: review.id, ...(review.officeId ? {} : { note: "Office praised, nobody named — paid to who booked the job" }) });
  return out;
}
/** Why a review pays nothing to the lead tech (for Missed), or null. */
export const reviewMissed = (review, s) => (review.stars >= 5 && review.state === "approved" && review.jobSubtotal != null && Number(review.jobSubtotal) < s.reviewMinJob && !review.techNamed ? { personId: review.leadTechId, kind: "review", wouldBe: 0, reason: `Job under $${s.reviewMinJob} — no review bonus` } : null);
/** The pay day of a review: the Thursday after the week it was left. */
export const reviewPayDay = (review) => review.payDay ?? (review.date ? payWeekOf(review.date).payDay : null);
export const membershipLine = (payment, s, people = {}) => (canEarn(people[payment.soldById] ?? { id: payment.soldById }, s) ? { personId: payment.soldById, kind: "membership", ...withSuper(payment.amount * s.membershipPct / 100, s, people[payment.soldById]), membershipId: payment.id } : null);

/** Does this booking earn the CSR bonus? A new job of any kind — sales, service, maintenance — but never an install or a "(Free)" job type. */
export const isBookableJob = (jobType = "") => !/free/i.test(jobType) && !/install/i.test(jobType);
export const isNewSalesJob = isBookableJob; // older name

/** CSR booking bonuses: $5 for the first booking of each new job, when the tech arrives. Owner never. */
export function bookingLines(bookings, s, people = {}) {
  const seen = new Set(), out = [];
  for (const b of bookings) {
    if (!b.techArrived || !isBookableJob(b.jobType) || seen.has(String(b.jobNumber))) continue;
    if (!canEarn(people[b.bookedById] ?? { id: b.bookedById }, s)) continue;
    seen.add(String(b.jobNumber));
    out.push({ personId: b.bookedById, kind: "booking", ...withSuper(s.bookingAmount, s, people[b.bookedById]), jobNumber: b.jobNumber, bookingId: b.id });
  }
  return out;
}
/** One booking on its own (kept for older callers): null when it earns nothing. */
export const bookingLine = (booking, s, people = {}) => bookingLines([booking], s, people)[0] ?? null;

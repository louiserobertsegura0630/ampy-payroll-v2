// Job bonuses. Pure. Follows the 3 Dec 2026 meeting notes (docs/PROCESSES.md lists each rule):
//   · two jars per job: sale (salesPct × price ex GST → the seller) and install (installPct × price, shared by everyone
//     with hours on site by COUNTED hours = hours × rank weight). Both need the job to be at least $1,000 ex GST.
//   · profit check AFTER the full bonus: profit = (price − cost − recall cost − receipts on the job − full bonus) ÷ price.
//     At or above the target → full jar; each 1 point below → 10% less; at the floor (target − 10) or below → nothing.
//     A membership sold on the job lowers the target (and floor) by 2.5 points.
//   · a bonus INCLUDES super (pay = jar ÷ 1.12) — except contractors, who get the whole jar and no super
//   · the owner never earns a bonus (their jar, or their share of the install, goes to nobody / the rest of the crew)
//   · old jobs (number below 2000, or on the extra list) never earn
//   · payable on the first Thursday on or after (later of finished, paid in full) + 30 days; not finished / not paid → held
//   · a recall freezes the bonus while it is open — even after 30 days — and its cost goes on the job; an admin releases it
import { addDays, round2, thursdayFrom } from "./dates.js";

/** Split a jar into pay + super. Contractors: no super, the whole jar is pay. */
export const withSuper = (pot, s, person = null) => {
  if (person?.employmentType === "contractor") return { pot: round2(pot), pay: round2(pot), superAmount: 0 };
  const pay = round2(pot / (1 + s.superRatePct / 100)); return { pot: round2(pot), pay, superAmount: round2(pot - pay) };
};
export const isOwner = (p) => Boolean(p?.isOwner);
export const canEarn = (p) => Boolean(p) && !isOwner(p) && !p.noCommission;

/** Counted-hours shares of the install jar: { personId: share } (shares add to 1). Owners / no-commission people drop out. */
export function installShares(hoursByPerson, people, s) {
  const counted = {};
  for (const [id, h] of Object.entries(hoursByPerson)) { const p = people[id]; if (!canEarn(p) || !(h > 0)) continue; counted[id] = h * (s.rankWeights[p.rank] ?? 100) / 100; }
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

/** The trade's target and floor for this job (a membership sold on the job lowers both). */
export function targetFor(job, s) {
  const base = s.profitTargets[job.trade] ?? s.profitTargets.Default;
  const target = round2(base - (job.membershipSold ? s.membershipTargetDrop : 0));
  return { target, floor: round2(target - s.bonusFloorPts) };
}

/**
 * Work out one job's bonus. job = { id, number, trade, subtotal, cost, soldById, hoursByPerson, finishedOn, paidOn,
 * recallCost, recallOpen, recallReleasedOn, membershipSold }. extraCost = receipts claimed on the job (ex GST).
 * → { status: "paid" | "part" | "missed" | "held", payDay, holdEnds, margin, target, floor, share, lines, missed, reason }
 *   Each line carries fullPot (the jar before the profit check) so a card can say "was $500, now $350".
 */
export function jobBonus(job, people, s, extraCost = 0) {
  const sub = Number(job.subtotal || 0), cost = round2(Number(job.cost || 0) + Number(job.recallCost || 0) + Number(extraCost || 0));
  const seller = people[job.soldById] ?? null;
  const bigEnough = sub >= s.minJobSubtotal;
  const salesFull = bigEnough && canEarn(seller) ? sub * s.salesPct / 100 : 0;
  const shares = installShares(job.hoursByPerson || {}, people, s);
  const installFull = bigEnough && Object.keys(shares).length ? sub * s.installPct / 100 : 0;
  const fullBonus = sub * (s.salesPct + s.installPct) / 100; // the profit check always counts the FULL bonus, whoever earns it
  const { target, floor } = targetFor(job, s);
  const margin = sub ? round2(((sub - cost - fullBonus) / sub) * 100) : 0;
  const earners = [...new Set([job.soldById, ...Object.keys(job.hoursByPerson || {})].filter((id) => canEarn(people[id])))];
  const base = { margin, target, floor, salesPot: round2(salesFull), installPot: round2(installFull), subtotal: sub, cost, earners };
  const allMissed = (reason) => ({ ...base, status: "missed", reason, lines: [], missed: earners.map((id) => ({ personId: id, kind: id === job.soldById ? "sales" : "install", wouldBe: 0, reason })) });

  if (isLegacyJob(job.number, s)) return allMissed(`Old system job (before #${s.legacyBelowJob}) — never earns a bonus`);
  if (!job.finishedOn) return { ...base, status: "held", reason: "Not finished yet", lines: [], missed: [] };
  if (!job.paidOn) return { ...base, status: "held", reason: "Waiting — not paid in full yet (deposits don't count)", lines: [], missed: [] };
  if (s.rulesFrom && job.paidOn < s.rulesFrom) return allMissed(`Paid before the new rules started (${s.rulesFrom}) — paid the old way`);
  const clockStart = job.finishedOn > job.paidOn ? job.finishedOn : job.paidOn;
  const holdEnds = addDays(clockStart, s.holdDays);
  let payDay = thursdayFrom(holdEnds);
  if (job.recallOpen) return { ...base, status: "held", holdEnds, payDay, reason: "Recall open — frozen until an admin releases it", lines: [], missed: [] };
  if (job.recallReleasedOn && job.recallReleasedOn > payDay) payDay = thursdayFrom(job.recallReleasedOn); // released after the hold → the next Thursday

  const share = margin >= target ? 1 : margin <= floor ? 0 : round2(((margin - floor) / (target - floor)) * 10000) / 10000;
  const note = share === 1 ? `${job.trade} · needs ${target}% after bonus · this job ${margin}% ✓` : share > 0 ? `Profit ${margin}% — ${round2(target - margin)} under ${target}%, so ${Math.round(share * 100)}% of the jar` : `Profit ${margin}% — at or under ${floor}%, so no bonus`;
  const lines = [], missed = [];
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
  if (!bigEnough) for (const id of earners) missed.push({ personId: id, kind: id === job.soldById ? "sales" : "install", wouldBe: 0, reason: `Job under the $${s.minJobSubtotal} minimum (before GST)` });
  const status = !lines.length ? "missed" : share < 1 ? "part" : "paid";
  return { ...base, status, payDay, holdEnds, share, lines, missed, reason: bigEnough ? note : `Job under the $${s.minJobSubtotal} minimum (before GST)` };
}

/** Review bonus: $30 to the lead tech (+ $30 office share when an office person is named), super inside. Owner never. */
export function reviewLines(review, s, people = {}) {
  if (review.stars < 5 || review.state !== "approved") return [];
  const out = [];
  if (canEarn(people[review.leadTechId] ?? { id: review.leadTechId })) out.push({ personId: review.leadTechId, kind: "review", ...withSuper(s.reviewAmount, s, people[review.leadTechId]), reviewId: review.id });
  if (review.officeId && canEarn(people[review.officeId] ?? { id: review.officeId })) out.push({ personId: review.officeId, kind: "review", ...withSuper(s.reviewOfficeAmount, s, people[review.officeId]), reviewId: review.id });
  return out;
}
export const membershipLine = (payment, s, people = {}) => (canEarn(people[payment.soldById] ?? { id: payment.soldById }) ? { personId: payment.soldById, kind: "membership", ...withSuper(payment.amount * s.membershipPct / 100, s, people[payment.soldById]), membershipId: payment.id } : null);

/** Is this booking a NEW SALES job? Installs, service, maintenance and "(Free)" jobs earn nothing. */
export const isNewSalesJob = (jobType = "") => /sales/i.test(jobType) && !/free/i.test(jobType) && !/install|service|maint/i.test(jobType);

/** CSR booking bonuses: $5 per new sales job an office person books, once per job, when the tech arrives. Owner never. */
export function bookingLines(bookings, s, people = {}) {
  const seen = new Set(), out = [];
  for (const b of bookings) {
    if (!b.techArrived || !isNewSalesJob(b.jobType) || seen.has(String(b.jobNumber))) continue;
    if (!canEarn(people[b.bookedById] ?? { id: b.bookedById })) continue;
    seen.add(String(b.jobNumber));
    out.push({ personId: b.bookedById, kind: "booking", ...withSuper(s.bookingAmount, s, people[b.bookedById]), jobNumber: b.jobNumber, bookingId: b.id });
  }
  return out;
}
/** One booking on its own (kept for older callers): null when it earns nothing. */
export const bookingLine = (booking, s, people = {}) => bookingLines([booking], s, people)[0] ?? null;

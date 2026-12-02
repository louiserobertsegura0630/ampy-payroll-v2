// Job bonuses. Pure. Mirrors Finance's processes:
//   · two pots per invoice: sales (salesPct × subtotal ex GST → the seller, if ≥ minSalesSubtotal) and install (installPct ×
//     subtotal shared by everyone with hours on the job, by COUNTED hours = hours × rank weight, if ≥ minInstallSubtotal)
//   · profit check AFTER the full bonus: margin = (subtotal − cost − recall cost − full bonus) ÷ subtotal must reach the
//     trade's target; under the target but above the floor (target − bonusFloorPts) → a part bonus that slides to $0 at the floor
//   · a bonus INCLUDES super: pay = pot ÷ (1 + super%), super = the rest
//   · payable on the first pay day on or after (later of finished, fully paid) + holdDays; not finished / not fully paid → held
//   · a recall job adds its cost to the original job before the check
import { addDays, round2, thursdayFrom } from "./dates.js";

export const withSuper = (pot, s) => { const pay = round2(pot / (1 + s.superRatePct / 100)); return { pot: round2(pot), pay, superAmount: round2(pot - pay) }; };

/** Counted-hours shares of the install pot: { personId: share } (shares add to 1). */
export function installShares(hoursByPerson, people, s) {
  const counted = {};
  for (const [id, h] of Object.entries(hoursByPerson)) { const p = people[id]; if (!p || p.noCommission || !(h > 0)) continue; counted[id] = h * (s.rankWeights[p.rank] ?? 100) / 100; }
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

/**
 * Work out one job's bonus. job = { id, number, trade, subtotal, cost, soldById, hoursByPerson, finishedOn, paidOn, recallCost }.
 * → { status: "paid" | "part" | "missed" | "held", payDay, margin, target, floor, share, lines: [{ personId, kind, pot, pay, superAmount }], missed: [...], reason }
 */
export function jobBonus(job, people, s) {
  const sub = Number(job.subtotal || 0), cost = Number(job.cost || 0) + Number(job.recallCost || 0);
  const salesPot = sub >= s.minSalesSubtotal && job.soldById ? sub * s.salesPct / 100 : 0;
  const shares = installShares(job.hoursByPerson || {}, people, s);
  const installPot = sub >= s.minInstallSubtotal && Object.keys(shares).length ? sub * s.installPct / 100 : 0;
  const fullBonus = sub * (s.salesPct + s.installPct) / 100; // the margin check always uses the FULL commission, whoever earns it
  const target = s.profitTargets[job.trade] ?? s.profitTargets.Default, floor = target - s.bonusFloorPts;
  const margin = sub ? round2(((sub - cost - fullBonus) / sub) * 100) : 0;
  const base = { margin, target, floor, salesPot: round2(salesPot), installPot: round2(installPot), subtotal: sub, cost: round2(cost) };
  if (!job.finishedOn) return { ...base, status: "held", reason: "Not finished yet", lines: [], missed: [] };
  if (!job.paidOn) return { ...base, status: "held", reason: "Waiting — job not fully paid yet", lines: [], missed: [] };
  const payDay = thursdayFrom(addDays(job.finishedOn > job.paidOn ? job.finishedOn : job.paidOn, s.holdDays));
  const share = margin >= target ? 1 : margin <= floor ? 0 : round2((margin - floor) / (target - floor) * 10000) / 10000;
  const lines = [], missed = [];
  const note = share === 1 ? `${job.trade} · needs ${target}% after bonus · this job ${margin}% ✓` : share > 0 ? `Margin ${margin}% — ${round2(target - margin)}% under ${target}%, so ${Math.round(share * 100)}% of the bonus` : `Margin ${margin}% — under ${floor}%, so no bonus`;
  if (salesPot) { const pot = round2(salesPot * share); if (pot > 0) lines.push({ personId: job.soldById, kind: "sales", ...withSuper(pot, s), note }); else missed.push({ personId: job.soldById, kind: "sales", wouldBe: withSuper(salesPot, s).pay, reason: note }); }
  if (installPot) { const parts = splitCents(round2(installPot * share), shares); for (const [id, pot] of Object.entries(parts)) { if (pot > 0) lines.push({ personId: id, kind: "install", ...withSuper(pot, s), sharePct: round2(shares[id] * 100), note }); else missed.push({ personId: id, kind: "install", wouldBe: withSuper(installPot * shares[id], s).pay, reason: note }); } }
  if (!salesPot && sub < s.minSalesSubtotal && job.soldById) missed.push({ personId: job.soldById, kind: "sales", wouldBe: 0, reason: `Subtotal under the $${s.minSalesSubtotal} sales minimum` });
  const status = !lines.length ? "missed" : share < 1 ? "part" : "paid";
  return { ...base, status, payDay, share, lines, missed, reason: note };
}

/** Review bonus: $reviewAmount to the lead tech (+ office share when an office person is named), super inside. */
export function reviewLines(review, s) {
  if (review.stars < 5 || review.state !== "approved") return [];
  const out = [{ personId: review.leadTechId, kind: "review", ...withSuper(s.reviewAmount, s), reviewId: review.id }];
  if (review.officeId) out.push({ personId: review.officeId, kind: "review", ...withSuper(s.reviewOfficeAmount, s), reviewId: review.id });
  return out;
}
export const membershipLine = (payment, s) => ({ personId: payment.soldById, kind: "membership", ...withSuper(payment.amount * s.membershipPct / 100, s), membershipId: payment.id });
export const bookingLine = (booking, s) => (booking.techArrived ? { personId: booking.bookedById, kind: "booking", ...withSuper(s.bookingAmount, s), jobNumber: booking.jobNumber } : null);

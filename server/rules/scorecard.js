// Scorecard + Grow My Pay. Pure. Meeting notes 3 Dec: each person's report card; it PAYS NOTHING itself.
//   Tech goals: quotes accepted 70%, 4 options a quote, average sale $3,000, profit 65%, zero recalls (+ memberships sold
//   against the membership target — what hitting it gives is still an open question). CSR goal: 90% of calls booked.
//   Period 7–90 days. Grow My Pay: sliders that show what a change would be worth a year. Team Board is opt-in.
import { addDays, round2 } from "./dates.js";

const inPeriod = (day, from, to) => day && day >= from && day <= to;

/** One person's scorecard for the last `days` days up to `today`. */
export function scorecard({ person, days, today, quotes, calls, jobResults, jobs, memberships, settings: s }) {
  const from = addDays(today, -(days - 1)), g = s.scoreGoals;
  const mine = quotes.filter((q) => q.techId === person.id && inPeriod(q.date, from, today));
  const sold = mine.filter((q) => q.sold);
  const myJobs = jobs.filter((j) => inPeriod(j.finishedOn, from, today) && jobResults[j.id] && jobResults[j.id].earners.includes(person.id) && !jobResults[j.id].reason?.startsWith("Old system"));
  const margins = myJobs.map((j) => jobResults[j.id].margin);
  const recalls = myJobs.filter((j) => j.recallOpen || j.recallReleasedOn || Number(j.recallCost || 0) > 0).length;
  const monthFrom = addDays(today, -29);
  const memberSold = memberships.filter((m) => m.soldById === person.id && inPeriod(m.soldOn, monthFrom, today)).length;
  const myCalls = calls.filter((c) => c.csrId === person.id && inPeriod(c.date, from, today));
  const m = (key, label, value, goal, unit, better = "higher", extra = {}) => ({ key, label, value, goal, unit, status: value == null ? "none" : (better === "higher" ? value >= goal : value <= goal) ? "met" : "below", ...extra });
  const measures = person.isOffice
    ? [m("booking", "Calls booked", myCalls.length ? round2((myCalls.filter((c) => c.booked).length / myCalls.length) * 100) : null, g.bookingRatePct, "%", "higher", { count: `${myCalls.filter((c) => c.booked).length} of ${myCalls.length} calls` })]
    : [
        m("accepted", "Quotes accepted", mine.length ? round2((sold.length / mine.length) * 100) : null, g.quotesAcceptedPct, "%", "higher", { count: `${sold.length} of ${mine.length} quotes` }),
        m("options", "Options per quote", mine.length ? round2(mine.reduce((a, q) => a + q.options, 0) / mine.length) : null, g.optionsPerQuote, "", "higher"),
        m("averageSale", "Average sale", sold.length ? round2(sold.reduce((a, q) => a + q.value, 0) / sold.length) : null, g.averageSale, "$", "higher"),
        m("profit", "Profit after bonus", margins.length ? round2(margins.reduce((a, x) => a + x, 0) / margins.length) : null, g.profitPct, "%", "higher", { count: `${margins.length} job${margins.length === 1 ? "" : "s"}` }),
        m("recalls", "Recalls", myJobs.length ? recalls : null, g.recalls, "", "lower"),
        m("memberships", "Memberships sold (last 30 days)", memberSold, g.membershipsPerMonth, "", "higher", { note: "Target only — what hitting it gives is still to confirm" }),
      ];
  return { personId: person.id, name: person.name, role: person.role, from, to: today, days, teamBoard: Boolean(person.teamBoard), measures, met: measures.filter((x) => x.status === "met").length, of: measures.filter((x) => x.status !== "none").length,
    basis: { quotes: mine.length, sold: sold.length, soldValue: round2(sold.reduce((a, q) => a + q.value, 0)), days },
    rules: { jarPct: s.salesPct, superPct: s.superRatePct, target: s.profitTargets.Electrical, floor: s.profitTargets.Electrical - s.bonusFloorPts } };
}

/** The sliding-scale share of a jar at a profit % (same rule as the bonus). */
export const jarShare = (profit, target, floor) => (profit >= target ? 1 : profit <= floor ? 0 : (profit - floor) / (target - floor));

/**
 * Grow My Pay: what a change would be worth a year in SALE-jar pay (super taken out), from this person's own numbers.
 * input = { quotesAcceptedPct?, averageSale?, profitPct? } — any one or more. Display only; never pays anything.
 */
export function growMyPay(card, input, s) {
  const { quotes, sold, soldValue, days } = card.basis;
  const perYear = 365 / days, quotesYear = quotes * perYear;
  const curAcc = quotes ? sold / quotes : 0, curAvg = sold ? soldValue / sold : 0;
  const curProfit = card.measures.find((x) => x.key === "profit")?.value ?? s.profitTargets.Electrical;
  const target = s.profitTargets.Electrical, floor = target - s.bonusFloorPts, jar = s.salesPct / 100, sup = 1 + s.superRatePct / 100;
  const acc = input.quotesAcceptedPct != null ? input.quotesAcceptedPct / 100 : curAcc;
  const avg = input.averageSale != null ? input.averageSale : curAvg;
  const prof = input.profitPct != null ? input.profitPct : curProfit;
  const yearPay = (a, v, p) => (quotesYear * a * v * jar * jarShare(p, target, floor)) / sup;
  const now = yearPay(curAcc, curAvg, curProfit), then = yearPay(acc, avg, prof);
  return { now: round2(now), then: round2(then), extra: round2(then - now), salesNow: round2(quotesYear * curAcc), salesThen: round2(quotesYear * acc) };
}

/** Team Board: admins see everyone; staff see themselves + people who switched Team Board on. */
export const teamBoardFor = (viewer, cards) => cards.filter((c) => viewer.isAdmin || c.personId === viewer.id || c.teamBoard).sort((a, b) => a.name.localeCompare(b.name));

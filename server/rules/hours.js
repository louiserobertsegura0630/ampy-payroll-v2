// Hours worked → paid hours → wages, allowances and meals. Pure. Follows the Ampy Payroll Manual (Hours and Overtime;
// Weekends, Allowances and Apprentices):
//   · hours worked = the union of a person's clocked intervals (job + non-job), overlaps merged, each block on the day it starts
//   · a day = clock-in to clock-out minus the unpaid part of lunch. Lunch counts as 45 min when none is clocked (or it was
//     left running), and as the clocked length up to 45 min when it was clocked. The first 10 min is a paid smoko; the
//     unpaid part is never under 30 min. Time off the clock past 45 min is unpaid too. Days of 5 h or less lose no lunch.
//   · ordinary hours are 7.6 a day and 38 a week; overtime starts only after 38 h in the week. On each overtime day the
//     first 2 h are 1.5× and the rest of that day 2×. Leave (and a public holiday not worked) counts toward the 38 (Kat #12).
//   · each Award has its own span of ordinary hours (settings.spans): weekday time outside it is always overtime
//   · technicians (Electrical Award): the week is worked out weekly AND with each day standing alone; the higher pays
//     (clause 20.1(c)). Time outside 6 am – 6 pm is overtime (clauses 13.3, 20.1(a)).
//   · office (Clerks Award): weekly; ordinary hours fall between 7 am and 7 pm, up to 10 h a day (the rest is overtime)
//   · techs' Saturday (Kat #9): first 2 h 1.5×, then 2×, minimum 4 h. Sunday 2×, minimum 4 h. Public holiday worked 2.5×,
//     minimum 4 h. Weekend hours never count toward the 38 (Kat #13).
//   · office Saturday (Clerks 21.4, 24.2): overtime — first 2 h 1.5×, then 2× — with a 3 h minimum only when the week
//     already has 38 h. When the person's agreed hours include Saturday morning (person.saturdayMorningOrdinary), the
//     hours from 7 am to 12:30 pm fill what's left of the 38 at 1.25×.
//   · weekly allowances (technicians): tool, industry, licence, in full for any week with hours or paid leave; none on the
//     offset clause. All-purpose: each hour paid above 1× adds (weekly allowances ÷ 38) × that hour's multiplier.
//     Apprentices: tool in full, industry and licence at their year's % (adult apprentices 80% then 87%).
//   · overtime meals: on each day's own overtime past that day's ordinary finish (weekly overtime never earns a meal) —
//     techs past 7.6 h or outside 6–6, and 2 h or more on a weekend or public holiday (Kat #15); office past 10 h or
//     outside 7 am – 7 pm (their ordinary day)
//   · each person is on one Award (Kat #26, awardOf): person.award, else office → Clerks, trade Plumbing → Plumbing, else
//     Electrical. The Award decides the rules above; the Plumbing Award isn't built yet (its pay is done by hand — payrun.js)
//   · apprentices are paid at least the Award minimum (Kat #8): their year's % of the Grade 5 rate; adult apprentices 80%
//     of Grade 5 in year 1, then the Grade 1 rate. Rates come from settings.awardRates by the week's date.
import { at, dayOf, hoursBetween, isWeekend, weekday, round2, thursdayFrom } from "./dates.js";

/** Merge a person's timesheet rows ({ from, to }) into non-overlapping blocks, grouped by the day they start. Lunch rows stay out. */
export function mergeDays(rows) {
  const sorted = rows.filter((r) => r.kind !== "lunch" && r.from && r.to && at(r.to) > at(r.from)).slice().sort((a, b) => at(a.from) - at(b.from));
  const blocks = [];
  for (const r of sorted) {
    const last = blocks[blocks.length - 1];
    if (last && at(r.from) <= at(last.to)) { if (at(r.to) > at(last.to)) last.to = r.to; } else blocks.push({ from: r.from, to: r.to });
  }
  const days = {};
  for (const b of blocks) { const d = dayOf(b.from); (days[d] ||= []).push(b); }
  return days;
}

/** Minutes of a lunch that are unpaid: the counted lunch (max 45) less the paid smoko, never under 30; past 45 is unpaid. */
export function unpaidLunchMinutes(lunchMinutes, s) {
  const counted = Math.min(lunchMinutes, s.lunchMinutes);
  return Math.max(counted - s.paidSmokoMinutes, s.minUnpaidLunchMinutes) + Math.max(lunchMinutes - s.lunchMinutes, 0);
}

/**
 * One day's paid hours. blocks = merged on-clock blocks; lunchRows = clocked lunch rows that day ({ from, to|null }).
 * → { worked, lunch (minutes counted), unpaid (h), paid, from, to }
 */
export function dayHours(blocks, s, lunchRows = []) {
  const worked = blocks.reduce((a, b) => a + hoursBetween(b.from, b.to), 0);
  let gap = 0; for (let i = 1; i < blocks.length; i++) gap = Math.max(gap, hoursBetween(blocks[i - 1].to, blocks[i].from));
  const from = blocks[0]?.from ?? null, to = blocks[blocks.length - 1]?.to ?? null;
  if (!blocks.length) return { worked: 0, lunch: 0, unpaid: 0, paid: 0, from, to };
  const clocked = lunchRows.length ? lunchRows.reduce((a, l) => a + (l.to ? hoursBetween(l.from, l.to) * 60 : s.lunchMinutes), 0) : null;
  if (clocked == null && worked <= s.lunchAfterHours) return { worked: round2(worked), lunch: 0, unpaid: 0, paid: round2(worked), from, to }; // short day: no lunch
  let lunch, paid;
  if (clocked != null) { lunch = clocked; paid = worked - unpaidLunchMinutes(lunch, s) / 60; } // day clock ran through a clocked lunch
  else if (gap > 0) { lunch = gap * 60; paid = worked + gap - unpaidLunchMinutes(lunch, s) / 60; } // clocked out for lunch: the gap is the lunch
  else { lunch = s.lunchMinutes; paid = worked - unpaidLunchMinutes(lunch, s) / 60; } // no lunch clocked → 45 min
  return { worked: round2(worked), lunch: round2(lunch), unpaid: round2(Math.max(0, worked - paid)), paid: round2(Math.max(0, paid)), from, to };
}

/** Hours of a day's blocks that fall outside a window (e.g. a tech's ordinary hours 6 am – 6 pm). */
export function hoursOutside(blocks, fromTime, toTime) {
  let out = 0;
  for (const b of blocks) {
    const d = dayOf(b.from), lo = at(`${d}T${fromTime}`), hi = at(`${d}T${toTime}`), a = at(b.from), z = at(b.to);
    out += (Math.max(0, Math.min(z, lo) - a) + Math.max(0, z - Math.max(a, hi))) / 3600000;
  }
  return out;
}
/** Hours of a day's blocks that fall inside a window (office Saturday morning 7 am – 12:30 pm). */
const hoursInside = (blocks, fromTime, toTime) => blocks.reduce((a, b) => a + hoursBetween(b.from, b.to), 0) - hoursOutside(blocks, fromTime, toTime);
/** The person's Award (Kat #26): their own setting, else office → Clerks, trade Plumbing → Plumbing, everyone else → Electrical. */
export const awardOf = (p) => p?.award || (p?.isOffice ? "clerks" : /plumb/i.test(p?.trade || "") ? "plumbing" : "electrical");
const isClerks = (p) => awardOf(p) === "clerks";
/** The span of ordinary hours for this person's Award. */
const spanOf = (person, s) => (isClerks(person) ? s.spans.office : s.spans.tech);

/** A technician on the Electrical Award (the daily method, weekly allowances and apprentice minimums are its rules). */
const isTech = (p) => Boolean(p) && awardOf(p) === "electrical" && !p.isOwner && !p.isAdmin && p.employmentType !== "contractor";

/** Split one overtime day's overtime hours into the 1.5× and 2× tiers. */
const tiers = (ot, s) => { const ot1 = Math.min(ot, s.otFirstHours); return { ot1, ot2: Math.max(0, ot - ot1) }; };

/**
 * A pay week for one person. rows = timesheets; fixes = approved hour fixes [{ day, hours }]; days = the 7 days of the week;
 * leaveByDay = { day: paid leave hours that count toward the 38 }; person = the person (office or tech decides the method).
 * → { days, buckets, pay, total, hours, rate, method, weekly, daily }
 */
export function weekHours({ rows, fixes = [], days, rate, settings: s, person = null, leaveByDay = {} }) {
  const merged = mergeDays(rows);
  const lunches = rows.filter((r) => r.kind === "lunch");
  const office = isClerks(person);
  const out = days.map((day) => {
    const fix = fixes.find((f) => f.day === day);
    const blocks = merged[day] || [];
    const h = dayHours(blocks, s, lunches.filter((l) => dayOf(l.from) === day));
    const paid = fix ? round2(fix.hours) : h.paid;
    const kind = s.publicHolidays.includes(day) ? "holiday" : isWeekend(day) ? (weekday(day) === 6 ? "saturday" : "sunday") : "weekday";
    const timed = fix?.from && fix?.to ? [{ from: `${day}T${fix.from}`, to: `${day}T${fix.to}` }] : fix ? [] : blocks; // a fix with times is checked against the span too
    const span = spanOf(person, s);
    const outside = kind === "weekday" && paid > 0 ? round2(Math.min(paid, hoursOutside(timed, span.from, span.to))) : 0;
    const satMorning = office && kind === "saturday" && paid > 0 ? round2(Math.min(paid, hoursInside(timed, span.from, span.saturdayTo))) : 0;
    return { day, worked: h.worked, lunch: h.lunch, paid, kind, fixed: Boolean(fix), from: h.from, to: h.to, outside, satMorning };
  });
  const weekdays = out.filter((d) => d.kind === "weekday");

  // weekly: day by day in order, ordinary until the week reaches 38 (leave counts), then that day's overtime tiers
  let cum = 0; const weekly = { ordinary: 0, ot1: 0, ot2: 0 };
  for (const d of out) {
    if (s.leaveCountsTowardWeek) cum += Number(leaveByDay[d.day] || 0);
    if (d.kind !== "weekday") continue;
    const dailyExcess = office ? d.outside + Math.max(0, d.paid - d.outside - s.officeMaxOrdinaryDay) : d.outside; // outside the span; office also past 10 h
    const normal = d.paid - dailyExcess;
    const ord = Math.max(0, Math.min(normal, s.ordinaryWeeklyHours - cum)); cum += normal;
    const t = tiers(normal - ord + dailyExcess, s);
    weekly.ordinary += ord; weekly.ot1 += t.ot1; weekly.ot2 += t.ot2;
    d.weeklyOt = round2(normal - ord + dailyExcess); d.officeOt = round2(dailyExcess);
  }
  // daily: each weekday stands alone — hours past 7.6 that day, or outside the span, are overtime
  const daily = { ordinary: 0, ot1: 0, ot2: 0 };
  for (const d of weekdays) { const ord = Math.min(d.paid - d.outside, s.ordinaryDailyHours), t = tiers(d.paid - ord, s); daily.ordinary += ord; daily.ot1 += t.ot1; daily.ot2 += t.ot2; d.dailyOt = round2(d.paid - ord); }
  for (const b of [weekly, daily]) for (const k of Object.keys(b)) b[k] = round2(b[k]);

  const r = Number(rate || 0);
  const value = (b) => b.ordinary * r + b.ot1 * r * s.otFirstMult + b.ot2 * r * s.otAfterMult;
  const method = !office && isTech(person) && value(daily) > value(weekly) + 1e-9 ? "daily" : "weekly";
  const main = method === "daily" ? daily : weekly;

  // weekends and public holidays, with their minimum hours
  const fullWeek = cum >= s.ordinaryWeeklyHours; // the week's weekday hours + leave reached 38
  const wk = { saturday1: 0, saturday2: 0, sunday: 0, holiday: 0, officeSaturday: 0 };
  for (const d of out) {
    if (!(d.paid > 0) || d.kind === "weekday") continue;
    if (d.kind === "saturday" && office) { // Clerks: ordinary only for agreed Saturday mornings, while under 38; the rest is overtime
      const ord = person?.saturdayMorningOrdinary && !fullWeek ? Math.min(d.satMorning, s.ordinaryWeeklyHours - cum) : 0;
      const ot = d.paid - ord, otPaid = fullWeek ? Math.max(ot, s.saturday.officeMinHours) : ot;
      wk.officeSaturday += ord; wk.saturday1 += Math.min(otPaid, s.saturday.firstHours); wk.saturday2 += Math.max(0, otPaid - s.saturday.firstHours);
      d.paidAs = round2(ord + otPaid); d.saturdayOrdinary = round2(ord);
    } else if (d.kind === "saturday") {
      const h = Math.max(d.paid, s.saturday.minHours);
      wk.saturday1 += Math.min(h, s.saturday.firstHours); wk.saturday2 += Math.max(0, h - s.saturday.firstHours); d.paidAs = round2(h);
    } else if (d.kind === "sunday") { const h = Math.max(d.paid, s.sunday.minHours); wk.sunday += h; d.paidAs = round2(h); }
    else { const h = Math.max(d.paid, s.publicHolidayMinHours); wk.holiday += h; d.paidAs = round2(h); }
  }
  const buckets = { ordinary: main.ordinary, ot1: main.ot1, ot2: main.ot2, saturday1: round2(wk.saturday1), saturday2: round2(wk.saturday2), sunday: round2(wk.sunday), holiday: round2(wk.holiday), officeSaturday: round2(wk.officeSaturday) };
  const pay = {
    ordinary: round2(buckets.ordinary * r), ot1: round2(buckets.ot1 * r * s.otFirstMult), ot2: round2(buckets.ot2 * r * s.otAfterMult),
    saturday1: round2(buckets.saturday1 * r * s.saturday.firstMult), saturday2: round2(buckets.saturday2 * r * s.saturday.afterMult),
    sunday: round2(buckets.sunday * r * s.sunday.mult), holiday: round2(buckets.holiday * r * s.publicHolidayMult), officeSaturday: round2(buckets.officeSaturday * r * s.officeSaturdayMorning.mult),
  };
  const total = round2(Object.values(pay).reduce((a, b) => a + b, 0));
  const hours = round2(out.reduce((a, d) => a + d.paid, 0));
  return { days: out, buckets, pay, total, hours, rate: r, noRate: !r, method, weekly, daily, weeklyValue: round2(value(weekly)), dailyValue: round2(value(daily)), leaveCounted: round2(Object.values(leaveByDay).reduce((a, b) => a + Number(b || 0), 0)) };
}

/** The multiplier of each bucket (for the all-purpose allowance top-up). */
export const bucketMults = (s) => ({ ordinary: 1, ot1: s.otFirstMult, ot2: s.otAfterMult, saturday1: s.saturday.firstMult, saturday2: s.saturday.afterMult, sunday: s.sunday.mult, holiday: s.publicHolidayMult, officeSaturday: s.officeSaturdayMorning.mult });

/** Apprentice year (1–4) from the hub Rank, or null. */
export const apprenticeYear = (p) => { const m = /^apprentice([1-4])$/.exec(p?.rank || ""); return m ? Number(m[1]) : null; };

/** The apprentice's year % of the Grade 5 rate (standard or finished Year 12), or null when not an apprentice. */
export function apprenticePct(p, s) {
  const y = apprenticeYear(p); if (!y) return null;
  if (p.apprenticeType === "adult") return y === 1 ? s.adultApprentice.year1PctOfGrade5 : null; // years 2–4: the Grade 1 rate
  const table = p.apprenticeType === "year12" ? s.apprenticePct.year12 : s.apprenticePct.standard;
  return table[y - 1];
}
/** The % of the industry and licence allowances an apprentice gets (tool is always in full), or null when not an apprentice. */
export function apprenticeAllowancePct(p, s) {
  const y = apprenticeYear(p); if (!y) return null;
  return p.apprenticeType === "adult" ? s.adultApprentice.allowancePct[y - 1] : apprenticePct(p, s);
}

/** The Award rates for a pay week: the latest awardRates line whose first full pay week (Thursday on or after `from`) has started. */
export function awardRatesFor(s, weekStart = null) {
  const list = (s.awardRates || []).filter((r) => !weekStart || thursdayFrom(r.from) <= weekStart).sort((a, b) => a.from.localeCompare(b.from));
  const r = list[list.length - 1] ?? {};
  return { from: r.from ?? null, grade5: s.grade5Rate > 0 ? s.grade5Rate : r.grade5 ?? null, grade1: s.grade1Rate > 0 ? s.grade1Rate : r.grade1 ?? null, allowances: { ...s.allowances, ...(r.allowances || {}) } };
}

/** An apprentice's Award minimum hourly rate for that week, or null (not an apprentice, or no rate set). */
export function apprenticeMinimum(person, s, weekStart = null) {
  const y = apprenticeYear(person); if (!y) return null;
  const r = awardRatesFor(s, weekStart);
  if (person.apprenticeType === "adult" && y > 1) return r.grade1 > 0 ? round2(r.grade1) : null;
  return r.grade5 > 0 ? round2(r.grade5 * apprenticePct(person, s) / 100) : null;
}

/**
 * The rate to pay: the Xero rate, but never under an apprentice's Award minimum for that week.
 * → { rate, xeroRate, minimum, below, note }
 */
export function payRate(person, s, weekStart = null) {
  const xeroRate = Number(person?.rate || 0), y = awardOf(person) === "electrical" ? apprenticeYear(person) : null; // Electrical apprentices only
  if (!y) return { rate: xeroRate, xeroRate, minimum: null, below: false, note: null };
  const minimum = apprenticeMinimum(person, s, weekStart);
  if (minimum == null) return { rate: xeroRate, xeroRate, minimum: null, below: false, note: "Award rate not set for this week — minimum not checked" };
  const below = xeroRate < minimum;
  const rate = below && s.apprenticeBelowMinimum === "top-up" ? minimum : xeroRate;
  return { rate, xeroRate, minimum, below, note: below ? `Xero rate $${xeroRate.toFixed(2)} is under the Award minimum $${minimum.toFixed(2)} (Year ${y}${person.apprenticeType === "adult" ? " adult" : ""} apprentice)${rate === minimum ? " — paid the minimum; fix the rate in Xero" : ""}` : null };
}

/** Is super paid on this allowance (Kat #11)? Unknown names: yes. */
const superOnAllowance = (name, s) => s.superOn?.allowances?.[name] ?? true;

/**
 * Weekly award allowances (technicians) + the all-purpose top-up on hours paid above 1×. Paid for any week with hours or
 * paid leave (the all-purpose rate is used for leave too). Each line says how much of it super is paid on (`superable`).
 * → lines [{ kind, name, amount, superable }]
 */
export function allowanceLines({ person, wages, settings: s, weekStart = null, paidLeaveHours = 0 }) {
  if (!isTech(person) || person.offsetClause || !(wages.hours > 0 || paidLeaveHours > 0)) return [];
  const pct = apprenticeAllowancePct(person, s), rates = awardRatesFor(s, weekStart);
  const scale = (amt, name) => (pct != null && name !== "tool" ? round2(amt * pct / 100) : round2(amt));
  const lines = Object.entries(rates.allowances).map(([name, amt]) => { const amount = scale(amt, name); return { kind: "allowance", name, amount, superable: superOnAllowance(name, s) ? amount : 0 }; });
  const weekly = lines.reduce((a, l) => a + l.amount, 0), weeklySuper = lines.reduce((a, l) => a + l.superable, 0), mults = bucketMults(s);
  let topUp = 0, topUpSuper = 0;
  for (const [k, h] of Object.entries(wages.buckets)) {
    if (!(mults[k] > 1)) continue;
    topUp += h * (weekly / s.ordinaryWeeklyHours) * mults[k];
    if (s.superOn?.[k]) topUpSuper += h * (weeklySuper / s.ordinaryWeeklyHours) * mults[k]; // the top-up on overtime hours is overtime too — no super
  }
  if (topUp > 0) lines.push({ kind: "allowance", name: "all-purpose", amount: round2(topUp), superable: round2(topUpSuper) });
  return lines;
}

/**
 * Overtime meals on each day's own overtime: techs past 7.6 h or outside 6–6 on a weekday, and 2 h or more worked on a
 * weekend or public holiday (Kat #15, Electrical 18.5(a)); office past 10 h or outside 7–7 (Clerks 19.5).
 * waived = told in time (techs: the day before; office: 24 hours before) → no meal.
 */
export function mealLines({ person, wages, waived = [], settings: s }) {
  if (person?.isOwner || person?.employmentType === "contractor") return [];
  const office = isClerks(person), out = [];
  for (const d of wages.days.filter((x) => x.kind === "weekday" || (!office && s.meals.tech.weekends && x.paid > 0))) {
    const ot = d.kind !== "weekday" ? Number(d.paid || 0) : office ? Number(d.officeOt || 0) : round2(d.dailyOt ?? Math.max(0, d.paid - s.ordinaryDailyHours));
    if (waived.includes(d.day)) { if (ot > 0) out.push({ kind: "meal", day: d.day, amount: 0, note: office ? "Told 24 hours before — no meal" : "Told the day before — no meal" }); continue; }
    if (office) {
      if (ot > s.meals.office.overHours) out.push({ kind: "meal", day: d.day, amount: s.meals.office.amount, overtime: ot });
      if (ot > s.meals.office.secondOverHours) out.push({ kind: "meal", day: d.day, amount: s.meals.office.secondAmount, overtime: ot, second: true });
    } else if (ot >= s.meals.tech.afterHours) out.push({ kind: "meal", day: d.day, amount: s.meals.tech.amount, overtime: ot });
  }
  return out;
}

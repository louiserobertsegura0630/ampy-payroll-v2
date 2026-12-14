// A job's TRUE COST. Pure. Ampy Payroll Manual (Job Bonuses › True cost):
//   true cost = quoted materials + labour at burden rate + drive time + hire of $500 or more + receipts + recalls +
//   overtime at burden. Sandbox also adds sundries (a % of the materials; 0 on Live).
//   · burden rate = the person's `burdenRate` (what an hour really costs Ampy). Not set yet → their pay rate × (1 + on-cost %)
//     and the job is flagged "no burden rate" (Ed and Cody are finalising each tech's burden rate)
//   · overtime (settings.overtimeJobCost):
//     "job" (Ed #18, the default) — overtime is charged to the job it was worked on: labour = Σ (each job-clock row's hours
//       + the overtime extra that fell in that row) × burden rate. The extra is what the hour cost above plain time
//       (1.5× → 0.5 h, 2× → 1 h), placed by the clock: on a weekday the time outside the span, then the last hours of the
//       day past the ordinary ones (the method the week was paid by), first 2 h at 1.5× then 2×; weekends and public
//       holidays are extra all day. Minimum hours paid but not worked, and a day fixed by hand (no clock times), go on that
//       day's jobs by hours. Overlapping rows share the time.
//     "spread" (Ed's fallback) — each job hour × that week's overtime factor (what the week was really paid ÷ the plain rate)
//     "none" — no overtime in job costs
//   · receipts and recalls are added by the bonus rules; a job with a plain `cost` (no `materials`) keeps it. A recall that isn't
//     the customer's issue costs its own job-clock time worked out here (recalls.js, Cody 14 Dec)
import { at, dayOf, hoursBetween, payWeekOf, round2 } from "./dates.js";
import { weekHours } from "./hours.js";
import { weekDaysOf } from "./weekdays.js";

/** A person's burden rate → { rate, flagged } */
export function burdenOf(person, s) {
  if (Number(person?.burdenRate) > 0) return { rate: Number(person.burdenRate), flagged: false };
  return { rate: round2(Number(person?.rate || 0) * (1 + (s.labourOnCostPct || 0) / 100)), flagged: true };
}

/** That person's overtime factor for the pay week a day falls in. */
export function overtimeFactor({ person, day, timesheets, settings: s }) {
  if (s.overtimeJobCost === "none") return 1;
  const week = payWeekOf(day), days = weekDaysOf(week);
  const rows = timesheets.filter((t) => t.personId === person.id && t.to && days.includes(dayOf(t.from)));
  const w = weekHours({ rows, days, rate: person.rate, settings: s, person });
  const plain = w.hours * Number(person.rate || 0);
  return plain > 0 ? w.total / plain : 1;
}

const H = (iso) => at(iso) / 3600000; // a clock time in hours

/** One day's cost in plain hours (each hour × its multiplier, minimum hours included) and the tiers of extra to place by the clock. */
function dayCost(d, w, s, office) {
  const tier = (h, mult) => ({ h: Math.max(0, h), p: mult - 1 });
  if (d.kind === "weekday") {
    const ot = Number((w.method === "daily" ? d.dailyOt : d.weeklyOt) || 0), ot1 = Math.min(ot, s.otFirstHours), ot2 = ot - ot1;
    return { cost: d.paid - ot + ot1 * s.otFirstMult + ot2 * s.otAfterMult, ot, tiers: [tier(ot1, s.otFirstMult), tier(ot2, s.otAfterMult)] };
  }
  const sat = s.saturday, h = Number(d.paidAs ?? d.paid);
  if (d.kind === "saturday" && office) {
    const ord = Number(d.saturdayOrdinary || 0), otPaid = h - ord, otWorked = d.paid - ord, m = s.officeSaturdayMorning.mult;
    return { cost: ord * m + Math.min(otPaid, sat.firstHours) * sat.firstMult + Math.max(0, otPaid - sat.firstHours) * sat.afterMult,
      tiers: [tier(ord, m), tier(Math.min(otWorked, sat.firstHours), sat.firstMult), tier(otWorked - sat.firstHours, sat.afterMult)] };
  }
  if (d.kind === "saturday") return { cost: Math.min(h, sat.firstHours) * sat.firstMult + Math.max(0, h - sat.firstHours) * sat.afterMult, tiers: [tier(Math.min(d.paid, sat.firstHours), sat.firstMult), tier(d.paid - sat.firstHours, sat.afterMult)] };
  const mult = d.kind === "sunday" ? s.sunday.mult : s.publicHolidayMult;
  return { cost: h * mult, tiers: [tier(d.paid, mult)] };
}

/** Clock pieces of a day's rows (cut at `cuts`), each with the rows covering it. */
function piecesOf(rows, cuts = []) {
  const pts = [...new Set([...rows.flatMap((t) => [H(t.from), H(t.to)]), ...cuts])].sort((a, b) => a - b), out = [];
  for (let i = 1; i < pts.length; i++) { const a = pts[i - 1], z = pts[i], by = rows.filter((t) => H(t.from) <= a && H(t.to) >= z); if (by.length && z > a) out.push({ a, z, by }); }
  return out;
}

/**
 * Ed (#18): where a person's overtime fell in one pay week. → Map(timesheet row → extra hours above plain time in that row).
 * The week is worked out exactly as for pay (weekHours, the same method), so the extras add up to what the overtime cost.
 */
export function weekExtras({ person, week, timesheets, settings: s }) {
  const days = weekDaysOf(week), office = Boolean(person?.isOffice) || person?.award === "clerks";
  const mine = timesheets.filter((t) => t.personId === person.id && t.to && days.includes(dayOf(t.from)));
  const w = weekHours({ rows: mine, days, rate: person.rate, settings: s, person });
  const work = mine.filter((t) => t.kind !== "lunch"), out = new Map(work.map((t) => [t, 0]));
  const add = (t, h) => out.set(t, out.get(t) + h);
  const spread = (rows, h) => { const tot = rows.reduce((a, t) => a + hoursBetween(t.from, t.to), 0); for (const t of rows) add(t, (h * hoursBetween(t.from, t.to)) / tot); return tot > 0; };
  let leftOver = 0;
  for (const d of w.days) {
    if (!(d.paid > 0)) continue;
    const rows = work.filter((t) => dayOf(t.from) === d.day), c = dayCost(d, w, s, office);
    const extra = c.cost - d.paid; if (!(extra > 1e-9)) continue;
    let placed = 0;
    if (!d.fixed && rows.length) {
      let ps;
      if (d.kind === "weekday") { // overtime = time outside the span, then the last hours of the day
        const span = office ? s.spans.office : s.spans.tech, lo = H(`${d.day}T${span.from}`), hi = H(`${d.day}T${span.to}`);
        const all = piecesOf(rows, [lo, hi]), outside = all.filter((p) => p.z <= lo || p.a >= hi), inside = all.filter((p) => p.a >= lo && p.z <= hi);
        let need = Math.max(0, c.ot - d.outside); const late = [];
        for (let i = inside.length - 1; i >= 0 && need > 1e-9; i--) { const p = inside[i], take = Math.min(need, p.z - p.a); late.unshift({ ...p, a: p.z - take }); need -= take; }
        ps = [...outside, ...late].sort((x, y) => x.a - y.a);
      } else ps = piecesOf(rows); // weekends and public holidays: all day
      const tiers = c.tiers.map((t) => ({ ...t }));
      for (const p of ps) {
        let len = p.z - p.a;
        for (const t of tiers) { if (len <= 1e-9) break; const take = Math.min(len, t.h); if (take <= 0) continue; const e = take * t.p; for (const r of p.by) add(r, e / p.by.length); placed += e; t.h -= take; len -= take; }
      }
    }
    const rest = extra - placed;
    if (rest > 1e-9 && !(rows.length && spread(rows, rest))) leftOver += rest; // minimum hours, or a day fixed by hand
  }
  if (leftOver > 1e-9 && work.length) spread(work, leftOver);
  return out;
}

/** Job-clock hours on a job by person: { wren: 8 }. */
export function jobClockHours(jobId, timesheets) {
  const out = {};
  for (const t of timesheets) if (t.jobId === jobId && t.to) out[t.personId] = round2((out[t.personId] || 0) + hoursBetween(t.from, t.to));
  return out;
}

/** → { labour, base, overtimeExtra, hours, byPerson: { id: { hours, burden, base, labour } }, noBurdenRate: [ids] } */
export function jobLabour({ job, timesheets, people, settings: s }) {
  const rows = timesheets.filter((t) => t.jobId === job.id && t.to);
  const byPerson = {}, noBurdenRate = new Set(), extras = {};
  const extraOf = (p, t) => { const k = `${p.id}|${payWeekOf(dayOf(t.from)).start}`; extras[k] ||= weekExtras({ person: p, week: payWeekOf(dayOf(t.from)), timesheets, settings: s }); return extras[k].get(t) || 0; };
  for (const t of rows) {
    const p = people[t.personId]; if (!p) continue;
    const h = hoursBetween(t.from, t.to), br = burdenOf(p, s); if (br.flagged) noBurdenRate.add(p.id);
    const b = (byPerson[t.personId] ||= { hours: 0, burden: br.rate, base: 0, labour: 0 });
    b.hours += h; b.base += h * br.rate;
    b.labour += s.overtimeJobCost === "job" ? (h + extraOf(p, t)) * br.rate : h * br.rate * overtimeFactor({ person: p, day: dayOf(t.from), timesheets, settings: s });
  }
  if (!rows.length) for (const [id, h] of Object.entries(job.hoursByPerson || {})) { const br = burdenOf(people[id], s); if (br.flagged) noBurdenRate.add(id); byPerson[id] = { hours: h, burden: br.rate, base: h * br.rate, labour: h * br.rate }; }
  for (const b of Object.values(byPerson)) { b.hours = round2(b.hours); b.base = round2(b.base); b.labour = round2(b.labour); }
  const labour = round2(Object.values(byPerson).reduce((a, b) => a + b.labour, 0)), base = round2(Object.values(byPerson).reduce((a, b) => a + b.base, 0));
  return { labour, base, overtimeExtra: round2(labour - base), hours: round2(Object.values(byPerson).reduce((a, b) => a + b.hours, 0)), byPerson, noBurdenRate: [...noBurdenRate] };
}

/** Drive time on a job: { id: hours } × each person's burden rate. */
export function driveCost(job, people, s) {
  return round2(Object.entries(job.driveHoursByPerson || {}).reduce((a, [id, h]) => a + Number(h || 0) * burdenOf(people[id], s).rate, 0));
}

/** The job as the bonus rules should see it: true cost worked out when it has `materials`; hours from the job clock when not given. */
export function withLabour(job, timesheets, people, s) {
  if (job.materials == null) return { job, labour: null };
  const lab = jobLabour({ job, timesheets, people, settings: s });
  const hoursByPerson = job.hoursByPerson && Object.keys(job.hoursByPerson).length ? job.hoursByPerson : jobClockHours(job.id, timesheets);
  const materials = round2(Number(job.materials)), drive = driveCost(job, people, s);
  const hire = Number(job.hire || 0) >= s.hireMinimum ? round2(Number(job.hire)) : 0;
  const sundries = round2(materials * (s.sundriesPct || 0) / 100);
  const costParts = { materials, labour: lab.labour, ...(drive ? { drive } : {}), ...(hire ? { hire } : {}), ...(sundries ? { sundries } : {}) };
  return { job: { ...job, hoursByPerson, costParts, cost: round2(materials + lab.labour + drive + hire + sundries) }, labour: lab };
}

/**
 * Time allowance (Cody #19, 10 Dec: option A). The top-paid tech should install 1 sold hour in 1 hour; a tech paid X% less gets X%
 * more time. "pay-gap" (A): sold × (1 + (top − rate) ÷ top) — $80 against $100 → 1.2 → a 10 h job allows 12 h. "same-cost" (B, not
 * chosen): sold × top ÷ rate → 12.5 h. A rate at or above the top rate, or no rate → the sold hours. For the hours sold vs hours
 * installed report (planned with Ed's labour absorption report).
 */
export function allowedHours(soldHours, rate, topRate, s) {
  const sold = Number(soldHours || 0), r = Number(rate || 0), top = Number(topRate || 0);
  if (!(r > 0) || !(top > 0) || r >= top) return round2(sold);
  const factor = s?.timeAllowance === "same-cost" ? top / r : 1 + (top - r) / top;
  return round2(sold * factor);
}

/** The top-paid tech's rate: settings.timeAllowanceTopRate, else the highest pay rate among techs still here (not office, the owner
 * or contractors). */
export function topTechRate(people, s) {
  if (Number(s?.timeAllowanceTopRate) > 0) return Number(s.timeAllowanceTopRate);
  const rates = people.filter((p) => !p.isOffice && !p.isOwner && !p.isAdmin && p.employmentType !== "contractor" && !p.leftOn && Number(p.rate) > 0).map((p) => Number(p.rate));
  return rates.length ? Math.max(...rates) : 0;
}

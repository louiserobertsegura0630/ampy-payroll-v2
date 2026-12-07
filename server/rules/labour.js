// A job's TRUE COST. Pure. Ampy Payroll Manual (Job Bonuses › True cost):
//   true cost = quoted materials + labour at burden rate + drive time + hire of $500 or more + receipts + recalls +
//   overtime at burden. Sandbox also adds sundries (a % of the materials; 0 on Live).
//   · labour = Σ each person's job-clock hours on it × their burden rate × that week's overtime factor
//   · burden rate = the person's `burdenRate` (what an hour really costs Ampy). Not set yet → their pay rate × (1 + on-cost %)
//     and the job is flagged "no burden rate" (a burden rate calculator from Xero comes later)
//   · overtime factor = what the week's hours were really paid ÷ what they'd cost at the plain rate (1.0 with no overtime),
//     spread over every job hour that week (open question #13: spread, or only the hours after the 38th)
//   · receipts and recalls are added by the bonus rules; a job with a plain `cost` (no `materials`) keeps it
import { dayOf, hoursBetween, payWeekOf, round2 } from "./dates.js";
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

/** Job-clock hours on a job by person: { wren: 8 }. */
export function jobClockHours(jobId, timesheets) {
  const out = {};
  for (const t of timesheets) if (t.jobId === jobId && t.to) out[t.personId] = round2((out[t.personId] || 0) + hoursBetween(t.from, t.to));
  return out;
}

/** → { labour, base, overtimeExtra, hours, byPerson: { id: { hours, burden, base, labour } }, noBurdenRate: [ids] } */
export function jobLabour({ job, timesheets, people, settings: s }) {
  const rows = timesheets.filter((t) => t.jobId === job.id && t.to);
  const byPerson = {}, noBurdenRate = new Set();
  for (const t of rows) {
    const p = people[t.personId]; if (!p) continue;
    const h = hoursBetween(t.from, t.to), br = burdenOf(p, s); if (br.flagged) noBurdenRate.add(p.id);
    const f = overtimeFactor({ person: p, day: dayOf(t.from), timesheets, settings: s });
    const b = (byPerson[t.personId] ||= { hours: 0, burden: br.rate, base: 0, labour: 0 });
    b.hours += h; b.base += h * br.rate; b.labour += h * br.rate * f;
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

// Job labour cost from the JOB CLOCK, with overtime. Pure. Meeting notes 3 Dec: "Overtime: extra hours paid at a higher
// rate count as job cost. Lifts wages, can trim the bonus."
//   · a job's labour = Σ each person's job-clock hours on it × their rate × that week's overtime factor × (1 + on-cost %)
//   · overtime factor = what the week's hours were really paid ÷ what they'd cost at the plain rate (1.0 with no overtime).
//     So in a week with overtime, every job hour that week costs a little more. (Ed to confirm: spread over the week, or
//     only the hours after the 38th.)
//   · a job with `materials` set gets cost = materials + labour (worked out here); a job with a plain `cost` keeps it
import { dayOf, hoursBetween, payWeekOf, round2 } from "./dates.js";
import { weekHours } from "./hours.js";
import { weekDaysOf } from "./weekdays.js";

/** That person's overtime factor for the pay week a day falls in. */
export function overtimeFactor({ person, day, timesheets, settings: s }) {
  const week = payWeekOf(day), days = weekDaysOf(week);
  const rows = timesheets.filter((t) => t.personId === person.id && t.to && days.includes(dayOf(t.from)));
  const w = weekHours({ rows, days, rate: person.rate, settings: s });
  const plain = w.hours * Number(person.rate || 0);
  return plain > 0 ? w.total / plain : 1;
}

/** Job-clock hours on a job by person: { wren: 8 }. */
export function jobClockHours(jobId, timesheets) {
  const out = {};
  for (const t of timesheets) if (t.jobId === jobId && t.to) out[t.personId] = round2((out[t.personId] || 0) + hoursBetween(t.from, t.to));
  return out;
}

/** → { labour, base, overtimeExtra, hours, byPerson: { id: { hours, base, labour } } } */
export function jobLabour({ job, timesheets, people, settings: s }) {
  const rows = timesheets.filter((t) => t.jobId === job.id && t.to);
  const byPerson = {};
  for (const t of rows) {
    const p = people[t.personId]; if (!p) continue;
    const h = hoursBetween(t.from, t.to), rate = Number(p.rate || 0), on = 1 + (s.labourOnCostPct || 0) / 100;
    const f = overtimeFactor({ person: p, day: dayOf(t.from), timesheets, settings: s });
    const b = (byPerson[t.personId] ||= { hours: 0, base: 0, labour: 0 });
    b.hours += h; b.base += h * rate * on; b.labour += h * rate * on * f;
  }
  if (!rows.length) for (const [id, h] of Object.entries(job.hoursByPerson || {})) { const rate = Number(people[id]?.rate || 0) * (1 + (s.labourOnCostPct || 0) / 100); byPerson[id] = { hours: h, base: h * rate, labour: h * rate }; }
  for (const b of Object.values(byPerson)) { b.hours = round2(b.hours); b.base = round2(b.base); b.labour = round2(b.labour); }
  const labour = round2(Object.values(byPerson).reduce((a, b) => a + b.labour, 0)), base = round2(Object.values(byPerson).reduce((a, b) => a + b.base, 0));
  return { labour, base, overtimeExtra: round2(labour - base), hours: round2(Object.values(byPerson).reduce((a, b) => a + b.hours, 0)), byPerson };
}

/** The job as the bonus rules should see it: cost worked out when it has `materials`; hours from the job clock when not given. */
export function withLabour(job, timesheets, people, s) {
  if (job.materials == null) return { job, labour: null };
  const lab = jobLabour({ job, timesheets, people, settings: s });
  const hoursByPerson = job.hoursByPerson && Object.keys(job.hoursByPerson).length ? job.hoursByPerson : jobClockHours(job.id, timesheets);
  return { job: { ...job, hoursByPerson, cost: round2(Number(job.materials) + lab.labour) }, labour: lab };
}

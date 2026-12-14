// Recalls ServiceTitan links to the original job (Cody, 14 Dec). Pure.
//   When the office hits Recall on a job, ServiceTitan makes a recall job that stores the original job's id (recallForId; warrantyId
//   on a warranty job). From 7 Dec recall jobs are tagged "Recall / Warranty". The hub reads that link and whether the recall fee
//   (settings.recallFee, $199) is on the recall job's invoice (recallFeeCharged).
//   · fee charged = the customer's issue: nothing comes off anyone's bonus (no cost, and the wait doesn't start again)
//   · no fee = our fault: the recall's cost = its timesheets × burden rate, at overtime for after-hours time (worked out exactly as
//     any job's labour, labour.js) → goes on the original job, so it cuts the bonus of everyone who earns on that job: whoever sold
//     it and whoever installed it. When it is done the 30-day wait starts again (recallRestartsWait, still open for Cody)
//   · while a recall job is open (not finished, or its invoice doesn't show yet whether the fee was charged) the original job's
//     bonus is frozen, as with a recall the office opens by hand (that way still works for a recall ServiceTitan didn't link)
//   · warranty jobs (warrantyId) don't count unless settings.warrantyRecallsCount (open for Cody; the manual says they don't)
//   · a recall or warranty job never earns a bonus of its own
import { round2 } from "./dates.js";
import { jobLabour } from "./labour.js";

/** Is this a recall or warranty job (it points back at an original job)? */
export const isRecallJob = (j) => j?.recallForId != null || j?.warrantyId != null;

/** The recall jobs ServiceTitan linked to a job (warranty ones only when warrantyRecallsCount is on). */
export const linkedRecalls = (job, jobs, s) =>
  jobs.filter((r) => r.id !== job.id && (r.recallForId === job.id || (Boolean(s.warrantyRecallsCount) && r.recallForId == null && r.warrantyId === job.id)));

/**
 * What a job's linked recalls do to its bonus.
 * → null (none linked) or { open, cost, fixedOn, reason, recalls: [{ jobId, number, warranty, open, charged, finishedOn, hours, cost, overtimeExtra, noBurdenRate, note }] }
 *   open = a recall still open (the bonus is frozen); cost = what goes on the original job; fixedOn = when the last one on us was done
 */
export function recallsOn(job, { jobs, timesheets = [], people = {}, settings: s }) {
  const linked = linkedRecalls(job, jobs, s); if (!linked.length) return null;
  const fee = `$${s.recallFee ?? 199}`;
  const recalls = linked.map((r) => {
    const base = { jobId: r.id, number: r.number, warranty: r.recallForId !== job.id, finishedOn: r.finishedOn ?? null };
    if (!r.finishedOn) return { ...base, open: true, charged: null, cost: 0, note: `Recall ${r.number} open — the bonus is frozen until it is finished` };
    if (r.recallFeeCharged == null) return { ...base, open: true, charged: null, cost: 0, note: `Recall ${r.number} finished — frozen until its invoice shows whether the ${fee} recall fee was charged` };
    if (r.recallFeeCharged) return { ...base, open: false, charged: true, cost: 0, note: `Recall ${r.number}: the ${fee} recall fee was charged, so it's the customer's issue — nothing comes off the bonus (Cody, 14 Dec)` };
    const lab = jobLabour({ job: r, timesheets, people, settings: s });
    return { ...base, open: false, charged: false, hours: lab.hours, cost: lab.labour, overtimeExtra: lab.overtimeExtra, noBurdenRate: lab.noBurdenRate,
      note: lab.hours > 0
        ? `Recall ${r.number}: no recall fee charged, so it's on us — ${lab.hours} h at burden rate${lab.overtimeExtra ? ", after-hours time at overtime" : ""} = $${lab.labour.toFixed(2)} goes on this job, for everyone who earns on it (Cody, 14 Dec)`
        : `Recall ${r.number}: no recall fee charged, but no time is clocked on it — nothing added. Check its timesheets` };
  });
  const open = recalls.filter((x) => x.open), ours = recalls.filter((x) => !x.open && x.charged === false);
  return { open: open.length > 0, cost: round2(ours.reduce((a, x) => a + x.cost, 0)), fixedOn: ours.map((x) => x.finishedOn).sort().at(-1) ?? null,
    reason: open.length ? open.map((x) => x.note).join("; ") : null, recalls };
}

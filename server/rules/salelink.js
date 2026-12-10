// Sale visit → install job. Pure. Cody (#20, 10 Dec): installs are booked from a SOLD estimate on the sales, service or
// maintenance job, as a NEW job in the install business unit — never added to the original job — so ServiceTitan links them
// through the opportunity: the install's createdFromEstimateId → that estimate's jobId is the sale job. Ampy Hub's Finance
// app pairs them the same way (Finance #458, "Sale Visit + Install = One Card"). Fallback: the nearest earlier job in the
// install's project. Recalls, warranty and cancelled jobs are never linked. The seller is the sold estimate's soldById, else
// the install's own Sold By. The money (and so the bonus) stays on the install job.

const notLinkable = (j) => !j || j.recallForId != null || j.warrantyId != null || /cancel/i.test(String(j.status || ""));

/**
 * The sale job an install came from. estimates = [{ id, jobId, jobNumber?, soldById?, soldOn? }], jobs = every job
 * ({ id, number, projectId?, createdOn? }). → { saleJobId, saleJobNumber, soldById, soldOn, via: "estimate" | "project" } or null
 */
export function saleLinkOf(job, { estimates = [], jobs = [] } = {}) {
  if (notLinkable(job)) return null;
  if (job.createdFromEstimateId != null) {
    const e = estimates.find((x) => String(x.id) === String(job.createdFromEstimateId));
    if (e?.jobId != null && String(e.jobId) !== String(job.id)) {
      const sale = jobs.find((j) => String(j.id) === String(e.jobId));
      return { saleJobId: String(e.jobId), saleJobNumber: sale?.number ?? e.jobNumber ?? null, soldById: e.soldById ?? job.soldById ?? null, soldOn: e.soldOn ?? null, via: "estimate" };
    }
  }
  if (job.projectId != null) {
    const earlier = jobs
      .filter((j) => String(j.id) !== String(job.id) && String(j.projectId) === String(job.projectId) && !notLinkable(j) && String(j.createdOn ?? "") < String(job.createdOn ?? ""))
      .sort((a, b) => String(b.createdOn ?? "").localeCompare(String(a.createdOn ?? "")))[0];
    if (earlier) return { saleJobId: String(earlier.id), saleJobNumber: earlier.number ?? null, soldById: job.soldById ?? null, soldOn: null, via: "project" };
  }
  return null;
}

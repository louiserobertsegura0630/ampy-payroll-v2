// Cody's email of 14 Dec 2026: recall time goes against the original job's bonus. ServiceTitan links a recall job to the original
// (recallForId; warrantyId on a warranty job). The $199 recall fee charged = the customer's issue: nothing comes off. Not charged = our
// fault: the recall's timesheets × burden rate (overtime for after-hours) go on the original job, so the seller AND the installers lose.
// Every expected answer is worked out by hand from the rule next to it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bonusBook } from "../server/rules/payrun.js";
import { isRecallJob, linkedRecalls } from "../server/rules/recalls.js";
import { DEFAULTS } from "../server/settings.js";

const S = DEFAULTS;
// Seller S sold job #4700 ($2,000 ex GST, cost $400); Q installed it (8 h). Finished and paid in full Thu 1 Oct → 30 days ends Sat 31 Oct
// → due Thu 5 Nov. Margin before bonus (2,000 − 400) ÷ 2,000 = 80%; after the full 10% it's 70% ≥ 65% → full jars: $100 each →
// $89.29 pay + $10.71 super.
const people = [{ id: "s", rank: "qualified", rate: 50, burdenRate: 70 }, { id: "q", rank: "qualified", rate: 50, burdenRate: 70 }];
const original = { id: "a", number: "#4700", trade: "Electrical", subtotal: 2000, cost: 400, soldById: "s", hoursByPerson: { q: 8 }, finishedOn: "2026-10-01", paidOn: "2026-10-01" };
const recall = (over = {}) => ({ id: "r", number: "#4790", trade: "Electrical", subtotal: 0, recallForId: "a", tags: ["Recall / Warranty"], finishedOn: "2026-11-17", recallFeeCharged: false, ...over });
// Q goes back on Tue 17 Nov from 6 pm to 9 pm: all of it outside the tech's 6 am – 6 pm span (Electrical 13.3) → overtime. Nothing
// else worked that week. First 2 h at 1.5×, the next 1 h at 2× → 3 h + 1 h + 1 h extra = 5 h × $70 burden = $350.
const evening = [{ personId: "q", jobId: "r", from: "2026-11-17T18:00", to: "2026-11-17T21:00" }];
const book = (jobs, timesheets = evening, s = S) => bonusBook({ jobs, people, reviews: [], memberships: [], bookings: [], timesheets, settings: s }).results;
const pays = (r) => r.lines.map((l) => [l.personId, l.kind, l.pay]);

test("Cody (14 Dec): a recall job points back at its original job; it never earns a bonus of its own", () => {
  assert.equal(isRecallJob(recall()), true);
  assert.equal(isRecallJob({ id: "w", warrantyId: "a" }), true);
  assert.equal(isRecallJob(original), false);
  assert.deepEqual(linkedRecalls(original, [original, recall()], S).map((j) => j.id), ["r"]);
  const res = book([original, recall()]);
  assert.equal("r" in res, false);
});

test("Cody (14 Dec): with no recall, the job pays full jars on Thu 5 Nov", () => {
  const r = book([original], []).a;
  assert.deepEqual([r.status, r.marginBefore, r.payDay, pays(r)], ["paid", 80, "2026-11-05", [["s", "sales", 89.29], ["q", "install", 89.29]]]);
});

// Not charged → $350 goes on the job: cost $750 → (2,000 − 750) ÷ 2,000 = 62.5% before bonus → (62.5 − 55) ÷ (10 + 10) = 37.5% of each
// jar = $37.50 → $33.48 pay. The seller loses as much as the installer. Done Tue 17 Nov → the 30 days start again → Thu 17 Dec.
test("Cody (14 Dec): $199 NOT charged — the recall's after-hours time at burden rate goes on the job, off the seller's AND the installer's bonus", () => {
  const r = book([original, recall()]).a;
  assert.deepEqual(r.recalls.map((x) => [x.number, x.charged, x.hours, x.cost, x.overtimeExtra]), [["#4790", false, 3, 350, 140]]);
  assert.deepEqual([r.working.costParts.recall, r.marginBefore, r.share, r.payDay], [350, 62.5, 0.375, "2026-12-17"]);
  assert.deepEqual(pays(r), [["s", "sales", 33.48], ["q", "install", 33.48]]);
});

// A daytime recall (10 am – 12 pm, inside the span) is plain time: 2 h × $70 = $140 → cost $540 → 73% before bonus → 90% → $90 → $80.36.
test("Cody (14 Dec): a recall inside normal hours costs plain time at the burden rate — overtime only for after-hours", () => {
  const r = book([original, recall()], [{ personId: "q", jobId: "r", from: "2026-11-17T10:00", to: "2026-11-17T12:00" }]).a;
  assert.deepEqual([r.recalls[0].cost, r.recalls[0].overtimeExtra, r.marginBefore, r.share], [140, 0, 73, 0.9]);
  assert.deepEqual(pays(r), [["s", "sales", 80.36], ["q", "install", 80.36]]);
});

test("Cody (14 Dec): $199 charged — the customer's issue, nothing comes off and the wait doesn't start again", () => {
  const r = book([original, recall({ recallFeeCharged: true })]).a;
  assert.deepEqual([r.recalls[0].charged, r.recalls[0].cost, r.status, r.payDay], [true, 0, "paid", "2026-11-05"]);
  assert.deepEqual(pays(r), [["s", "sales", 89.29], ["q", "install", 89.29]]);
});

test("Cody (14 Dec): two recalls — only the one with no fee costs the job", () => {
  const second = recall({ id: "r2", number: "#4791", recallFeeCharged: true });
  const r = book([original, recall(), second], [...evening, { personId: "q", jobId: "r2", from: "2026-11-19T10:00", to: "2026-11-19T12:00" }]).a;
  assert.deepEqual([r.working.costParts.recall, r.marginBefore], [350, 62.5]);
});

test("Cody (14 Dec): the bonus is frozen while the recall job is open, and until its invoice shows whether the fee was charged", () => {
  const open = book([original, recall({ finishedOn: null, recallFeeCharged: null })]).a;
  assert.deepEqual([open.status, open.lines.length, open.reason], ["held", 0, "Recall #4790 open — the bonus is frozen until it is finished"]);
  const noInvoice = book([original, recall({ recallFeeCharged: null })]).a;
  assert.deepEqual([noInvoice.status, noInvoice.reason], ["held", "Recall #4790 finished — frozen until its invoice shows whether the $199 recall fee was charged"]);
});

test("Cody (14 Dec): a recall with no fee but no time clocked adds nothing and is flagged to check", () => {
  const r = book([original, recall()], []).a;
  assert.equal(r.working.costParts.recall, undefined);
  assert.deepEqual(r.flags.map((f) => f.kind), ["recall-no-time"]);
});

// Warranty jobs (warrantyId): the manual says they don't count — kept until Cody confirms (warrantyRecallsCount).
test("Warranty jobs (open for Cody): don't count by default; with the setting on they count like a recall", () => {
  const w = recall({ recallForId: undefined, warrantyId: "a" });
  assert.deepEqual(pays(book([original, w]).a), [["s", "sales", 89.29], ["q", "install", 89.29]]);
  assert.deepEqual(pays(book([original, w], evening.map((t) => ({ ...t })), { ...S, warrantyRecallsCount: true }).a), [["s", "sales", 33.48], ["q", "install", 33.48]]);
});

// Cody's answers (10 Dec 2026) to the 8 open bonus and sign-off questions. Every expected answer is worked out by hand from
// the rule written next to it — never taken from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { targetFor, jobBonus } from "../server/rules/bonus.js";
import { bonusBook } from "../server/rules/payrun.js";
import { leaveLedger, leaveLines, leaveBalance, leavePayout } from "../server/rules/leave.js";
import { saleLinkOf } from "../server/rules/salelink.js";
import { allowedHours, topTechRate } from "../server/rules/labour.js";
import { DEFAULTS } from "../server/settings.js";

const S = DEFAULTS;

test("Cody #16 and #6: every membership job drops the target 2.5 points; finance drops it by half the plan's fee — 12-month 7% → 61.5, 6-month hybrid 1.75% → 64.125", () => {
  assert.equal(targetFor({ trade: "Electrical", membershipSold: true }, S).target, 62.5); // 65 − 2.5, no 2-a-week rule
  const f12 = targetFor({ trade: "Electrical", financePlan: "12-month" }, S);
  assert.deepEqual([f12.target, f12.floor, f12.drops[0].label, f12.drops[0].points], [61.5, 51.5, "Customer Finance (12-month no-interest, 7%)", 3.5]);
  assert.equal(targetFor({ trade: "Electrical", financePlan: "6-month-hybrid-1" }, S).target, 64.125); // 65 − 0.875
  assert.equal(targetFor({ trade: "Electrical", financePlan: "6-month-hybrid-2" }, S).target, 64.125);
  assert.equal(targetFor({ trade: "Electrical", financePlan: "12-month", membershipSold: true }, S).target, 59); // they stack: 65 − 3.5 − 2.5
});

test("Cody #6: a finance plan that isn't in Settings gets no drop and is flagged", () => {
  const job = { id: "f", number: "#4500", trade: "Electrical", subtotal: 2000, cost: 500, soldById: "q", hoursByPerson: { q: 4 }, finishedOn: "2026-10-30", paidOn: "2026-11-02", financePlan: "24-month" };
  const r = jobBonus(job, { q: { id: "q", rank: "qualified" } }, S, 0);
  assert.equal(r.target, 65);
  assert.ok(r.flags.some((f) => f.kind === "finance-plan-unknown"));
});

// Leaver L left Fri 20 Nov → pay week Thu 19 – Wed 25 Nov → final pay Thu 26 Nov; + 4 weekly pays → the last one is Thu 24 Dec.
// Two $2,000 jobs at 80% before bonus (full jars). L did all the install hours: install jar 5% × $2,000 = $100 → $89.29 + $10.71 super.
//   #4501 paid 2 Nov → + 30 days = Wed 2 Dec → due Thu 3 Dec (before 24 Dec) → paid.
//   #4502 paid 30 Nov → + 30 days = Wed 30 Dec → due Thu 31 Dec (after 24 Dec) → held for review.
test("Cody #7, his first idea (the \"4-weeks\" setting, not allowed — Kat 10 Dec): due by the 4th weekly pay after the final pay (24 Dec) → paid; due later (31 Dec) → held for review", () => {
  const job = (id, number, paidOn) => ({ id, number, trade: "Electrical", subtotal: 2000, cost: 400, soldById: "q", hoursByPerson: { l: 8 }, finishedOn: "2026-10-30", paidOn });
  const people = [{ id: "q", rank: "qualified" }, { id: "l", rank: "qualified", leftOn: "2026-11-20" }];
  const b = bonusBook({ jobs: [job("a", "#4501", "2026-11-02"), job("b", "#4502", "2026-11-30")], people, reviews: [], memberships: [], bookings: [], settings: { ...S, leaversEarn: "4-weeks" } });
  assert.deepEqual(b.due.filter((l) => l.personId === "l").map((l) => [l.jobNumber, l.kind, l.pay, l.payDay]), [["#4501", "install", 89.29, "2026-12-03"]]);
  assert.deepEqual(b.held.filter((h) => h.leaver).map((h) => [h.jobNumber, h.kind, h.pay, h.payDay, h.reason]), [["#4502", "install", 89.29, "2026-12-31", "Left on 2026-11-20 — due after 2026-12-24, the last pay leavers' bonuses go on (Cody #7): held for review"]]);
});

// Leaver R ($40/h) leaves Tue 1 Dec. Opening balance 26 Nov: 20 h annual. No full week since → nothing built up. Annual leave
// on Mon 30 Nov (7.6 h) → 12.4 h left. Payout 12.4 × $40 = $496 + 17.5% loading $86.80 = $582.80.
const LEAVER = { id: "r", employmentType: "full-time", leftOn: "2026-12-01", leaveOpening: { asAt: "2026-11-26", annual: 20, sick: 10 } };
const WEEK = { start: "2026-11-26", end: "2026-12-02", payDay: "2026-12-03" };
const MON_ANNUAL = [{ id: "a1", personId: "r", kind: "annual", from: "2026-11-30", to: "2026-11-30", state: "approved" }];

test("Cody #7: the final pay pays out the unused annual leave with loading — 12.4 h × $40 = $496 + $86.80", () => {
  const p = leavePayout({ person: LEAVER, week: WEEK, requests: MON_ANNUAL, rate: 40, settings: S });
  assert.deepEqual(p.lines.map((l) => [l.kind, l.hours, l.amount]), [["leave-payout", 12.4, 496], ["leave-payout-loading", 0, 86.8]]);
  assert.equal(p.amount, 582.8);
});

test("Cody #7: no loading when dismissed for misconduct under the Electrical Award (21.4(c)); the Clerks Award still pays it (32.3(b)); only the final pay week pays out", () => {
  const fired = { ...LEAVER, leftFor: "misconduct" };
  assert.equal(leavePayout({ person: fired, week: WEEK, requests: MON_ANNUAL, rate: 40, award: "electrical", settings: S }).amount, 496);
  assert.equal(leavePayout({ person: fired, week: WEEK, requests: MON_ANNUAL, rate: 40, award: "clerks", settings: S }).amount, 582.8);
  assert.equal(leavePayout({ person: LEAVER, week: { start: "2026-12-03", end: "2026-12-09", payDay: "2026-12-10" }, requests: MON_ANNUAL, rate: 40, settings: S }), null);
});

test("Cody #7: no opening balance → nothing worked out, flagged; a negative balance (2 h − 7.6 h approved) → no payout, flagged", () => {
  assert.deepEqual(leavePayout({ person: { ...LEAVER, leaveOpening: null }, week: WEEK, requests: [], rate: 40, settings: S }), { lines: [], hours: null, amount: 0, noOpening: true });
  const neg = leavePayout({ person: { ...LEAVER, leaveOpening: { asAt: "2026-11-26", annual: 2, sick: 0 } }, week: WEEK, requests: [{ ...MON_ANNUAL[0], payAnyway: true }], rate: 40, settings: S });
  assert.deepEqual([neg.lines.length, neg.hours, neg.negative], [0, -5.6, true]);
});

// Sick person ($40/h), opening 26 Nov: 3 h sick, 10 h annual. Sick Mon 30 Nov and Tue 1 Dec (7.6 h each), both with certificates.
//   Mon: 3 h sick ($120); the other 4.6 h from annual leave ($184 + 17.5% $32.20).
//   Tue: no sick left; 10 − 4.6 = 5.4 h annual ($216 + $37.80); the last 2.2 h unpaid sick leave.
//   Total $590. Balances after: annual 0, sick 0.
const SICK = { id: "s", employmentType: "full-time", leaveOpening: { asAt: "2026-11-26", annual: 10, sick: 3 } };
const YES = { given: true, at: "2026-11-30T07:05", by: "s" }; // Kat (10 Dec): annual leave only with the person's consent on the request
const SICK_DAYS = [{ id: "k1", personId: "s", kind: "sick", from: "2026-11-30", to: "2026-11-30", state: "approved", annualConsent: YES }, { id: "k2", personId: "s", kind: "sick", from: "2026-12-01", to: "2026-12-01", state: "approved", annualConsent: YES }];
const weekDays = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"];

test("Cody #21: sick leave runs out → annual leave (with loading, the box ticked) → unpaid: Mon 3 h sick + 4.6 h annual; Tue 5.4 h annual + 2.2 h unpaid = $590", () => {
  const ledger = leaveLedger({ person: SICK, requests: SICK_DAYS, settings: S });
  assert.deepEqual(ledger.fromAnnual, { "k1:2026-11-30": 4.6, "k2:2026-12-01": 5.4 });
  const lv = leaveLines({ requests: SICK_DAYS, weekDays, rate: 40, certs: ["2026-11-30", "2026-12-01"], ledger: ledger.paid, fromAnnual: ledger.fromAnnual, settings: S });
  assert.deepEqual(lv.lines.map((l) => [l.kind, l.leaveKind, l.hours, l.amount]), [
    ["leave", "sick", 3, 120], ["leave", "annual", 4.6, 184], ["leave-loading", undefined, 0, 32.2],
    ["leave", "annual", 5.4, 216], ["leave-loading", undefined, 0, 37.8], ["leave", "unpaid-sick", 2.2, 0]]);
  assert.equal(lv.total, 590);
  assert.deepEqual(lv.countByDay, { "2026-11-30": 7.6, "2026-12-01": 5.4 }); // counts toward the 38
  const bal = leaveBalance({ person: SICK, requests: SICK_DAYS, today: "2026-12-02", settings: S });
  assert.deepEqual([bal.annual, bal.sick], [0, 0]);
});

test("Cody #21: with sickRunsOut \"unpaid\" (Kat's #10 way) the same days pay only the 3 h of sick leave ($120)", () => {
  const s = { ...S, sickRunsOut: "unpaid" };
  const ledger = leaveLedger({ person: SICK, requests: SICK_DAYS, settings: s });
  const lv = leaveLines({ requests: SICK_DAYS, weekDays, rate: 40, certs: ["2026-11-30", "2026-12-01"], ledger: ledger.paid, fromAnnual: ledger.fromAnnual, settings: s });
  assert.equal(lv.total, 120);
});

// Cody #20: the install is a new job made from a sold estimate on the sale job; the estimate's jobId is the sale job.
test("Cody #20: an install made from a sold estimate links to the sale job; the seller is the estimate's", () => {
  const install = { id: "i1", number: "#4600", createdFromEstimateId: "e1" };
  const link = saleLinkOf(install, { estimates: [{ id: "e1", jobId: "s1", soldById: "wren", soldOn: "2026-11-02" }], jobs: [{ id: "s1", number: "#4590" }, install] });
  assert.deepEqual(link, { saleJobId: "s1", saleJobNumber: "#4590", soldById: "wren", soldOn: "2026-11-02", via: "estimate" });
});

test("Cody #20: no estimate link → the nearest earlier job in the same project (a recall is skipped); recalls and unlinked jobs → none", () => {
  const install = { id: "i2", number: "#4601", projectId: "p1", createdOn: "2026-11-10", soldById: "jo" };
  const jobs = [{ id: "x", number: "#4589", projectId: "p1", createdOn: "2026-10-01" }, { id: "s2", number: "#4591", projectId: "p1", createdOn: "2026-11-01" }, { id: "r", number: "#4595", projectId: "p1", createdOn: "2026-11-05", recallForId: "s2" }, install];
  assert.deepEqual(saleLinkOf(install, { jobs }), { saleJobId: "s2", saleJobNumber: "#4591", soldById: "jo", soldOn: null, via: "project" });
  assert.equal(saleLinkOf({ id: "i3", recallForId: "s2", createdFromEstimateId: "e1" }, { estimates: [{ id: "e1", jobId: "s1" }] }), null);
  assert.equal(saleLinkOf({ id: "i4" }, { jobs }), null);
});

// $2,000 install at 80% before bonus → full jars. Sale jar 5% × $2,000 = $100 → $89.29 to the seller on the estimate.
test("Cody #20: in the bonus book, an install with no Sold By of its own takes the seller from the estimate it was made from", () => {
  const install = { id: "i1", number: "#4600", trade: "Electrical", subtotal: 2000, cost: 400, hoursByPerson: { jo: 4 }, finishedOn: "2026-10-30", paidOn: "2026-11-02", createdFromEstimateId: "e1" };
  const people = [{ id: "wren", rank: "qualified" }, { id: "jo", rank: "qualified" }];
  const b = bonusBook({ jobs: [install], people, reviews: [], memberships: [], bookings: [], estimates: [{ id: "e1", jobId: "s1", soldById: "wren" }], settings: S });
  assert.deepEqual(b.due.filter((l) => l.kind === "sales").map((l) => [l.personId, l.pay]), [["wren", 89.29]]);
  assert.equal(b.results.i1.saleLink.via, "estimate");
});

// Cody #19 (10 Dec): option A. Top tech $100/h. A 10 h job: $80/h (20% less) → 10 × 1.2 = 12 h; $90/h (10% less) → 10 × 1.1 = 11 h;
// $100/h → 10 h. Option B ("same-cost") would give $80/h 10 × 100 ÷ 80 = 12.5 h.
test("Cody #19: time allowance, option A — paid 20% less → 12 h on a 10 h job (B would be 12.5 h); 10% less → 11 h; the top tech → 10 h", () => {
  assert.equal(allowedHours(10, 80, 100, S), 12);
  assert.equal(allowedHours(10, 90, 100, S), 11);
  assert.equal(allowedHours(10, 100, 100, S), 10);
  assert.equal(allowedHours(10, 80, 100, { ...S, timeAllowance: "same-cost" }), 12.5);
  assert.equal(allowedHours(10, 0, 100, S), 10); // no pay rate → the sold hours
});

test("Cody #19: the top-paid tech is the highest rate among techs still here — not the office, the owner, contractors or leavers", () => {
  const people = [{ id: "a", rate: 55 }, { id: "b", rate: 62 }, { id: "o", rate: 70, isOffice: true }, { id: "c", rate: 90, employmentType: "contractor" }, { id: "l", rate: 80, leftOn: "2026-11-20" }, { id: "x", isOwner: true, rate: 100 }];
  assert.equal(topTechRate(people, S), 62);
  assert.equal(topTechRate(people, { ...S, timeAllowanceTopRate: 75 }), 75);
});

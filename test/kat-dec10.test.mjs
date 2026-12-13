// Kat's answers of 10 Dec 2026: leavers' bonuses go in the final pay (final pay within 7 days of leaving, Fair Work), sick leave
// only comes from annual leave with the person's ticked consent, and no super on unused annual leave paid out on termination.
// Every expected answer is worked out by hand from the rule written next to it — never taken from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bonusBook } from "../server/rules/payrun.js";
import { leaveLedger, leaveLines, leaveBalance } from "../server/rules/leave.js";
import { DEFAULTS } from "../server/settings.js";

const S = DEFAULTS;

// Leaver L left Fri 20 Nov → pay week Thu 19 – Wed 25 Nov → final pay Thu 26 Nov. Each job $2,000 at $400 cost = 80% before bonus
// (full jars); L did all the install hours: install jar 5% × $2,000 = $100 → $89.29 + $10.71 super. A bonus is due on the first
// Thursday on or after (later of finished, paid in full) + 30 days.
//   #4500 finished and paid 1 Oct → 31 Oct → due Thu 5 Nov (before the final pay) → paid as normal on 5 Nov.
//   #4501 finished 30 Oct, paid 2 Nov → due Thu 3 Dec (after the final pay), but earned on 2 Nov, before Wed 25 Nov → brought
//         forward to Thu 26 Nov.
//   #4502 finished 30 Oct, paid 30 Nov → due Thu 31 Dec; earned after Wed 25 Nov → held for review.
//   #4503 finished 30 Oct, not paid yet → held (as for everyone) and marked as a leaver's, for review.
test("Kat (10 Dec, setting \"final-pay\"): a leaver's earned bonuses go in the final pay — due before it: as normal; earned by the end of the final pay week: brought forward; not earned yet: held for review", () => {
  const job = (id, number, finishedOn, paidOn) => ({ id, number, trade: "Electrical", subtotal: 2000, cost: 400, soldById: "q", hoursByPerson: { l: 8 }, finishedOn, paidOn });
  const people = [{ id: "q", rank: "qualified" }, { id: "l", rank: "qualified", leftOn: "2026-11-20" }];
  const jobs = [job("a", "#4500", "2026-10-01", "2026-10-01"), job("b", "#4501", "2026-10-30", "2026-11-02"), job("c", "#4502", "2026-10-30", "2026-11-30"), job("d", "#4503", "2026-10-30", null)];
  const b = bonusBook({ jobs, people, reviews: [], memberships: [], bookings: [], settings: { ...S, leaversEarn: "final-pay" } }); // the 10 Dec rule, kept as a setting (replaced by "as-due" on 14 Dec)
  assert.deepEqual(b.due.filter((l) => l.personId === "l").map((l) => [l.jobNumber, l.pay, l.payDay, l.broughtForward ?? null]), [
    ["#4500", 89.29, "2026-11-05", null],
    ["#4501", 89.29, "2026-11-26", "2026-12-03"],
  ]);
  assert.deepEqual(b.held.filter((h) => h.leaver && h.personId === "l").map((h) => [h.jobNumber, h.payDay ?? null, h.reason]).sort((x, y) => x[0].localeCompare(y[0])), [
    ["#4502", "2026-12-31", "Left on 2026-11-20 — not earned by the final pay (job finished and paid in full after 2026-11-25): held for review"],
    ["#4503", null, "Waiting — not paid in full yet (deposits don't count) — left on 2026-11-20: held for review"],
  ]);
  // the seller, who stays, is paid as normal: #4500, #4501 and #4502 as they come due
  assert.deepEqual(b.due.filter((l) => l.personId === "q").map((l) => [l.jobNumber, l.payDay]), [["#4500", "2026-11-05"], ["#4501", "2026-12-03"], ["#4502", "2026-12-31"]]);
});

// Sick person ($40/h), opening 26 Nov: 3 h sick, 10 h annual. Sick Mon 30 Nov and Tue 1 Dec (7.6 h each), with certificates, and the
// consent box NOT ticked. Mon: 3 h sick ($120), 4.6 h unpaid. Tue: 7.6 h unpaid. Annual leave could have covered 4.6 h and 7.6 h.
const SICK = { id: "s", employmentType: "full-time", leaveOpening: { asAt: "2026-11-26", annual: 10, sick: 3 } };
const NO = { given: false, at: "2026-11-30T07:05", by: "s" };
const DAYS = [{ id: "k1", personId: "s", kind: "sick", from: "2026-11-30", to: "2026-11-30", state: "approved", annualConsent: NO }, { id: "k2", personId: "s", kind: "sick", from: "2026-12-01", to: "2026-12-01", state: "approved", annualConsent: NO }];
const weekDays = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"];

test("Kat (10 Dec): no consent ticked → no annual leave used: Mon 3 h sick ($120) + 4.6 h unpaid; Tue 7.6 h unpaid; annual leave stays 10 h", () => {
  const ledger = leaveLedger({ person: SICK, requests: DAYS, settings: S });
  assert.deepEqual(ledger.fromAnnual, {});
  assert.deepEqual(ledger.noConsent, { "k1:2026-11-30": 4.6, "k2:2026-12-01": 7.6 });
  const lv = leaveLines({ requests: DAYS, weekDays, rate: 40, certs: ["2026-11-30", "2026-12-01"], ledger: ledger.paid, fromAnnual: ledger.fromAnnual, noConsent: ledger.noConsent, settings: S });
  assert.deepEqual(lv.lines.map((l) => [l.leaveKind, l.hours, l.amount, l.noConsent ?? null]), [["sick", 3, 120, null], ["unpaid-sick", 4.6, 0, 4.6], ["unpaid-sick", 7.6, 0, 7.6]]);
  assert.equal(lv.total, 120);
  const bal = leaveBalance({ person: SICK, requests: DAYS, today: "2026-12-02", settings: S });
  assert.deepEqual([bal.annual, bal.sick], [10, 0]);
});

test("Kat (10 Dec): the consent ticked → the annual leave line carries it (who, when), so Kat sees why annual leave was paid", () => {
  const yes = DAYS.map((r) => ({ ...r, annualConsent: { given: true, at: "2026-11-30T07:05", by: "s" } }));
  const ledger = leaveLedger({ person: SICK, requests: yes, settings: S });
  const lv = leaveLines({ requests: yes, weekDays, rate: 40, certs: ["2026-11-30", "2026-12-01"], ledger: ledger.paid, fromAnnual: ledger.fromAnnual, noConsent: ledger.noConsent, settings: S });
  assert.deepEqual(lv.lines.filter((l) => l.fromSick && l.kind === "leave").map((l) => [l.day, l.hours, l.consent.at]), [["2026-11-30", 4.6, "2026-11-30T07:05"], ["2026-12-01", 5.4, "2026-11-30T07:05"]]);
  assert.equal(lv.total, 590); // 120 + 184 + 32.20 + 216 + 37.80, as in Cody #21
});

test("Kat (10 Dec): with the consent rule off (sickAnnualNeedsConsent false) annual leave is used as before", () => {
  const ledger = leaveLedger({ person: SICK, requests: DAYS, settings: { ...S, sickAnnualNeedsConsent: false } });
  assert.deepEqual(ledger.fromAnnual, { "k1:2026-11-30": 4.6, "k2:2026-12-01": 5.4 });
});

// Kat's second email of 14 Dec 2026: a former employee (after their final pay) no longer appears in the weekly Xero pay run — their
// bonuses are listed separately, the owner approves them and Kat pays them through Xero on their own. And the recall question she
// passed to Cody, kept as a setting until he answers. Every expected answer is worked out by hand from the rule next to it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bonusBook, isFormer } from "../server/rules/payrun.js";
import { DEFAULTS } from "../server/settings.js";

const S = DEFAULTS;

// Leaver L left Fri 20 Nov → final pay Thu 26 Nov. A former employee from the next pay day on, and only while the setting is on.
test("Kat (14 Dec): someone is a former employee once their final pay day has passed", () => {
  const l = { id: "l", leftOn: "2026-11-20" };
  assert.equal(isFormer(l, "2026-11-26", S), false); // the final pay itself
  assert.equal(isFormer(l, "2026-12-03", S), true);
  assert.equal(isFormer(l, "2026-12-03", { ...S, formerBonusesSeparate: false }), false);
  assert.equal(isFormer({ id: "q" }, "2026-12-03", S), false);
});

// Two jobs, both finished and paid in full on Thu 1 Oct, each with a recall that was fixed later. Due = first Thursday on or after
// the end of the 30-day wait.
//   Fixed Tue 20 Oct.  Restart (today):  20 Oct + 30 = Thu 19 Nov.    Hold only: 1 Oct + 30 = Sat 31 Oct (the fix came first) → Thu 5 Nov.
//   Fixed Tue 10 Nov.  Restart (today):  10 Nov + 30 = Thu 10 Dec.    Hold only: the fix comes after Sat 31 Oct → Tue 10 Nov → Thu 12 Nov.
test("Recall during the review (open for Cody): the wait starts again from the fix, or it only stays on hold until the fix", () => {
  const job = (id, number, recallReleasedOn) => ({ id, number, trade: "Electrical", subtotal: 2000, cost: 400, soldById: "q", hoursByPerson: { q: 8 }, finishedOn: "2026-10-01", paidOn: "2026-10-01", recallReleasedOn });
  const people = [{ id: "q", rank: "qualified" }];
  const jobs = [job("a", "#4600", "2026-10-20"), job("b", "#4601", "2026-11-10")];
  const days = (s) => bonusBook({ jobs, people, reviews: [], memberships: [], bookings: [], settings: s }).results;
  assert.equal(S.recallRestartsWait, true);
  assert.deepEqual([days(S).a.payDay, days(S).b.payDay], ["2026-11-19", "2026-12-10"]);
  const hold = days({ ...S, recallRestartsWait: false });
  assert.deepEqual([hold.a.payDay, hold.b.payDay], ["2026-11-05", "2026-11-12"]);
});

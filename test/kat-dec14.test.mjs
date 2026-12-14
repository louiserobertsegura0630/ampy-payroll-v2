// Kat's answer of 14 Dec 2026 (checked against the Electrical Award, clause 17.6), with Louise's 14 Dec answers: a leaver's bonuses
// are never cancelled. Those finalised and due by the final pay go in it; the rest keep going through the normal 30-day wait and
// checks and are paid in the normal weekly pay run once they clear. Wages owed are due by the end of the next business day.
// Every expected answer is worked out by hand from the rule written next to it — never taken from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { bonusBook } from "../server/rules/payrun.js";
import { nextBusinessDay } from "../server/rules/bonus.js";
import { DEFAULTS } from "../server/settings.js";

const S = DEFAULTS;

// Same jobs as the 10 Dec test. Leaver L left Fri 20 Nov → final pay Thu 26 Nov. Each job $2,000 at $400 cost (full jars); L did
// all the install hours: install jar $100 → $89.29 + $10.71 super. Due = first Thursday on or after (later of finished, paid) + 30 days.
//   #4500 finished and paid 1 Oct → due Thu 5 Nov (before the final pay) → paid 5 Nov, as normal.
//   #4501 finished 30 Oct, paid 2 Nov → due Thu 3 Dec → NOT brought forward: paid 3 Dec in the normal weekly pay run.
//   #4502 finished 30 Oct, paid 30 Nov → due Thu 31 Dec → paid 31 Dec in the normal weekly pay run (not held, not cancelled).
//   #4503 finished 30 Oct, not paid yet → held as for everyone, and stays open (on the former employees' list until paid — Kat's
//         second email, 14 Dec).
test("Kat (14 Dec): a leaver's bonuses are never cancelled — due by the final pay: in it; due later: paid as they come due; not paid yet: held and stays open", () => {
  const job = (id, number, finishedOn, paidOn) => ({ id, number, trade: "Electrical", subtotal: 2000, cost: 400, soldById: "q", hoursByPerson: { l: 8 }, finishedOn, paidOn });
  const people = [{ id: "q", rank: "qualified" }, { id: "l", rank: "qualified", leftOn: "2026-11-20" }];
  const jobs = [job("a", "#4500", "2026-10-01", "2026-10-01"), job("b", "#4501", "2026-10-30", "2026-11-02"), job("c", "#4502", "2026-10-30", "2026-11-30"), job("d", "#4503", "2026-10-30", null)];
  const b = bonusBook({ jobs, people, reviews: [], memberships: [], bookings: [], settings: S });
  assert.equal(S.leaversEarn, "as-due");
  assert.deepEqual(b.due.filter((l) => l.personId === "l").map((l) => [l.jobNumber, l.pay, l.payDay, l.broughtForward ?? null, l.afterLeaving ?? false]), [
    ["#4500", 89.29, "2026-11-05", null, false],
    ["#4501", 89.29, "2026-12-03", null, true],
    ["#4502", 89.29, "2026-12-31", null, true],
  ]);
  assert.deepEqual(b.held.filter((h) => h.leaver && h.personId === "l").map((h) => [h.jobNumber, h.staysOpen, h.reason]), [
    ["#4503", true, "Waiting — not paid in full yet (deposits don't count) — left on 2026-11-20: stays open, kept on the former employees' list until it is paid (Kat, 14 Dec)"],
  ]);
  // the seller, who stays, is paid as normal
  assert.deepEqual(b.due.filter((l) => l.personId === "q").map((l) => [l.jobNumber, l.payDay]), [["#4500", "2026-11-05"], ["#4501", "2026-12-03"], ["#4502", "2026-12-31"]]);
});

// Next business day after leaving (Electrical Award 17.6): Fri 20 Nov → Mon 23 Nov; Wed 2 Dec → Thu 3 Dec;
// Thu 24 Dec → Fri 25 Dec is Christmas (public holiday), Sat, Sun, Mon 28 Dec is a public holiday → Tue 29 Dec.
test("Electrical Award 17.6: the next business day skips weekends and public holidays", () => {
  assert.equal(nextBusinessDay("2026-11-20", S), "2026-11-23");
  assert.equal(nextBusinessDay("2026-12-02", S), "2026-12-03");
  assert.equal(nextBusinessDay("2026-12-24", S), "2026-12-29");
});

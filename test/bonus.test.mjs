// Bonus rules — answers written by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { jobBonus, withSuper, installShares, splitCents, reviewLines, bookingLine } from "../server/rules/bonus.js";
import { applySignOff, signOffState } from "../server/rules/signoff.js";
import { taxEstimate } from "../server/rules/tax.js";
import { DEFAULTS as S } from "../server/settings.js";

const PEOPLE = { wren: { rank: "qualified" }, jo: { rank: "apprentice3" }, dirk: { rank: "qualified", noCommission: true } };

test("a bonus includes super: $1,000 pot = $892.86 pay + $107.14 super", () => {
  assert.deepEqual(withSuper(1000, S), { pot: 1000, pay: 892.86, superAmount: 107.14 });
});

test("install split by counted hours: 6 h qualified + 2.5 h apprentice (60%) = 6 : 1.5 → 80% / 20%; a no-commission person's hours drop out", () => {
  assert.deepEqual(installShares({ wren: 6, jo: 2.5 }, PEOPLE, S), { wren: 0.8, jo: 0.2 });
  assert.deepEqual(installShares({ wren: 6, dirk: 10 }, PEOPLE, S), { wren: 1 });
  assert.deepEqual(splitCents(124.95, { wren: 0.8, jo: 0.2 }), { wren: 99.96, jo: 24.99 });
});

test("full bonus: $4,250 Electrical, cost $1,000 → 66.47% after bonus ≥ 65% → sales $189.73 + install $189.73, due Thu 3 Dec (paid 2 Nov + 30 days)", () => {
  const r = jobBonus({ id: "j", trade: "Electrical", subtotal: 4250, cost: 1000, soldById: "wren", hoursByPerson: { wren: 16.1 }, finishedOn: "2026-10-30", paidOn: "2026-11-02" }, PEOPLE, S);
  assert.equal(r.status, "paid"); assert.equal(r.margin, 66.47); assert.equal(r.payDay, "2026-12-03");
  assert.deepEqual(r.lines.map((l) => [l.personId, l.kind, l.pay, l.superAmount]), [["wren", "sales", 189.73, 22.77], ["wren", "install", 189.73, 22.77]]);
});

test("part bonus: $3,000 Electrical, cost $800 → 63.33% after bonus, 1.67 under 65 → 83.3% of the bonus; install 80/20", () => {
  const r = jobBonus({ id: "j", trade: "Electrical", subtotal: 3000, cost: 800, soldById: "wren", hoursByPerson: { wren: 6, jo: 2.5 }, finishedOn: "2026-10-29", paidOn: "2026-11-03" }, PEOPLE, S);
  assert.equal(r.status, "part"); assert.equal(r.margin, 63.33); assert.equal(r.share, 0.833);
  assert.deepEqual(r.lines.map((l) => [l.personId, l.kind, l.pot, l.pay, l.superAmount]), [["wren", "sales", 124.95, 111.56, 13.39], ["wren", "install", 99.96, 89.25, 10.71], ["jo", "install", 24.99, 22.31, 2.68]]);
});

test("HVAC target is 50%: $3,600 at cost $1,500 → 48.33% → 83.3% part bonus; under the floor → nothing, listed as missed", () => {
  const r = jobBonus({ id: "j", trade: "HVAC", subtotal: 3600, cost: 1500, soldById: "sam", hoursByPerson: { sam: 20 }, finishedOn: "2026-11-01", paidOn: "2026-11-03" }, { sam: { rank: "qualified" } }, S);
  assert.equal(r.status, "part"); assert.deepEqual(r.lines.map((l) => l.pay), [133.88, 133.88]);
  const m = jobBonus({ id: "j", trade: "HVAC", subtotal: 3600, cost: 2000, soldById: "sam", hoursByPerson: { sam: 20 }, finishedOn: "2026-11-01", paidOn: "2026-11-03" }, { sam: { rank: "qualified" } }, S);
  assert.equal(m.status, "missed"); assert.equal(m.margin, 34.44); assert.equal(m.lines.length, 0); assert.equal(m.missed.length, 2);
});

test("minimums and holds: $900 job → no sales pot (install $40.18 still pays); not paid → held; not finished → held", () => {
  const r = jobBonus({ id: "j", trade: "Electrical", subtotal: 900, cost: 200, soldById: "tilly", hoursByPerson: { tilly: 3 }, finishedOn: "2026-10-28", paidOn: "2026-11-03" }, { tilly: { rank: "qualified" } }, S);
  assert.deepEqual(r.lines.map((l) => [l.kind, l.pay]), [["install", 40.18]]);
  assert.equal(r.missed[0].reason, "Subtotal under the $1000 sales minimum");
  assert.equal(jobBonus({ id: "j", trade: "Electrical", subtotal: 1800, cost: 300, soldById: "tilly", hoursByPerson: { tilly: 9 }, finishedOn: "2026-11-28", paidOn: null }, { tilly: { rank: "qualified" } }, S).status, "held");
  assert.equal(jobBonus({ id: "j", trade: "Electrical", subtotal: 1800, cost: 300, soldById: "tilly", hoursByPerson: {}, finishedOn: null, paidOn: "2026-11-28" }, {}, S).reason, "Not finished yet");
});

test("a recall's cost counts: $3,000 at cost $800 passes alone, with a $400 recall it drops to 50% → under the floor", () => {
  const r = jobBonus({ id: "j", trade: "Electrical", subtotal: 3000, cost: 800, recallCost: 400, soldById: "wren", hoursByPerson: { wren: 6 }, finishedOn: "2026-10-29", paidOn: "2026-11-03" }, PEOPLE, S);
  assert.equal(r.margin, 50); assert.equal(r.status, "missed");
});

test("reviews: 5 stars pays $26.79 to the lead tech (+ office share); 4 stars nothing; a booking pays $4.46 only if the tech arrived", () => {
  assert.deepEqual(reviewLines({ id: "r", stars: 5, leadTechId: "wren", officeId: "alex", state: "approved" }, S).map((l) => [l.personId, l.pay, l.superAmount]), [["wren", 26.79, 3.21], ["alex", 26.79, 3.21]]);
  assert.deepEqual(reviewLines({ id: "r", stars: 4, leadTechId: "wren", state: "approved" }, S), []);
  assert.equal(bookingLine({ bookedById: "alex", techArrived: true }, S).pay, 4.46);
  assert.equal(bookingLine({ bookedById: "alex", techArrived: false }, S), null);
});

test("sign-off: a challenged line is held, the rest pays; not answered rolls bonuses but pays hours and money back", () => {
  const lines = [{ ref: "a", kind: "sales" }, { ref: "b", kind: "install" }, { ref: "c", kind: "reimbursement" }];
  const ch = applySignOff(lines, "challenged", ["a"]); assert.deepEqual([ch.paid.length, ch.held.length, ch.rolled.length], [2, 1, 0]);
  const na = applySignOff(lines, "not-answered"); assert.deepEqual([na.paid.map((l) => l.ref), na.rolled.map((l) => l.ref)], [["c"], ["a", "b"]]);
  const week = { start: "2026-11-26", end: "2026-12-02", payDay: "2026-12-03" };
  assert.equal(signOffState(null, week, "2026-12-02T14:00", S), "not-yet");
  assert.equal(signOffState(null, week, "2026-12-02T18:00", S), "open");
  assert.equal(signOffState(null, week, "2026-12-03T08:00", S), "not-answered");
  assert.equal(signOffState({ state: "accepted" }, week, "2026-12-03T09:00", S), "accepted");
});

test("tax estimate from the placeholder brackets: $2,880.60 → $823.82", () => {
  assert.equal(taxEstimate(2880.6, S), 823.82);
  assert.equal(taxEstimate(300, S), 0);
});

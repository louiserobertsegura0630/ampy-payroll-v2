// Bonus rules — answers written by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { jobBonus, withSuper, installShares, splitCents, reviewLines, bookingLine, bookingLines, isNewSalesJob, isLegacyJob, targetFor } from "../server/rules/bonus.js";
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

test("minimums and holds: a $900 job earns no sale AND no install bonus ($1,000 minimum for both jars); not paid → held; not finished → held", () => {
  const r = jobBonus({ id: "j", trade: "Electrical", subtotal: 900, cost: 200, soldById: "tilly", hoursByPerson: { tilly: 3 }, finishedOn: "2026-10-28", paidOn: "2026-11-03" }, { tilly: { rank: "qualified" } }, S);
  assert.equal(r.lines.length, 0); assert.equal(r.missed[0].reason, "Job under the $1000 minimum (before GST)");
  assert.equal(jobBonus({ id: "j", trade: "Electrical", subtotal: 1800, cost: 300, soldById: "tilly", hoursByPerson: { tilly: 9 }, finishedOn: "2026-11-28", paidOn: null }, { tilly: { rank: "qualified" } }, S).status, "held");
  assert.equal(jobBonus({ id: "j", trade: "Electrical", subtotal: 1800, cost: 300, soldById: "tilly", hoursByPerson: {}, finishedOn: null, paidOn: "2026-11-28" }, {}, S).reason, "Not finished yet");
});

test("meeting notes: sliding scale on a $10,000 job — profit 65% → $500, 64% → $450, 62% → $350, 60% → $250, 55% → $0", () => {
  const jar = (m) => jobBonus({ id: "j", trade: "Electrical", subtotal: 10000, cost: 10000 - 1000 - m * 100, soldById: "wren", hoursByPerson: { wren: 8 }, finishedOn: "2026-12-03", paidOn: "2026-12-03" }, PEOPLE, S).lines.find((l) => l.kind === "sales")?.pot ?? 0;
  assert.deepEqual([65, 64, 62, 60, 55].map(jar), [500, 450, 350, 250, 0]);
});

test("owner never, contractor no super, membership −2.5, old jobs, recall frozen", () => {
  const people = { owner: { isOwner: true, rank: "qualified" }, wren: { rank: "qualified" }, kit: { rank: "qualified", employmentType: "contractor" } };
  const job = { id: "j", number: "#4200", trade: "Electrical", subtotal: 2000, cost: 400, finishedOn: "2026-10-30", paidOn: "2026-11-02" };
  const own = jobBonus({ ...job, soldById: "owner", hoursByPerson: { owner: 4, wren: 4 } }, people, S);
  assert.deepEqual(own.lines.map((l) => [l.personId, l.kind, l.pot]), [["wren", "install", 100]]);
  assert.deepEqual(withSuper(100, S, people.kit), { pot: 100, pay: 100, superAmount: 0 });
  assert.deepEqual(targetFor({ trade: "Electrical", membershipSold: true }, S), { target: 62.5, floor: 52.5 });
  assert.equal(isLegacyJob("#1999", S), true); assert.equal(isLegacyJob("#2000", S), false); assert.equal(isLegacyJob("1767A", S), true);
  assert.equal(jobBonus({ ...job, soldById: "wren", hoursByPerson: { wren: 4 }, recallOpen: true }, people, S).reason, "Recall open — frozen until an admin releases it");
});

test("CSR bookings: new sales jobs only, once per job, owner never", () => {
  assert.equal(isNewSalesJob("Electrical Sales"), true); assert.equal(isNewSalesJob("Electrical Install"), false); assert.equal(isNewSalesJob("HVAC Maintenance"), false); assert.equal(isNewSalesJob("Electrical Sales (Free)"), false); assert.equal(isNewSalesJob("Electrical Service"), false);
  const lines = bookingLines([{ id: 1, bookedById: "alex", jobNumber: "#1", jobType: "Electrical Sales", techArrived: true }, { id: 2, bookedById: "alex", jobNumber: "#1", jobType: "Electrical Sales", techArrived: true }, { id: 3, bookedById: "owner", jobNumber: "#2", jobType: "Electrical Sales", techArrived: true }], S, { alex: {}, owner: { isOwner: true } });
  assert.deepEqual(lines.map((l) => [l.personId, l.jobNumber, l.pay]), [["alex", "#1", 4.46]]);
});

test("a recall's cost counts: $3,000 at cost $800 passes alone, with a $400 recall it drops to 50% → under the floor", () => {
  const r = jobBonus({ id: "j", trade: "Electrical", subtotal: 3000, cost: 800, recallCost: 400, soldById: "wren", hoursByPerson: { wren: 6 }, finishedOn: "2026-10-29", paidOn: "2026-11-03" }, PEOPLE, S);
  assert.equal(r.margin, 50); assert.equal(r.status, "missed");
});

test("reviews: 5 stars pays $26.79 to the lead tech (+ office share); 4 stars nothing; a booking pays $4.46 only if the tech arrived", () => {
  assert.deepEqual(reviewLines({ id: "r", stars: 5, leadTechId: "wren", officeId: "alex", state: "approved" }, S).map((l) => [l.personId, l.pay, l.superAmount]), [["wren", 26.79, 3.21], ["alex", 26.79, 3.21]]);
  assert.deepEqual(reviewLines({ id: "r", stars: 4, leadTechId: "wren", state: "approved" }, S), []);
  assert.equal(bookingLine({ bookedById: "alex", jobNumber: "#9", jobType: "Electrical Sales", techArrived: true }, S).pay, 4.46);
  assert.equal(bookingLine({ bookedById: "alex", jobNumber: "#9", jobType: "Electrical Sales", techArrived: false }, S), null);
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

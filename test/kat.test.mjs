// Kat's answers (payroll, 8 Dec 2026) checked against the two Awards. Every expected answer is worked out by hand from
// the Award clause or Kat's rule written next to it — never taken from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { weekHours, allowanceLines, mealLines, payRate } from "../server/rules/hours.js";
import { leaveLines, leaveLedger, shutdownRequests, publicHolidayLines } from "../server/rules/leave.js";
import { withSuper } from "../server/rules/bonus.js";
import { DEFAULTS } from "../server/settings.js";

const S = DEFAULTS;
const W = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]; // Thu … Wed
const [THU, FRI, SAT, , MON, TUE, WED] = W;
const TECH = { id: "t", rank: "qualified", employmentType: "full-time" }, OFFICE = { id: "o", isOffice: true, rank: "office", employmentType: "full-time" };
const row = (d, from, to) => ({ from: `${d}T${from}`, to: `${d}T${to}` });
const fullDay = (d) => row(d, "08:00", "16:11"); // 8 h 11 min less 35 unpaid lunch minutes = 7.6 h

test("Electrical 13.3 / 20.1(a): a tech's time outside 6 am – 6 pm is overtime — 4 am to 9 am = 3 h ordinary + 2 h at 1.5× = $300 at $50; the 2 h earns a meal", () => {
  const w = weekHours({ rows: [row(MON, "04:00", "09:00")], days: W, rate: 50, settings: S, person: TECH });
  assert.deepEqual([w.buckets.ordinary, w.buckets.ot1, w.total], [3, 2, 300]); // 3 × 50 + 2 × 75
  assert.deepEqual(mealLines({ person: TECH, wages: w, settings: S }).map((l) => l.amount), [20.6]);
});

test("Clerks 21.4(b): office Saturday after a 38 h week is overtime with a 3 h minimum — 2 h worked → 2 h at 1.5× + 1 h at 2× = $200 at $40", () => {
  const rows = [THU, FRI, MON, TUE, WED].map(fullDay).concat(row(SAT, "09:00", "11:00"));
  const w = weekHours({ rows, days: W, rate: 40, settings: S, person: OFFICE });
  assert.deepEqual([w.buckets.ordinary, w.buckets.saturday1, w.buckets.saturday2, w.buckets.officeSaturday], [38, 2, 1, 0]);
  assert.equal(w.pay.saturday1 + w.pay.saturday2, 200); // 2 × 60 + 1 × 80
});

test("Clerks 24.2: agreed Saturday mornings fill what's left of the 38 at 1.25× — 30.4 h + 4 h Saturday 8–12 = $200 at $40; not agreed → overtime $280, no minimum", () => {
  const rows = [THU, FRI, MON, TUE].map(fullDay).concat(row(SAT, "08:00", "12:00"));
  const agreed = weekHours({ rows, days: W, rate: 40, settings: S, person: { ...OFFICE, saturdayMorningOrdinary: true } });
  assert.deepEqual([agreed.buckets.officeSaturday, agreed.buckets.saturday1 + agreed.buckets.saturday2, agreed.pay.officeSaturday], [4, 0, 200]); // 4 × 40 × 1.25
  const not = weekHours({ rows, days: W, rate: 40, settings: S, person: OFFICE });
  assert.deepEqual([not.buckets.officeSaturday, not.buckets.saturday1, not.buckets.saturday2, not.pay.saturday1 + not.pay.saturday2], [0, 2, 2, 280]); // 2 × 60 + 2 × 80
});

test("Kat #15 / Electrical 18.5(a): a tech's 4 h Saturday earns a $20.60 meal unless told the day before; office Saturdays don't (Clerks 19.5 — after their ordinary finish)", () => {
  const w = weekHours({ rows: [row(SAT, "07:00", "11:00")], days: W, rate: 50, settings: S, person: TECH });
  assert.deepEqual(mealLines({ person: TECH, wages: w, settings: S }).map((l) => [l.day, l.amount]), [[SAT, 20.6]]);
  assert.deepEqual(mealLines({ person: TECH, wages: w, waived: [SAT], settings: S }).map((l) => [l.amount, l.note]), [[0, "Told the day before — no meal"]]);
  const o = weekHours({ rows: [row(SAT, "07:00", "11:00")], days: W, rate: 40, settings: S, person: OFFICE });
  assert.deepEqual(mealLines({ person: OFFICE, wages: o, settings: S }), []);
});

test("Kat #11: super only on ordinary time — the all-purpose top-up on 2 overtime hours ($8.21) gets no super; the $104.01 of weekly allowances does", () => {
  const wk = { hours: 40, buckets: { ordinary: 38, ot1: 2, ot2: 0, saturday1: 0, saturday2: 0, sunday: 0, holiday: 0, officeSaturday: 0 } };
  const lines = allowanceLines({ person: TECH, wages: wk, settings: S });
  assert.deepEqual(lines.map((l) => [l.name, l.amount, l.superable]), [["tool", 22.31, 22.31], ["industry", 41.41, 41.41], ["licence", 40.29, 40.29], ["all-purpose", 8.21, 0]]); // 2 × (104.01 ÷ 38) × 1.5 = 8.21
  const noTool = allowanceLines({ person: TECH, wages: wk, settings: { ...S, superOn: { ...S.superOn, allowances: { ...S.superOn.allowances, tool: false } } } });
  assert.equal(noTool.find((l) => l.name === "tool").superable, 0);
});

test("Electrical 16.3(b): allowances are paid in a week of paid leave only (the all-purpose rate is used for leave); not in a week with nothing", () => {
  const empty = { hours: 0, buckets: { ordinary: 0, ot1: 0, ot2: 0, saturday1: 0, saturday2: 0, sunday: 0, holiday: 0, officeSaturday: 0 } };
  assert.equal(Math.round(allowanceLines({ person: TECH, wages: empty, settings: S, paidLeaveHours: 38 }).reduce((a, l) => a + l.amount, 0) * 100) / 100, 104.01);
  assert.deepEqual(allowanceLines({ person: TECH, wages: empty, settings: S }), []);
});

test("Kat #3: a contractor gets super only when ticked — $112 Extra Pay: not ticked → $112 pay; ticked → $100 pay + $12 super", () => {
  assert.deepEqual(withSuper(112, S, { employmentType: "contractor" }), { pot: 112, pay: 112, superAmount: 0 });
  assert.deepEqual(withSuper(112, S, { employmentType: "contractor", superApplies: true }), { pot: 112, pay: 100, superAmount: 12 });
});

test("Kat #8 / Electrical 16.2, 16.4: Award minimums from 1 Jul 2026 — Grade 5 $29.45, Grade 1 $26.44", () => {
  const wk = "2026-12-03";
  const yr3 = payRate({ rank: "apprentice3", apprenticeType: "standard", rate: 18 }, S, wk); // 70% of 29.45 = 20.615 → $20.62
  assert.deepEqual([yr3.minimum, yr3.rate, yr3.below], [20.62, 20.62, true]); // topped up and flagged
  assert.match(yr3.note, /under the Award minimum \$20\.62 .*fix the rate in Xero/);
  assert.equal(payRate({ rank: "apprentice1", apprenticeType: "year12", rate: 30 }, S, wk).minimum, 16.2); // 55% of 29.45 = 16.1975 → $16.20
  assert.equal(payRate({ rank: "apprentice1", apprenticeType: "adult", rate: 30 }, S, wk).minimum, 23.56); // adult yr 1: 80% of 29.45
  assert.equal(payRate({ rank: "apprentice2", apprenticeType: "adult", rate: 30 }, S, wk).minimum, 26.44); // adult yrs 2–4: Grade 1
  assert.equal(payRate({ rank: "qualified", rate: 30 }, S, wk).minimum, null); // only apprentices are checked so far
});

test("Kat #8: new Award rates start from the first full pay week on or after 1 July", () => {
  const s = { ...S, awardRates: [...S.awardRates, { from: "2027-07-01", grade5: 31, grade1: 28 }] };
  const yr1 = { rank: "apprentice1", apprenticeType: "standard", rate: 10 }; // 50%
  assert.equal(payRate(yr1, s, "2026-06-25").minimum, null); // before the first line's first full week (Thu 2 Jul 2026) → not checked, flagged
  assert.equal(payRate(yr1, s, "2026-07-02").minimum, 14.73); // 50% of 29.45 = 14.725 → $14.73
  assert.equal(payRate(yr1, s, "2027-06-24").minimum, 14.73);
  assert.equal(payRate(yr1, s, "2027-07-01").minimum, 15.5); // 1 Jul 2027 is a Thursday → that week; 50% of 31
});

test("Electrical 16.4(b)(vi): an adult apprentice gets the tool allowance in full and 87% of industry and licence from year 2 → $93.39", () => {
  const wk = { hours: 38, buckets: { ordinary: 38, ot1: 0, ot2: 0, saturday1: 0, saturday2: 0, sunday: 0, holiday: 0, officeSaturday: 0 } };
  const lines = allowanceLines({ person: { ...TECH, rank: "apprentice2", apprenticeType: "adult" }, wages: wk, settings: S });
  assert.deepEqual(lines.map((l) => [l.name, l.amount]), [["tool", 22.31], ["industry", 36.03], ["licence", 35.05]]); // 41.41 × 87% = 36.03; 40.29 × 87% = 35.05
});

test("Kat #4: Christmas shutdown days are annual leave off the balance — 15.2 h left → Mon 21 and Tue 22 Dec pay 7.6 h + 17.5%; Wed 23 is unpaid and flagged", () => {
  const person = { id: "p", employmentType: "full-time", leaveOpening: { asAt: "2026-12-17", annual: 15.2, sick: 0 } };
  const reqs = shutdownRequests({ person, settings: S });
  assert.equal(reqs.length, 12); // 21–24 Dec, 29–31 Dec, 4–8 Jan: 12 weekdays, none a public holiday
  const week = ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23"];
  const ledger = leaveLedger({ person, requests: reqs, settings: S });
  const lv = leaveLines({ requests: reqs, weekDays: week, rate: 40, ledger: ledger.paid, settings: S });
  assert.deepEqual(lv.lines.map((l) => [l.day, l.kind, l.hours, l.amount]), [
    ["2026-12-21", "leave", 7.6, 304], ["2026-12-21", "leave-loading", 0, 53.2],
    ["2026-12-22", "leave", 7.6, 304], ["2026-12-22", "leave-loading", 0, 53.2],
    ["2026-12-23", "leave", 7.6, 0],
  ]);
  assert.equal(lv.total, 714.4);
  assert.ok(lv.lines.every((l) => l.kind !== "leave" || l.shutdown));
  assert.deepEqual(publicHolidayLines({ person, weekDays: week, workedByDay: {}, rate: 40, settings: S }), []); // not public holidays any more
});

test("Kat #4: a shutdown day the person worked, or already has leave on, isn't taken off the balance", () => {
  const person = { id: "p", employmentType: "full-time" };
  const days = shutdownRequests({ person, workedDays: ["2026-12-21"], takenDays: ["2026-12-22"], settings: S }).map((r) => r.from);
  assert.equal(days.includes("2026-12-21") || days.includes("2026-12-22"), false);
  assert.equal(days.length, 10);
  assert.deepEqual(shutdownRequests({ person: { id: "c", employmentType: "contractor" }, settings: S }), []);
});

// The Ampy Payroll Manual's Worked Examples (rows numbered as in the manual). Every expected answer is copied from the
// manual's "Expected answer" column — worked out by hand from the rules, never taken from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { dayHours, weekHours, allowanceLines, mealLines, payRate } from "../server/rules/hours.js";
import { leaveLines, leaveLedger, leaveBalance, publicHolidayLines, noticeOk, leaveAllowed } from "../server/rules/leave.js";
import { jobBonus, withSuper, installShares, splitCents, targetFor } from "../server/rules/bonus.js";
import { bonusBook } from "../server/rules/payrun.js";
import { withLabour } from "../server/rules/labour.js";
import { applySignOff } from "../server/rules/signoff.js";
import { DEFAULTS } from "../server/settings.js";

const S = DEFAULTS;
const W = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"]; // Thu … Wed
const [THU, FRI, SAT, SUN, MON, TUE, WED] = W;
const TECH = { id: "t", rank: "qualified", employmentType: "full-time" }, OFFICE = { id: "o", isOffice: true, rank: "office" };
/** A day paid `h` hours with no lunch clocked: from 7 am, plus the 35 unpaid lunch minutes when over 5 h. */
const day = (d, h, start = "07:00") => { const [hh, mm] = start.split(":").map(Number), mins = hh * 60 + mm + Math.round(h * 60) + (h > 5 ? 35 : 0); return { from: `${d}T${start}`, to: `${d}T${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}` }; };
const job = (o) => ({ id: "j", number: "#5000", trade: "Electrical", subtotal: 10000, soldById: "q", finishedOn: "2026-12-03", paidOn: "2026-12-03", ...o });

test("#1–4 install split by level weight (jar $500)", () => {
  const P = { q: { rank: "qualified" }, a1: { rank: "apprentice1" }, a2: { rank: "apprentice2" }, a4: { rank: "apprentice4" } };
  assert.deepEqual(splitCents(500, installShares({ q: 8, a2: 8 }, P, S)), { q: 344.83, a2: 155.17 }); // #1 68.97% / 31.03%
  assert.deepEqual(splitCents(500, installShares({ q: 6, a2: 2 }, P, S)), { q: 434.78, a2: 65.22 }); // #2 600 vs 90
  assert.deepEqual(splitCents(500, installShares({ q: 8, a4: 8 }, P, S)), { q: 285.71, a4: 214.29 }); // #3 100 vs 75
  assert.deepEqual(splitCents(500, installShares({ q: 8, a1: 8 }, P, S)), { q: 384.62, a1: 115.38 }); // #4 100 vs 30
});

test("#5 an apprentice with no level set counts as 100 → $250 / $250, with a \"no level set\" flag", () => {
  const r = jobBonus(job({ cost: 2000, hoursByPerson: { q: 8, x: 8 } }), { q: { rank: "qualified", name: "Q" }, x: { name: "X" } }, S);
  assert.deepEqual(r.lines.filter((l) => l.kind === "install").map((l) => [l.personId, l.pot]), [["q", 250], ["x", 250]]);
  assert.deepEqual(r.flags.filter((f) => f.kind === "no-level").map((f) => f.personId), ["x"]);
});

test("#6 true cost $2,348 (materials $1,500 + 7 h × $100 burden + 1 h drive × $100 + receipts $48) → 76.52% before, 66.52% after → full jars $500 + $500", () => {
  const people = { q: { id: "q", rank: "qualified", burdenRate: 100 } };
  const { job: j } = withLabour(job({ materials: 1500, hoursByPerson: { q: 7 }, driveHoursByPerson: { q: 1 } }), [], people, S);
  const r = jobBonus(j, people, S, 48);
  assert.equal(r.cost, 2348); assert.equal(r.marginBefore, 76.52); assert.equal(r.margin, 66.52); assert.equal(r.status, "paid");
  assert.deepEqual(r.lines.map((l) => [l.kind, l.pot]), [["sales", 500], ["install", 500]]);
});

test("#7 margin before bonus 70% → (70 − 55) ÷ (10 + 10) = 75% → $375 sale + $375 install", () => {
  const r = jobBonus(job({ cost: 3000, hoursByPerson: { q: 8 } }), { q: { rank: "qualified" } }, S);
  assert.equal(r.share, 0.75); assert.deepEqual(r.lines.map((l) => [l.kind, l.pot]), [["sales", 375], ["install", 375]]);
});

test("#8 Customer Finance: 7% plan → 61.5%; 7% plan + membership → 59%; 1.75% plan → 64.125%", () => {
  assert.equal(targetFor({ trade: "Electrical", financeFeePct: 7 }, S).target, 61.5);
  assert.equal(targetFor({ trade: "Electrical", financeFeePct: 7, membershipSold: true }, S).target, 59);
  assert.equal(targetFor({ trade: "Electrical", financeFeePct: 1.75 }, S).target, 64.125);
});

test("#10 two installers; one leaves before the bonus is payable → the one who stayed gets the whole install jar (leaversEarn off)", () => {
  const r = jobBonus(job({ cost: 2000, hoursByPerson: { q: 8, l: 8 } }), { q: { rank: "qualified" }, l: { rank: "qualified", leftOn: "2026-12-20" } }, { ...S, leaversEarn: false }); // payable 7 Jan
  assert.deepEqual(r.lines.filter((l) => l.kind === "install").map((l) => [l.personId, l.pot]), [["q", 500]]);
});

test("#10b Kat #7 (the \"review\" setting): the leaver's half of the $500 install jar is HELD — not paid, not given to the one who stayed", () => {
  const people = [{ id: "q", rank: "qualified" }, { id: "l", rank: "qualified", leftOn: "2026-12-20" }];
  const b = bonusBook({ jobs: [job({ cost: 2000, hoursByPerson: { q: 8, l: 8 } })], people, reviews: [], memberships: [], bookings: [], settings: { ...S, leaversEarn: "review" } });
  assert.deepEqual(b.due.filter((l) => l.kind === "install").map((l) => [l.personId, l.pot]), [["q", 250]]);
  assert.deepEqual(b.held.filter((h) => h.leaver).map((h) => [h.personId, h.kind, h.pay, h.payDay]), [["l", "install", 223.21, "2027-01-07"]]); // $250 ÷ 1.12
});

test("#11 done and paid 3 Dec → the wait would end 2 Jan; a recall done 10 Jan restarts it → ends 9 Feb", () => {
  const P = { q: { rank: "qualified" } };
  assert.equal(jobBonus(job({ cost: 2000, hoursByPerson: { q: 8 } }), P, S).holdEnds, "2027-01-02");
  assert.equal(jobBonus(job({ cost: 2000, hoursByPerson: { q: 8 }, recallReleasedOn: "2027-01-10" }), P, S).holdEnds, "2027-02-09");
});

test("#12 7:00–16:30 with a 45-min lunch = 8.92 h = 7.6 h ordinary + 1.32 h at 1.5×", () => {
  assert.equal(dayHours([{ from: `${MON}T07:00`, to: `${MON}T16:30` }], S).paid, 8.92);
  const r = weekHours({ rows: [{ from: `${MON}T07:00`, to: `${MON}T16:30` }], days: W, rate: 40, settings: S, person: TECH });
  assert.deepEqual([r.buckets.ordinary, r.buckets.ot1], [7.6, 1.32]);
});

test("#13 tech $40/h, four 9 h days + one 6 h day (42 h): weekly $1,800, day by day $1,792 → pay $1,800", () => {
  const r = weekHours({ rows: [day(THU, 9), day(FRI, 6), day(MON, 9), day(TUE, 9), day(WED, 9)], days: W, rate: 40, settings: S, person: TECH });
  assert.deepEqual([r.weeklyValue, r.dailyValue, r.total], [1800, 1792, 1800]);
});

test("#14 tech $40/h, three 10 h days (30 h): weekly $1,200, day by day 3 × ($304 + $120 + $32) = $1,368 → pay $1,368", () => {
  const r = weekHours({ rows: [day(THU, 10), day(FRI, 10), day(MON, 10)], days: W, rate: 40, settings: S, person: TECH });
  assert.deepEqual([r.weeklyValue, r.dailyValue, r.total, r.method], [1200, 1368, 1368, "daily"]);
});

test("#15 bonus super split: $350 = $312.50 + $37.50; $5 = $4.46 + $0.54; 8 bookings $40 = $35.71 + $4.29", () => {
  assert.deepEqual(withSuper(350, S), { pot: 350, pay: 312.5, superAmount: 37.5 });
  assert.deepEqual(withSuper(5, S), { pot: 5, pay: 4.46, superAmount: 0.54 });
  assert.deepEqual(withSuper(40, S), { pot: 40, pay: 35.71, superAmount: 4.29 });
});

test("#19 not signed by the close: hours and receipts pay; sale, install, CSR, review and membership bonuses roll", () => {
  const lines = ["sales", "install", "booking", "review", "membership", "reimbursement"].map((kind) => ({ ref: kind, kind }));
  const r = applySignOff(lines, "not-answered");
  assert.deepEqual([r.paid.map((l) => l.kind), r.rolled.length], [["reimbursement"], 5]);
});

test("#20–22 weekends at $40/h: Saturday 6 h = $440; Saturday 1 h call-out paid as 4 h = $280; Sunday 3 h paid as 4 h = $320", () => {
  const sat = (rows) => { const r = weekHours({ rows, days: W, rate: 40, settings: S, person: TECH }); return r.pay.saturday1 + r.pay.saturday2; };
  assert.equal(sat([day(SAT, 6, "08:00")]), 440);
  assert.equal(sat([{ from: `${SAT}T08:00`, to: `${SAT}T09:00` }]), 280);
  assert.equal(weekHours({ rows: [{ from: `${SUN}T08:00`, to: `${SUN}T11:00` }], days: W, rate: 40, settings: S, person: TECH }).pay.sunday, 320);
});

test("#23–24 public holiday at $40/h: worked 5 h = $500; not worked = 7.6 h × $40 = $304", () => {
  const XMAS = ["2026-12-24", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30"];
  assert.equal(weekHours({ rows: [{ from: "2026-12-25T08:00", to: "2026-12-25T13:00" }], days: XMAS, rate: 40, settings: S, person: TECH }).pay.holiday, 500);
  assert.deepEqual(publicHolidayLines({ person: TECH, weekDays: XMAS, workedByDay: { "2026-12-25": 5 }, rate: 40, settings: S }).map((l) => [l.day, l.amount]), [["2026-12-28", 304]]);
});

test("#25–28 allowances: any week $104.01; 40 h with 2 h at 1.5× → $112.22; apprentice year 4 → $89.31; offset clause → $0", () => {
  const wk = (b) => ({ hours: 40, buckets: { ordinary: 38, ot1: 0, ot2: 0, saturday1: 0, saturday2: 0, sunday: 0, holiday: 0, officeSaturday: 0, ...b } });
  const sum = (ls) => Math.round(ls.reduce((a, l) => a + l.amount, 0) * 100) / 100;
  assert.equal(sum(allowanceLines({ person: TECH, wages: wk({}), settings: S })), 104.01);
  assert.equal(sum(allowanceLines({ person: TECH, wages: wk({ ot1: 2 }), settings: S })), 112.22);
  assert.equal(sum(allowanceLines({ person: { ...TECH, rank: "apprentice4" }, wages: wk({}), settings: S })), 89.31);
  assert.equal(sum(allowanceLines({ person: { ...TECH, offsetClause: true }, wages: wk({}), settings: S })), 0);
});

test("#29–34 overtime meals on each day's own overtime", () => {
  const meals = (person, paid, waived = []) => mealLines({ person, wages: { days: [{ day: MON, kind: "weekday", paid }] }, waived, settings: S }).reduce((a, l) => a + l.amount, 0);
  assert.equal(meals(TECH, 10.1), 20.6); // #29 2.5 h overtime
  assert.equal(meals(TECH, 9.1), 0); // #30 1.5 h
  const office = (h) => weekHours({ rows: [day(MON, h, "07:00")], days: W, rate: 40, settings: S, person: OFFICE }); // office overtime that day = past 10 h (or outside 7–7)
  assert.equal(mealLines({ person: OFFICE, wages: office(12), settings: S }).reduce((a, l) => a + l.amount, 0), 20.75); // #31 office 2 h
  assert.equal(Math.round(mealLines({ person: OFFICE, wages: office(14.5), settings: S }).reduce((a, l) => a + l.amount, 0) * 100) / 100, 37.37); // #32 office 4.5 h
  assert.deepEqual(mealLines({ person: OFFICE, wages: office(9.6), settings: S }), []); // 9.6 h is still an ordinary office day
  assert.equal(meals(TECH, 10.1, [MON]), 0); // #33 told the day before
  const w = weekHours({ rows: [THU, FRI, MON, TUE, WED].map((d) => day(d, 7.6)), days: W, rate: 40, settings: S, person: TECH, leaveByDay: { [THU]: 3.8 } }); // #34 the week goes over 38 …
  assert.ok(w.buckets.ot1 > 0); assert.deepEqual(mealLines({ person: TECH, wages: w, settings: S }), []); // … but no day past its own finish → no meal
});

test("#35–39 apprentice minimum at a Grade 5 rate of $40/h", () => {
  const s = { ...S, grade5Rate: 40 }, app = (rank, rate, apprenticeType = "standard") => payRate({ rank, rate, apprenticeType }, s);
  assert.equal(app("apprentice1", 0).minimum, 20); // #35 50%
  assert.equal(app("apprentice4", 0).minimum, 32.8); // #36 82%
  assert.equal(app("apprentice1", 0, "year12").minimum, 22); // #37 55%
  assert.equal(app("apprentice2", 28).rate, 28); // #38 Xero rate higher → it wins
  const low = app("apprentice3", 26); assert.deepEqual([low.minimum, low.rate, low.below], [28, 28, true]); // #39 never under $28
});

test("#41–43 leave at $40/h: annual 1 day $304 + $53.20 loading = $357.20; a week $1,520 + $266 = $1,786; sick 1 day $304, no loading", () => {
  const pay = (kind, from, to) => leaveLines({ requests: [{ id: "l", kind, from, to, state: "approved" }], weekDays: W, rate: 40, certs: W, settings: S }).total;
  assert.equal(pay("annual", MON, MON), 357.2);
  assert.equal(leaveLines({ requests: [{ id: "l", kind: "annual", from: THU, to: WED, state: "approved" }], weekDays: W, rate: 40, settings: S }).total, 1786);
  assert.equal(pay("sick", MON, MON), 304);
});

test("#44 worked 4 h then went home sick: 4 h worked $160 + 3.6 h sick $144 = $304", () => {
  const w = weekHours({ rows: [{ from: `${MON}T07:00`, to: `${MON}T11:00` }], days: W, rate: 40, settings: S, person: TECH });
  const l = leaveLines({ requests: [{ id: "l", kind: "sick", from: MON, to: MON, partDay: true, hours: 3.6, state: "approved" }], weekDays: W, rate: 40, certs: [MON], settings: S });
  assert.deepEqual([w.total, l.total, w.total + l.total], [160, 144, 304]);
});

test("#45 office: Monday annual leave (7.6 h) + 9 h on the other four days (36 h worked) → 43.6 h, so 5.6 h is overtime", () => {
  const w = weekHours({ rows: [THU, FRI, TUE, WED].map((d) => day(d, 9, "08:00")), days: W, rate: 40, settings: S, person: OFFICE, leaveByDay: { [MON]: 7.6 } });
  assert.deepEqual([w.buckets.ordinary, w.buckets.ot1 + w.buckets.ot2], [30.4, 5.6]);
});

test("#47–50 leave balance: 20 h left → paid, 12.4 h after; 0 h → unpaid $0; sick with 0 h → unpaid sick $0; 3 h left → $120 + $21 loading + 4.6 h unpaid", () => {
  const run = (annual, sick, kind) => { const person = { id: "p", employmentType: "full-time", leaveOpening: { asAt: MON, annual, sick } }; const requests = [{ id: "l", personId: "p", kind, from: MON, to: MON, state: "approved" }]; return { person, requests, r: leaveLines({ requests, weekDays: W, rate: 40, certs: W, ledger: leaveLedger({ person, requests, settings: S }).paid, settings: S }) }; };
  const a = run(20, 0, "annual"); assert.equal(a.r.total, 357.2); assert.equal(leaveBalance({ person: a.person, requests: a.requests, today: MON, settings: S }).annual, 12.4);
  assert.deepEqual(run(0, 0, "annual").r.lines.map((l) => [l.leaveKind ?? l.kind, l.amount]), [["unpaid", 0]]);
  assert.deepEqual(run(0, 0, "sick").r.lines.map((l) => [l.leaveKind, l.amount]), [["unpaid-sick", 0]]);
  const part = run(3, 0, "annual").r; assert.deepEqual(part.lines.map((l) => [l.kind, l.hours, l.amount]), [["leave", 3, 120], ["leave-loading", 0, 21], ["leave", 4.6, 0]]);
});

test("#51–53, #55 sick certificates: uploaded → $304; none → $304 still paid, Sign blocked; 2 days none → $608 paid; hold setting ON → $0 this run", () => {
  const sick = (to, certs, s = S) => leaveLines({ requests: [{ id: "l", kind: "sick", from: MON, to, state: "approved" }], weekDays: W, rate: 40, certs, settings: s });
  assert.deepEqual([sick(MON, [MON]).total, sick(MON, [MON]).certMissing.length], [304, 0]);
  assert.deepEqual([sick(MON, []).total, sick(MON, []).certMissing.length], [304, 1]);
  assert.deepEqual([sick(TUE, []).total, sick(TUE, []).certMissing.length], [608, 2]);
  const held = sick(MON, [], { ...S, holdSickWithoutCertificate: true }); assert.deepEqual([held.total, held.held.length, held.held[0].amount], [0, 1, 304]);
});

test("#56–58 leave requests: 3 weeks ahead → to the office; 5 days ahead → needs a reason; annual on a block-out date refused, sick allowed", () => {
  assert.equal(noticeOk({ kind: "annual", from: "2026-12-23" }, "2026-12-02", S).ok, true);
  assert.deepEqual(noticeOk({ kind: "annual", from: "2026-12-07" }, "2026-12-02", S), { ok: false, reason: "Less than 2 weeks' notice — say why" });
  assert.equal(noticeOk({ kind: "annual", from: "2026-12-07", reason: "Family wedding" }, "2026-12-02", S).ok, true);
  const blocked = [{ from: "2026-12-21", to: "2027-01-08", message: "Christmas shutdown" }];
  assert.deepEqual([leaveAllowed({ kind: "annual", from: "2026-12-22", to: "2026-12-22" }, blocked).ok, leaveAllowed({ kind: "sick", from: "2026-12-22", to: "2026-12-22" }, blocked).ok], [false, true]);
});

test("#60 Extra Pay $112 = $100 wages + $12 super", () => {
  assert.deepEqual(withSuper(112, S), { pot: 112, pay: 100, superAmount: 12 });
});

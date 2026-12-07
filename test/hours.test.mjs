// Hours rules — answers written by hand, never from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeDays, dayHours, weekHours, unpaidLunchMinutes } from "../server/rules/hours.js";
import { leaveLines, leaveAllowed } from "../server/rules/leave.js";
import { DEFAULTS as S } from "../server/settings.js";
import { payWeekOf, thursdayFrom, addDays } from "../server/rules/dates.js";

const WEEK = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"];
const NOTHING = { ordinary: 0, ot1: 0, ot2: 0, saturday1: 0, saturday2: 0, sunday: 0, holiday: 0, officeSaturday: 0 };

test("dates: a Thu → Wed week paid the Thursday after", () => {
  assert.deepEqual(payWeekOf("2026-12-02"), { start: "2026-11-26", end: "2026-12-02", payDay: "2026-12-03" });
  assert.deepEqual(payWeekOf("2026-11-26"), { start: "2026-11-26", end: "2026-12-02", payDay: "2026-12-03" });
  assert.equal(thursdayFrom("2026-12-02"), "2026-12-03");
  assert.equal(thursdayFrom("2026-12-03"), "2026-12-03");
  assert.equal(addDays("2026-11-02", 30), "2026-12-02");
});

test("overlapping clock-ins are merged, never added twice (7:00–12:00 + 11:30–15:30 = 8.5 h)", () => {
  const d = mergeDays([{ from: "2026-11-26T07:00", to: "2026-11-26T12:00" }, { from: "2026-11-26T11:30", to: "2026-11-26T15:30" }]);
  assert.deepEqual(d["2026-11-26"], [{ from: "2026-11-26T07:00", to: "2026-11-26T15:30" }]);
  assert.equal(dayHours(d["2026-11-26"], S).worked, 8.5);
});

test("lunch: counts 45 min (none clocked or left running), first 10 min paid, unpaid part never under 30 min", () => {
  assert.equal(unpaidLunchMinutes(45, S), 35); // 45 − 10 smoko
  assert.equal(unpaidLunchMinutes(30, S), 30); // 30 − 10 = 20 → never under 30
  assert.equal(unpaidLunchMinutes(60, S), 50); // 35 + the 15 min past 45
  assert.equal(dayHours([{ from: "2026-11-26T07:00", to: "2026-11-26T15:47" }], S).paid, 8.2); // 8.78 worked − 35 min
  assert.equal(dayHours([{ from: "2026-12-01T07:00", to: "2026-12-01T11:00" }, { from: "2026-12-01T11:45", to: "2026-12-01T15:59" }], S).paid, 8.4); // 45-min gap is the lunch: 8.23 + 10 min smoko
  assert.equal(dayHours([{ from: "2026-11-28T08:00", to: "2026-11-28T12:00" }], S).paid, 4); // 5 h or less → nothing off
  assert.equal(dayHours([{ from: "2026-11-26T07:00", to: "2026-11-26T16:00" }], S, [{ from: "2026-11-26T12:00", to: "2026-11-26T12:30" }]).paid, 8.5); // clocked 30-min lunch → 30 off
  assert.equal(dayHours([{ from: "2026-11-26T07:00", to: "2026-11-26T16:00" }], S, [{ from: "2026-11-26T12:00", to: null }]).paid, 8.42); // lunch left running → 45 → 35 off
});

test("weekly split at $50 (no person given → weekly): 42 weekday hours = 38 ordinary + 2 at 1.5× + 2 at 2× = $2,250", () => {
  // Thu Fri Mon Tue Wed: 7:00 – 15:59 = 8.98 h − 35 min = 8.4 h × 5 = 42 h; overtime starts on Wednesday (after 38)
  const r = weekHours({ rows: WEEK.filter((d) => ![6, 0].includes(new Date(d).getUTCDay())).map((d) => ({ from: `${d}T07:00`, to: `${d}T15:59` })), days: WEEK, rate: 50, settings: S });
  assert.deepEqual(r.buckets, { ...NOTHING, ordinary: 38, ot1: 2, ot2: 2 });
  assert.deepEqual(r.pay, { ...NOTHING, ordinary: 1900, ot1: 150, ot2: 200 });
  assert.equal(r.total, 2250); assert.equal(r.method, "weekly");
});

test("Saturday 4 h at $58 = 2 h × 1.5 + 2 h × 2 = $406; a public holiday worked 4 h at $40 = $400; an approved hour fix replaces the day", () => {
  const r = weekHours({ rows: [{ from: "2026-11-28T08:00", to: "2026-11-28T12:00" }], days: WEEK, rate: 58, settings: S });
  assert.equal(r.pay.saturday1 + r.pay.saturday2, 406);
  const hol = weekHours({ rows: [{ from: "2026-12-25T08:00", to: "2026-12-25T12:00" }], days: ["2026-12-24", "2026-12-25"], rate: 40, settings: S });
  assert.equal(hol.pay.holiday, 400);
  const fixed = weekHours({ rows: [{ from: "2026-12-02T07:00", to: "2026-12-02T15:06" }], fixes: [{ day: "2026-12-02", hours: 9 }], days: WEEK, rate: 32, settings: S });
  assert.equal(fixed.days.find((d) => d.day === "2026-12-02").paid, 9);
  assert.equal(fixed.total, 288);
});

test("leave: annual 7.6 h at the rate + 17.5% loading; weekends never; sick days pay on time even without a certificate (Sign is blocked instead)", () => {
  const annual = leaveLines({ requests: [{ id: "a", kind: "annual", from: "2026-11-26", to: "2026-11-26", state: "approved" }], weekDays: WEEK, rate: 55, settings: S });
  assert.deepEqual(annual.lines.map((l) => [l.kind, l.amount]), [["leave", 418], ["leave-loading", 73.15]]);
  assert.equal(annual.total, 491.15);
  const sat = leaveLines({ requests: [{ id: "b", kind: "annual", from: "2026-11-28", to: "2026-11-29", state: "approved" }], weekDays: WEEK, rate: 55, settings: S });
  assert.equal(sat.total, 0);
  const sick = leaveLines({ requests: [{ id: "c", kind: "sick", from: "2026-11-30", to: "2026-12-01", state: "approved" }], weekDays: WEEK, rate: 50, settings: S });
  assert.equal(sick.total, 760, "two sick days, no certificate → still paid");
  assert.deepEqual(sick.certMissing.map((c) => c.day), ["2026-11-30", "2026-12-01"]);
  const withCert = leaveLines({ requests: [{ id: "c", kind: "sick", from: "2026-11-30", to: "2026-12-01", state: "approved" }], weekDays: WEEK, rate: 50, certs: ["2026-11-30", "2026-12-01"], settings: S });
  assert.equal(withCert.total, 760); assert.equal(withCert.certMissing.length, 0);
  assert.equal(leaveLines({ requests: [{ id: "d", kind: "unpaid", from: "2026-11-30", to: "2026-11-30", state: "approved" }], weekDays: WEEK, rate: 50, settings: S }).total, 0);
});

test("blocked periods refuse annual leave but never sick leave", () => {
  const blocked = [{ from: "2026-12-21", to: "2027-01-08", message: "Christmas shutdown" }];
  assert.equal(leaveAllowed({ kind: "annual", from: "2026-12-22", to: "2026-12-22" }, blocked).ok, false);
  assert.equal(leaveAllowed({ kind: "annual", from: "2026-12-14", to: "2026-12-18" }, blocked).ok, true);
  assert.equal(leaveAllowed({ kind: "sick", from: "2026-12-22", to: "2026-12-22" }, blocked).ok, true);
});

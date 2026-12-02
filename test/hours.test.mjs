// Hours rules — answers written by hand, never from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeDays, dayHours, weekHours } from "../server/rules/hours.js";
import { leaveLines, leaveAllowed } from "../server/rules/leave.js";
import { DEFAULTS as S } from "../server/settings.js";
import { payWeekOf, thursdayFrom, addDays } from "../server/rules/dates.js";

const WEEK = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"];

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

test("unpaid lunch: 30 min off a day over 5 h, unless the timesheets already show a 30-min gap", () => {
  assert.equal(dayHours([{ from: "2026-11-26T07:00", to: "2026-11-26T15:42" }], S).paid, 8.2); // 8.7 worked − 0.5
  assert.equal(dayHours([{ from: "2026-12-01T07:00", to: "2026-12-01T11:00" }, { from: "2026-12-01T11:45", to: "2026-12-01T16:09" }], S).paid, 8.4); // 45-min gap → nothing off
  assert.equal(dayHours([{ from: "2026-11-28T08:00", to: "2026-11-28T12:00" }], S).paid, 4); // under 5 h → nothing off
});

test("weekly split at $50: 42 weekday hours = 38 ordinary + 2 at 1.5× + 2 at 2× = $2,250", () => {
  // Thu Fri Mon Tue Wed: 7:00 – 15:54 = 8.9 h − 0.5 lunch = 8.4 h × 5 = 42 h
  const r = weekHours({ rows: WEEK.filter((d) => ![6, 0].includes(new Date(d).getUTCDay())).map((d) => ({ from: `${d}T07:00`, to: `${d}T15:54` })), days: WEEK, rate: 50, settings: S });
  assert.deepEqual(r.buckets, { ordinary: 38, ot1: 2, ot2: 2, weekend: 0, holiday: 0 });
  assert.deepEqual(r.pay, { ordinary: 1900, ot1: 150, ot2: 200, weekend: 0, holiday: 0 });
  assert.equal(r.total, 2250);
});

test("Saturday is weekend at 1.5×; a public holiday at 2.5×; an approved hour fix replaces the day", () => {
  const r = weekHours({ rows: [{ from: "2026-11-28T08:00", to: "2026-11-28T12:00" }], days: WEEK, rate: 58, settings: S });
  assert.equal(r.pay.weekend, 348);
  const hol = weekHours({ rows: [{ from: "2026-12-25T08:00", to: "2026-12-25T12:00" }], days: ["2026-12-24", "2026-12-25"], rate: 40, settings: S });
  assert.equal(hol.pay.holiday, 400);
  const fixed = weekHours({ rows: [{ from: "2026-12-02T07:00", to: "2026-12-02T15:06" }], fixes: [{ day: "2026-12-02", hours: 9 }], days: WEEK, rate: 32, settings: S });
  assert.equal(fixed.days.find((d) => d.day === "2026-12-02").paid, 9);
  assert.equal(fixed.total, 288);
});

test("leave: annual 7.6 h at the rate + 17.5% loading; weekends never; sick over the free day held without a certificate", () => {
  const annual = leaveLines({ requests: [{ id: "a", kind: "annual", from: "2026-11-26", to: "2026-11-26", state: "approved" }], weekDays: WEEK, rate: 55, settings: S });
  assert.deepEqual(annual.lines.map((l) => [l.kind, l.amount]), [["leave", 418], ["leave-loading", 73.15]]);
  assert.equal(annual.total, 491.15);
  const sat = leaveLines({ requests: [{ id: "b", kind: "annual", from: "2026-11-28", to: "2026-11-29", state: "approved" }], weekDays: WEEK, rate: 55, settings: S });
  assert.equal(sat.total, 0);
  const sick = leaveLines({ requests: [{ id: "c", kind: "sick", from: "2026-11-30", to: "2026-12-01", state: "approved" }], weekDays: WEEK, rate: 50, settings: S });
  assert.equal(sick.lines.length, 0, "two sick days with no certificate → both held");
  assert.equal(sick.held.length, 2);
  const withCert = leaveLines({ requests: [{ id: "c", kind: "sick", from: "2026-11-30", to: "2026-12-01", state: "approved" }], weekDays: WEEK, rate: 50, certs: ["2026-11-30", "2026-12-01"], settings: S });
  assert.equal(withCert.total, 760);
  assert.equal(leaveLines({ requests: [{ id: "d", kind: "unpaid", from: "2026-11-30", to: "2026-11-30", state: "approved" }], weekDays: WEEK, rate: 50, settings: S }).total, 0);
});

test("blocked periods refuse annual leave but never sick leave", () => {
  const blocked = [{ from: "2026-12-21", to: "2027-01-08", message: "Christmas shutdown" }];
  assert.equal(leaveAllowed({ kind: "annual", from: "2026-12-22", to: "2026-12-22" }, blocked).ok, false);
  assert.equal(leaveAllowed({ kind: "annual", from: "2026-12-14", to: "2026-12-18" }, blocked).ok, true);
  assert.equal(leaveAllowed({ kind: "sick", from: "2026-12-22", to: "2026-12-22" }, blocked).ok, true);
});

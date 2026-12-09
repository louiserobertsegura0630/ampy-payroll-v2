// Group 4 rules (meeting notes 3 Dec) — answers written by hand.
import { test } from "node:test";
import assert from "node:assert/strict";
import { provenFinish, shortDays, clock } from "../server/rules/clockout.js";
import { jarShare, teamBoardFor } from "../server/rules/scorecard.js";
import { taxHolding, quarterOf } from "../server/rules/taxholding.js";
import { jobLabour } from "../server/rules/labour.js";
import { DEFAULTS as S } from "../server/settings.js";

test("proven finish: last job 2:40 pm + 25 min drive + 6 min = 3:11 pm; today or no job times → nothing to prove; a midnight clock-out counts as none", () => {
  const rows = [{ id: "d", kind: "day", from: "2026-11-30T07:00", to: null }, { jobId: "j", from: "2026-11-30T07:30", to: "2026-11-30T11:30" }, { jobId: "j", from: "2026-11-30T12:15", to: "2026-11-30T14:40" }];
  const p = provenFinish({ day: "2026-11-30", rows, now: "2026-12-02T18:00", person: {}, settings: S });
  assert.equal(p.finish, "2026-11-30T15:11"); assert.equal(p.note, "Last job finished 2:40 pm + 25 min drive back + 6 min unload");
  assert.equal(provenFinish({ day: "2026-11-30", rows: [{ ...rows[0], to: "2026-12-01T00:00" }, rows[1], rows[2]], now: "2026-12-02T18:00", person: {}, settings: S }).finish, "2026-11-30T15:11");
  assert.equal(provenFinish({ day: "2026-11-30", rows, now: "2026-11-30T16:00", person: {}, settings: S }), null);
  assert.equal(provenFinish({ day: "2026-11-30", rows: [rows[0]], now: "2026-12-02T18:00", person: {}, settings: S }).finish, null);
  assert.equal(provenFinish({ day: "2026-11-30", rows, now: "2026-12-02T18:00", person: { driveBackMinutes: 40 }, settings: S }).finish, "2026-11-30T15:26");
  assert.equal(clock("2026-11-30T12:05"), "12:05 pm");
});

test("left early: weekdays under 7.6 h (not leave, not weekend) ask why", () => {
  const days = [{ day: "a", kind: "weekday", paid: 6.2, to: "x" }, { day: "b", kind: "weekday", paid: 7.6, to: "x" }, { day: "c", kind: "weekend", paid: 4, to: "x" }, { day: "d", kind: "weekday", paid: 3.8, to: "x" }];
  assert.deepEqual(shortDays({ days, leaveDays: ["d"], settings: S }).map((d) => d.day), ["a"]);
});

test("job labour, spread (Ed's fallback): no burden rate yet → hours × pay rate (flagged); $50/h tech, 42 h week (2 at 1.5×, 2 at 2×) → factor 2,250 ÷ 2,100; 10 job hours cost $535.71", () => {
  const people = { t: { id: "t", rate: 50 } };
  assert.equal(jobLabour({ job: { id: "j", hoursByPerson: { t: 4 } }, timesheets: [], people, settings: S }).labour, 200);
  const days = ["2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01", "2026-12-02"];
  const ts = days.map((d) => ({ personId: "t", from: `${d}T07:00`, to: `${d}T15:59` })); // 8.98 h − 35 min lunch = 8.4 h paid × 5 = 42 h
  ts.push({ personId: "t", jobId: "j", from: "2026-12-01T07:00", to: "2026-12-01T12:00" }, { personId: "t", jobId: "j", from: "2026-12-02T07:00", to: "2026-12-02T12:00" });
  const r = jobLabour({ job: { id: "j" }, timesheets: ts, people, settings: { ...S, overtimeJobCost: "spread" } });
  assert.equal(r.hours, 10); assert.equal(r.base, 500); assert.equal(r.labour, 535.71); assert.equal(r.overtimeExtra, 35.71);
});

test("scorecard pieces: jar share; Team Board is opt-in", () => {
  assert.deepEqual([65, 64, 60, 55].map((p) => Math.round(jarShare(p, 65, 55) * 100)), [100, 90, 50, 0]);
  const cards = [{ personId: "a", name: "Ann", teamBoard: false }, { personId: "b", name: "Bo", teamBoard: true }, { personId: "c", name: "Cy", teamBoard: false }];
  assert.deepEqual(teamBoardFor({ id: "c" }, cards).map((c) => c.name), ["Bo", "Cy"]);
  assert.equal(teamBoardFor({ id: "x", isAdmin: true }, cards).length, 3);
});

test("tax holding: tax + super per approved run, quarter totals, set-aside marks; drafts ignored", () => {
  const runs = [{ id: "r1", payDay: "2026-12-03", state: "approved", snapshot: [{ tax: 100, superTotal: 50 }, { tax: 20.5, superTotal: 12 }] }, { id: "r2", payDay: "2026-12-10", state: "draft", snapshot: [] }, { id: "r3", payDay: "2026-09-24", state: "paid", snapshot: [{ tax: 10, superTotal: 5 }] }];
  const t = taxHolding(runs, [{ runId: "r3", createdBy: "office" }]);
  assert.deepEqual(t.runs.map((r) => [r.payDay, r.payg, r.super, r.total, r.setAside]), [["2026-12-03", 120.5, 62, 182.5, false], ["2026-09-24", 10, 5, 15, true]]);
  assert.deepEqual(t.quarters.map((q) => [q.quarter, q.total, q.notSetAside]), [["2026 Q4", 182.5, 182.5], ["2026 Q3", 15, 0]]);
  assert.equal(quarterOf("2027-01-07"), "2027 Q1");
});

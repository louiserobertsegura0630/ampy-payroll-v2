// Kat's second answers (9 Dec 2026) and Ed's answers on job costs. Every expected answer is worked out by hand from the
// Award clause or the rule written next to it — never taken from the code.
import { test } from "node:test";
import assert from "node:assert/strict";
import { jobLabour, weekExtras } from "../server/rules/labour.js";
import { awardOf } from "../server/rules/hours.js";
import { personWeek } from "../server/rules/payrun.js";
import { DEFAULTS } from "../server/settings.js";

const S = DEFAULTS;
const TECH = { id: "t", name: "Tess", rate: 50, rank: "qualified", employmentType: "full-time" };
const people = { t: TECH };
const row = (d, from, to, jobId) => ({ personId: "t", jobId, from: `${d}T${from}`, to: `${d}T${to}` });
// Thu 26 Nov – Wed 2 Dec. Thu, Fri, Mon, Tue: job C 7:00–15:11 = 8 h 11 min less 35 unpaid lunch minutes = 7.6 h → 30.4 h.
// Wed: job A 7:00–12:00, (30 min lunch gap), job B 12:30–16:00, job E 16:00–17:30 = 10 h on the clock + the 30 min gap − 30
// unpaid = 10 h. Week 40.4 h: 38 ordinary + Wednesday's last 2.4 h overtime (2 h at 1.5×, 0.4 h at 2×) = 1.4 h extra = $70.
const WEEK = [
  ...["2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01"].map((d) => row(d, "07:00", "15:11", "C")),
  row("2026-12-02", "07:00", "12:00", "A"), row("2026-12-02", "12:30", "16:00", "B"), row("2026-12-02", "16:00", "17:30", "E"),
];
const labour = (job, settings = S, timesheets = WEEK) => jobLabour({ job: { id: job }, timesheets, people, settings });

test("Ed #18: overtime goes on the job it was worked on — Wednesday's last 2.4 h (15:06–17:30) are overtime: B gets 0.9 h at 1.5× (+0.45 h), E 1.1 h at 1.5× and 0.4 h at 2× (+0.95 h); A none", () => {
  const [a, b, e] = ["A", "B", "E"].map((j) => labour(j));
  assert.deepEqual([a.labour, a.overtimeExtra], [250, 0]); // 5 h × $50, no overtime
  assert.deepEqual([b.labour, b.overtimeExtra], [197.5, 22.5]); // (3.5 + 0.45) × $50
  assert.deepEqual([e.labour, e.overtimeExtra], [122.5, 47.5]); // (1.5 + 0.95) × $50
  assert.deepEqual(a.noBurdenRate, ["t"]); // no burden rate yet → pay rate, flagged
  const extras = weekExtras({ person: TECH, week: { start: "2026-11-26" }, timesheets: WEEK, settings: S });
  assert.equal(Math.round([...extras.values()].reduce((x, y) => x + y, 0) * 100) / 100, 1.4); // the week's overtime extra, 1.4 h = $70, all placed
});

test("Ed's fallback (spread): every job hour × 2,090 ÷ 2,020 — job A's 5 h cost $258.66 even though no overtime was worked on it", () => {
  assert.equal(labour("A", { ...S, overtimeJobCost: "spread" }).labour, 258.66); // 5 × 50 × 1.034653…
  assert.equal(labour("A", { ...S, overtimeJobCost: "none" }).labour, 250);
});

test("Ed #18: a 2 h Saturday is paid the 4 h minimum (2 h at 1.5× + 2 h at 2× = $350) — all of it lands on that Saturday's job", () => {
  const sat = [row("2026-11-28", "07:00", "09:00", "D")];
  assert.deepEqual([labour("D", S, sat).labour, labour("D", S, sat).overtimeExtra], [350, 250]); // (2 h + 5 h extra) × $50
});

test("Kat #26: each person's Award — their own setting, else office → Clerks, trade Plumbing → Plumbing, everyone else → Electrical", () => {
  assert.deepEqual([{ isOffice: true }, { trade: "Plumbing" }, { trade: "HVAC" }, { trade: "Electrical" }, { isOffice: true, award: "electrical" }].map(awardOf),
    ["clerks", "plumbing", "electrical", "electrical", "electrical"]);
});

// Thu 24 – Wed 30 Dec 2026: Fri 25 and Mon 28 are public holidays.
const XMAS = { start: "2026-12-24", end: "2026-12-30", payDay: "2026-12-31" };
const week = (person, timesheets, extra = {}) => personWeek({ person, week: XMAS, timesheets, fixes: [], leave: [], certs: [], book: { due: [], held: [] }, receipts: [], signState: "signed", paidRefs: new Set(), settings: S, ...extra });

test("Kat #23, #24: super on the tool allowance and on a public holiday worked — 4 h on Christmas Day at 2.5× ($500) + Mon 28 not worked ($380) + allowances $131.38 → super on $1,011.38 = $121.37", () => {
  const w = week(TECH, [row("2026-12-25", "07:00", "11:00", "X")]);
  assert.equal(w.wages.pay.holiday, 500); // 4 h (the minimum) × $50 × 2.5
  assert.deepEqual(w.allowances.map((l) => [l.name, l.amount, l.superable]), [["tool", 22.31, 22.31], ["industry", 41.41, 41.41], ["licence", 40.29, 40.29], ["all-purpose", 27.37, 27.37]]); // 4 × (104.01 ÷ 38) × 2.5
  assert.deepEqual([w.mealTotal, w.superBase, w.superWage], [20.6, 1011.38, 121.37]); // meal gets no super
});

test("Kat #26: a plumber's pay is done by hand until the Plumbing Award is built — no wages, leave or allowances worked out, flagged; their bonuses still pay", () => {
  const plumber = { ...TECH, id: "p", trade: "Plumbing" };
  const bonus = { personId: "p", ref: "sales:j1", kind: "sales", pay: 100, superAmount: 12, payDay: "2026-12-31" };
  const w = week(plumber, [{ ...row("2026-12-29", "07:00", "15:11", "X"), personId: "p" }], { book: { due: [bonus], held: [] } });
  assert.deepEqual([w.award.key, w.award.byHand, w.wages.total, w.allowances.length, w.superWage, w.bonuses, w.total, w.superTotal], ["plumbing", true, 0, 0, 0, 100, 100, 12]);
  assert.equal(w.problems.find((p) => p.kind === "award-by-hand").text, "Plumbing and Fire Sprinklers Award 2020: the app doesn't pay this Award yet — Kat works out this week's wages, leave and allowances by hand (7.6 h worked). Bonuses are paid as normal (Kat #26)");
});

test("Louise (10 Dec, Kat #26): an HVAC tech is on the Electrical Award with no flag; a trade put back in awardToConfirm is flagged until their Award is set", () => {
  const hvac = { ...TECH, id: "h", trade: "HVAC" };
  const flag = (p, settings = S) => week(p, [{ ...row("2026-12-29", "07:00", "15:11", "X"), personId: "h" }], { settings }).problems.find((x) => x.kind === "award-to-confirm")?.text;
  assert.equal(awardOf(hvac), "electrical");
  assert.equal(flag(hvac), undefined);
  const s = { ...S, awardToConfirm: ["HVAC"] };
  assert.equal(flag(hvac, s), "HVAC tech paid under the Electrical, Electronic and Communications Contracting Award 2020 until Cody confirms their Award (Kat #26)");
  assert.equal(flag({ ...hvac, award: "electrical" }, s), undefined);
});

// The Test Run: Ampy Test Co (made up) through the REAL processes, checked against EXPECTED answers written by hand
// (never from the code). Run: npm run test:scenarios   — or POST /api/test-run on a running server (fresh copy each time).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { openStore } from "../server/store.js";
import { loadSettings, DEFAULTS } from "../server/settings.js";
import { seed, TODAY } from "../server/seed.js";
import { Payroll } from "../server/service.js";

const OFFICE = { id: "office", isAdmin: true };
const U = (id) => ({ id, isAdmin: false });
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

export function freshPayroll(now = TODAY) {
  const dir = mkdtempSync(join(tmpdir(), "payroll-v2-")); const store = openStore(pathToFileURL(dir + "/")); seed(store);
  let clock = now; const P = new Payroll(store, { ...DEFAULTS }, () => clock); P.setNow = (t) => (clock = t); return P;
}

export const SCENARIOS = [
  { name: "Hours: Wren 39.90 h = 38 ordinary + 1.9 at 1.5× → wages $2,246.75", expected: { hours: 39.9, buckets: { ordinary: 38, ot1: 1.9, ot2: 0, weekend: 0, holiday: 0 }, wages: 2246.75 },
    run: (P) => { const w = P.myWeek("wren"); return { hours: w.wages.hours, buckets: w.wages.buckets, wages: w.wages.total }; } },
  { name: "Hours: Jo's Tuesday has a 45-min gap → no lunch taken off → 8.4 h; week 38.8 h → $1,254.40", expected: { tue: 8.4, wages: 1254.4 },
    run: (P) => { const w = P.myWeek("jo"); return { tue: w.wages.days.find((d) => d.day === "2026-12-01").paid, wages: w.wages.total }; } },
  { name: "Hours: Sam 40 weekday h + 4 h Saturday at 1.5× → $2,726.00", expected: { buckets: { ordinary: 38, ot1: 2, ot2: 0, weekend: 4, holiday: 0 }, wages: 2726 },
    run: (P) => { const w = P.myWeek("sam"); return { buckets: w.wages.buckets, wages: w.wages.total }; } },
  { name: "Leave: Tilly's approved annual leave Thursday pays 7.6 h $418 + $73.15 loading, never toward the 38", expected: { leave: 491.15, ordinary: 30.4, total: 2203.33 },
    run: (P) => { const w = P.myWeek("tilly"); return { leave: w.leave.total, ordinary: w.wages.buckets.ordinary, total: w.total }; } },
  { name: "Bonuses due Thu 3 Dec: Wren #4102 full ($189.73 + $189.73), #4088 part ($111.56 + $89.25), 2 reviews ($26.79 each) = $633.85", expected: { lines: [["j4102:wren:sales", 189.73], ["j4102:wren:install", 189.73], ["j4088:wren:sales", 111.56], ["j4088:wren:install", 89.25], ["review:rv1:wren", 26.79], ["review:rv2:wren", 26.79]], bonuses: 633.85, moneyBack: 86.4, total: 2880.6 },
    run: (P) => { const w = P.myWeek("wren"); return { lines: w.lines.filter((l) => l.kind !== "reimbursement").map((l) => [l.ref, l.pay]), bonuses: w.bonuses, moneyBack: w.moneyBack, total: w.total }; } },
  { name: "Bonuses: Jo gets 20% of #4088's part install ($22.31); Sam's HVAC job 48.33% → part ($133.88 × 2); Alex review $26.79 + booking $4.46; Tilly #4130 install only $40.18, #4121 held (not paid yet)", expected: { jo: 22.31, sam: 267.76, alex: 31.25, tilly: 40.18, tillyHeld: ["#4121"], tillyMissedSales: "Subtotal under the $1000 sales minimum" },
    run: (P) => { const t = P.myWeek("tilly"); return { jo: P.myWeek("jo").bonuses, sam: P.myWeek("sam").bonuses, alex: P.myWeek("alex").bonuses, tilly: t.bonuses, tillyHeld: t.held.map((h) => h.jobNumber), tillyMissedSales: t.missed.find((m) => m.kind === "sales").reason }; } },
  { name: "Super: wages 12% on top ($269.61 for Wren); bonus super is inside the bonus ($76.06)", expected: { superWage: 269.61, superBonus: 76.06, superTotal: 345.67 },
    run: (P) => { const w = P.myWeek("wren"); return { superWage: w.superWage, superBonus: w.superBonus, superTotal: w.superTotal }; } },
  { name: "Company: the Thursday draft totals $10,677.65 before tax for 5 people, nobody signed yet", expected: { total: 10677.65, people: 5, signed: 0, state: "draft" },
    run: (P) => { const b = P.buildRun(OFFICE); return { total: b.totals.total, people: b.totals.people, signed: b.totals.signed, state: b.run.state }; } },
  { name: "Hour fix: Jo fixes Wed to 7:00–16:30 (30-min lunch) = 9 h; office approves → 40.2 h → $1,324.80; Jo gets a message", expected: { state: "approved", wed: 9, wages: 1324.8, message: "Your hours for 2026-12-02: Approved — paid as fixed" },
    run: (P) => { const f = P.fixDay(U("jo"), "jo", { day: "2026-12-02", from: "07:00", to: "16:30", lunchMinutes: 30, reason: "forgot to clock off" }); const d = P.decideFix(OFFICE, f.id, { approve: true }); const w = P.myWeek("jo"); return { state: d.state, wed: w.wages.days.find((x) => x.day === "2026-12-02").paid, wages: w.wages.total, message: P.store.all("messages").find((m) => m.personId === "jo").text }; } },
  { name: "Hour fix declined: paid as clocked, with the office's reply on the day", expected: { state: "declined", wed: 7.6, reply: "Declined — paid as clocked" },
    run: (P) => { const f = P.fixDay(U("jo"), "jo", { day: "2026-12-02", from: "07:00", to: "16:30", lunchMinutes: 30, reason: "forgot to clock off" }); const d = P.decideFix(OFFICE, f.id, { approve: false }); const w = P.myWeek("jo"); return { state: d.state, wed: w.wages.days.find((x) => x.day === "2026-12-02").paid, reply: d.reply }; } },
  { name: "Sign-off: can't accept with days still waiting; accept every day, then accept → signed", expected: { refused: "Accept or fix every day first", state: "accepted", total: 2880.6 },
    run: (P) => { let refused = null; try { P.signOff(U("wren"), "wren", { accept: true }); } catch (e) { refused = e.message; } for (const d of ["2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01", "2026-12-02"]) P.acceptDay(U("wren"), "wren", d); const so = P.signOff(U("wren"), "wren", { accept: true }); return { refused, state: so.state, total: so.snapshot.total }; } },
  { name: "Sign-off: Wren challenges #4088's sales line → that $111.56 is held, the rest pays ($2,769.04); office replies → nothing held", expected: { held: ["j4088:wren:sales"], total: 2769.04, after: 2880.6, reply: "Management replied: Checked — the job's cost is right as shown" },
    run: (P) => { for (const d of ["2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01", "2026-12-02"]) P.acceptDay(U("wren"), "wren", d); P.signOff(U("wren"), "wren", { accept: false, challengedRefs: ["j4088:wren:sales"], reason: "The job cost looks too high" }); const w = P.myWeek("wren"); const c = P.store.all("challenges")[0]; P.decideChallenge(OFFICE, c.id, { reply: "Checked — the job's cost is right as shown" }); return { held: w.heldLines.map((l) => l.ref), total: w.total, after: P.myWeek("wren").total, reply: P.store.all("messages").at(-1).text }; } },
  { name: "Not answered by Thu 8 am: hours and money back pay, 6 bonus lines roll to the next Thursday", expected: { state: "not-answered", total: 2246.75, moneyBack: 86.4, rolled: 6, rolledPay: 633.85 },
    run: (P) => { P.setNow("2026-12-03T09:00"); const w = P.myWeek("wren", "2026-12-03"); return { state: w.signState, total: w.total, moneyBack: w.moneyBack, rolled: w.rolledLines.length, rolledPay: Math.round(w.rolledLines.reduce((a, l) => a + l.pay, 0) * 100) / 100 }; } },
  { name: "Leave: Jo's request waits for the office; approve → approved and a message; a request inside the Christmas shutdown is refused; sick leave there is allowed", expected: { before: "with office", after: "approved", refused: "2026-12-21 – 2027-01-08 · Christmas shutdown — no annual leave", sick: "with office", message: "Your time off 2026-12-14 was approved" },
    run: (P) => { const before = P.store.get("leave", "lv2").state; P.decideLeave(OFFICE, "lv2", { approve: true }); let refused = null; try { P.requestLeave(U("jo"), "jo", { kind: "annual", from: "2026-12-22", to: "2026-12-22" }); } catch (e) { refused = e.message; } const sick = P.requestLeave(U("jo"), "jo", { kind: "sick", from: "2026-12-22", to: "2026-12-22" }); return { before, after: P.store.get("leave", "lv2").state, refused, sick: sick.state, message: P.store.all("messages").find((m) => m.kind === "leave").text }; } },
  { name: "Receipts: Jo's $48.90 approved on Wednesday → money back on this Thursday's run; a company-card receipt is filed, never paid back", expected: { jo: 48.9, samCard: "filed", samMoneyBack: 0 },
    run: (P) => { P.decideReceipt(OFFICE, "rc3", { approve: true }); return { jo: P.myWeek("jo").moneyBack, samCard: P.store.get("receipts", "rc2").state, samMoneyBack: P.myWeek("sam").moneyBack }; } },
  { name: "Pay run: approve refuses while people haven't signed; approve anyway with a reason → approved, 5 wage lines + bonus lines locked; the run never rebuilds", expected: { refused: "5 not signed yet — approve anyway with a reason", state: "approved", wageLines: 5, lockedWren: 2880.6, rebuild: "That run is approved — it never changes" },
    run: (P) => { let refused = null; try { P.approveRun(OFFICE, "2026-12-03"); } catch (e) { refused = e.message; } const { run, lines } = P.approveRun(OFFICE, "2026-12-03", { reason: "Cody OK'd it by phone" }); let rebuild = null; try { P.buildRun(OFFICE, "2026-12-03"); } catch (e) { rebuild = e.message; } return { refused, state: run.state, wageLines: lines.filter((l) => l.kind === "wages").length, lockedWren: Math.round(lines.filter((l) => l.personId === "wren" && l.kind !== "reimbursement").reduce((a, l) => a + l.pay, 0) * 100) / 100, rebuild }; } },
  { name: "After approval: a bonus is never paid twice (next week's draft has no #4102 line for Wren); mark entered in Xero → paid", expected: { nextWeekWrenBonuses: 0, state: "paid" },
    run: (P) => { P.approveRun(OFFICE, "2026-12-03", { reason: "test approval" }); P.setNow("2026-12-09T18:00"); const next = P.myWeek("wren", "2026-12-10"); const run = P.markXero(OFFICE, "2026-12-03"); return { nextWeekWrenBonuses: next.bonuses, state: run.state }; } },
  { name: "Changed after payment: #4102's cost goes up after the run is locked → listed with the difference, the paid line unchanged", expected: { changes: [["j4102:wren:sales", 189.73, 0, -189.73], ["j4102:wren:install", 189.73, 0, -189.73]], lockedStays: 189.73 },
    run: (P) => { P.approveRun(OFFICE, "2026-12-03", { reason: "test approval" }); P.store.update("jobs", "j4102", { cost: 2400 }, "office"); const ch = P.changed(OFFICE); return { changes: ch.map((c) => [c.ref, c.paid, c.wouldBe, c.diff]), lockedStays: P.store.all("payLines").find((l) => l.ref === "j4102:wren:sales").pay }; } },
  { name: "Xero sheet: one row per person, CSV has a header + 5 rows, bonuses column already includes super", expected: { rows: 5, csvLines: 6, wrenRow: [38, 1.9, 2246.75, 633.85, 76.06, 86.4] },
    run: (P) => { const x = P.xero(OFFICE, "2026-12-03"); const w = x.rows.find((r) => r.name === "Wren Hale"); return { rows: x.rows.length, csvLines: x.csv.split("\n").length, wrenRow: [w.ordinary, w.ot1, w.wages, w.bonuses, w.superInBonuses, w.moneyBack] }; } },
  { name: "Payslips: after approval Wren's payslip shows $2,880.60 (money back on top, not inside) and year to date", expected: { total: 2880.6, moneyBack: 86.4, ytd: 2880.6, tax: 823.82 },
    run: (P) => { P.approveRun(OFFICE, "2026-12-03", { reason: "test approval" }); const s = P.payslips(U("wren"), "wren")[0]; return { total: s.total, moneyBack: s.moneyBack, ytd: s.ytd, tax: P.myWeek("wren").tax }; } },
  { name: "Privacy: staff can't read another person's week or office pages; the office can", expected: { other: "You can only see your own", office: "Only the office can do that", ok: true },
    run: (P) => { let other = null, office = null; try { P.mustBeSelfOrOffice(U("jo"), "wren"); } catch (e) { other = e.message; } try { P.buildRun(U("jo")); } catch (e) { office = e.message; } return { other, office, ok: Boolean(P.myWeek("wren")) }; } },
  { name: "Audit: every change is logged with who, before and after; nothing is ever deleted", expected: { logged: true, hasBefore: true, rowsStay: true },
    run: (P) => { const n = P.store.all("audit").length; P.decideReceipt(OFFICE, "rc3", { approve: false, reason: "Not a work receipt" }); const a = P.store.all("audit").slice(n); return { logged: a.some((x) => x.action === "update receipts" && x.who === "office"), hasBefore: a.some((x) => x.before && x.before.state === "with office" && x.after.state === "declined"), rowsStay: Boolean(P.store.get("receipts", "rc3")) }; } },
];

export async function runScenarios({ fresh = true, log = false } = {}) {
  const results = [];
  for (const sc of SCENARIOS) {
    const P = freshPayroll();
    let got, error = null; try { got = await sc.run(P); } catch (e) { error = e.message; }
    const ok = !error && same(got, sc.expected);
    results.push({ name: sc.name, ok, expected: sc.expected, got: error ? `error: ${error}` : got });
    if (log) console.log(`  ${ok ? "✓" : "✗"} ${sc.name}${ok ? "" : ` — should be ${JSON.stringify(sc.expected)}, got ${JSON.stringify(error ? "error: " + error : got)}`}`);
  }
  const passed = results.filter((r) => r.ok).length;
  return { passed, failed: results.length - passed, total: results.length, results };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const r = await runScenarios({ log: true });
  console.log(`\nAmpy Payroll v2 Test Run: ${r.passed} of ${r.total} passed${r.failed ? ` — ${r.failed} failed` : ""}`);
  process.exit(r.failed ? 1 : 0);
}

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
  { name: "Leave: Tilly's approved annual leave Thursday pays 7.6 h $418 + $73.15 loading, never toward the 38", expected: { leave: 491.15, ordinary: 30.4, total: 2252.44 }, // 1,672 wages + 491.15 leave + 89.29 (#4170 install)
    run: (P) => { const w = P.myWeek("tilly"); return { leave: w.leave.total, ordinary: w.wages.buckets.ordinary, total: w.total }; } },
  { name: "Bonuses due Thu 3 Dec: Wren #4102 full ($189.73 + $189.73), #4088 part ($111.56 + $89.25), 2 reviews ($26.79 each) = $633.85", expected: { lines: [["j4102:wren:sales", 189.73], ["j4102:wren:install", 189.73], ["j4088:wren:sales", 111.56], ["j4088:wren:install", 89.25], ["review:rv1:wren", 26.79], ["review:rv2:wren", 26.79]], bonuses: 633.85, moneyBack: 86.4, total: 2880.6 },
    run: (P) => { const w = P.myWeek("wren"); return { lines: w.lines.filter((l) => l.kind !== "reimbursement").map((l) => [l.ref, l.pay]), bonuses: w.bonuses, moneyBack: w.moneyBack, total: w.total }; } },
  { name: "Bonuses: Jo gets 20% of #4088's part install ($22.31); Sam's HVAC job 48.33% → part ($133.88 × 2); Alex review $26.79 + booking $4.46; Tilly's $900 #4130 earns nothing, #4170 install $89.29, #4121 (not paid) and #4155 (recall) held", expected: { jo: 22.31, sam: 267.76, alex: 31.25, tilly: 89.29, tillyHeld: ["#4121", "#4155"], tillyMissedSales: "Job under the $1000 minimum (before GST)" },
    run: (P) => { const t = P.myWeek("tilly"); return { jo: P.myWeek("jo").bonuses, sam: P.myWeek("sam").bonuses, alex: P.myWeek("alex").bonuses, tilly: t.bonuses, tillyHeld: t.held.map((h) => h.jobNumber), tillyMissedSales: t.missed.find((m) => m.kind === "sales").reason }; } },
  { name: "Super: wages 12% on top ($269.61 for Wren); bonus super is inside the bonus ($76.06)", expected: { superWage: 269.61, superBonus: 76.06, superTotal: 345.67 },
    run: (P) => { const w = P.myWeek("wren"); return { superWage: w.superWage, superBonus: w.superBonus, superTotal: w.superTotal }; } },
  { name: "Company: the Thursday draft totals $10,726.76 before tax for 5 people (the owner isn't in the pay run), nobody signed yet", expected: { total: 10726.76, people: 5, signed: 0, state: "draft" },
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

// ---- 3 Dec 2026 meeting notes, group 1 (answers worked out by hand) ----
const KIT = { id: "kit", name: "Kit Rowe", role: "Electrician (contractor)", trade: "Electrical", rate: 0, rank: "qualified", employmentType: "contractor", email: "kit@example.com" };
const card = (P, who, job) => P.bonusCards(U(who), who).find((c) => c.jobId === job);
SCENARIOS.push(
  { name: "Minimum $1,000 for BOTH jars: Tilly's $900 job #4130 earns no sale and no install bonus, with the reason", expected: { lines: 0, missed: [["sales", "Job under the $1000 minimum (before GST)"]] },
    run: (P) => { const r = P.book().results.j4130; return { lines: r.lines.length, missed: r.missed.map((m) => [m.kind, m.reason]) }; } },
  { name: "Owner never earns: #4170 sold by the owner → no sale bonus for anyone; the owner's hours drop out so Tilly gets the whole $100 install jar ($89.29 + $10.71 super); the owner's booking earns nothing and the owner isn't in the pay run", expected: { lines: [["j4170:tilly:install", 100, 89.29, 10.71]], ownerInPayRun: false, ownerBookings: 0 },
    run: (P) => { const bk = P.book(); return { lines: bk.due.filter((l) => l.jobId === "j4170").map((l) => [l.ref, l.pot, l.pay, l.superAmount]), ownerInPayRun: P.staff().some((p) => p.id === "owner"), ownerBookings: bk.due.filter((l) => l.personId === "owner").length }; } },
  { name: "Contractors: bonus yes, super no — Kit sells + installs a $3,000 job at 70% → $150 + $150, all pay, $0 super; no wages or leave here", expected: { lines: [["sales", 150, 150, 0], ["install", 150, 150, 0]], total: 300, superTotal: 0, leave: "Contractors don't get leave" },
    run: (P) => { P.store.insert("people", KIT, "test"); P.store.insert("jobs", { id: "j4180", number: "#4180", trade: "Electrical", subtotal: 3000, cost: 600, soldById: "kit", hoursByPerson: { kit: 5 }, finishedOn: "2026-10-29", paidOn: "2026-11-01" }, "test"); const w = P.myWeek("kit"); let leave = null; try { P.requestLeave(U("kit"), "kit", { kind: "annual", from: "2026-12-14", to: "2026-12-14" }); } catch (e) { leave = e.message; } return { lines: w.lines.map((l) => [l.kind, l.pot, l.pay, l.superAmount]), total: w.total, superTotal: w.superTotal, leave }; } },
  { name: "CSR booking bonus: only NEW SALES jobs, once per job — of Alex's 5 bookings only #4140 pays ($4.46); install, cancelled, repeat and (Free) earn nothing", expected: { refs: [["booking:bk1", "#4140", 4.46]] },
    run: (P) => ({ refs: P.book().due.filter((l) => l.kind === "booking").map((l) => [l.ref, l.jobNumber, l.pay]) }) },
  { name: "Membership sold on the job lowers the target 2.5 points: #4088 at 63.33% now passes 62.5% → full jars (Wren $133.93 + $107.14, Jo $26.79)", expected: { target: 62.5, floor: 52.5, wren: [["sales", 133.93], ["install", 107.14]], jo: 26.79 },
    run: (P) => { P.store.update("jobs", "j4088", { membershipSold: true }, "test"); const r = P.book().results.j4088; return { target: r.target, floor: r.floor, wren: r.lines.filter((l) => l.personId === "wren").map((l) => [l.kind, l.pay]), jo: r.lines.find((l) => l.personId === "jo").pay }; } },
  { name: "Receipts go on the job's cost (ex GST): Wren's $86.40 on #4102 → cost $978.55, 66.98%; approving Jo's $48.90 on #4088 → cost $844.45, 61.85% → Wren's sale jar 68.5% = $91.74", expected: { cost4102: 978.55, margin4102: 66.98, cost4088: 844.45, margin4088: 61.85, wrenSales4088: 91.74 },
    run: (P) => { const a = P.book().results.j4102; P.decideReceipt(OFFICE, "rc3", { approve: true }); const b = P.book().results.j4088; return { cost4102: a.cost, margin4102: a.margin, cost4088: b.cost, margin4088: b.margin, wrenSales4088: b.lines.find((l) => l.personId === "wren" && l.kind === "sales").pay }; } },
  { name: "Old system jobs never earn: Wren's #1950 → no lines, reason given", expected: { lines: 0, reason: "Old system job (before #2000) — never earns a bonus" },
    run: (P) => { const r = P.book().results.j1950; return { lines: r.lines.length, reason: r.reason }; } },
  { name: "Recall: #4155 frozen while open (30 days long over); office releases with a $150 fix → cost $750, 61.15% → 61.5% of each $130 jar = $79.95 ($71.38 pay), pays Thu 3 Dec; Tilly told", expected: { before: "Recall open — frozen until an admin releases it", payDay: "2026-12-03", margin: 61.15, lines: [["sales", 79.95, 71.38], ["install", 79.95, 71.38]], tillyBonuses: 232.05, message: "Recall on job #4155 is fixed — your bonus is released (pays 2026-12-03)" },
    run: (P) => { const before = P.book().results.j4155.reason; const { bonus } = P.releaseRecall(OFFICE, "j4155", { extraCost: 150, note: "New smoke alarm" }); return { before, payDay: bonus.payDay, margin: bonus.margin, lines: bonus.lines.map((l) => [l.kind, l.pot, l.pay]), tillyBonuses: P.myWeek("tilly").bonuses, message: P.store.all("messages").find((m) => m.kind === "recall").text }; } },
  { name: "Today's hours can't be fixed until the day is over: at noon Jo (clocked on till 3:06 pm) can't fix Wednesday; nobody can fix tomorrow; at 6 pm Jo can", expected: { early: "Today's hours can't be fixed until the day is over", future: "That day hasn't happened yet", later: "with office" },
    run: (P) => { const fix = { day: "2026-12-02", from: "07:00", to: "16:30", lunchMinutes: 30, reason: "forgot to clock off" }; let early = null, future = null; P.setNow("2026-12-02T12:00"); try { P.fixDay(U("jo"), "jo", fix); } catch (e) { early = e.message; } try { P.fixDay(U("jo"), "jo", { ...fix, day: "2026-12-03" }); } catch (e) { future = e.message; } P.setNow("2026-12-02T18:00"); return { early, future, later: P.fixDay(U("jo"), "jo", fix).state }; } },
  { name: "Public holidays not worked are paid: Christmas week — Fri 25 Dec and Mon 28 Dec at 7.6 h × $55 = $418 each for Wren", expected: { lines: [["2026-12-25", 7.6, 418], ["2026-12-28", 7.6, 418]] },
    run: (P) => ({ lines: P.myWeek("wren", "2026-12-31").leave.lines.filter((l) => l.kind === "public-holiday").map((l) => [l.day, l.hours, l.amount]) }) },
  { name: "Leave balances: Tilly 45.6 h annual / 30.4 h sick at 19 Nov + 1 week built up − 7.6 h annual taken → 40.92 / 31.86; Wren unchanged at 60.8 / 38; contractors have none", expected: { tilly: [40.92, 31.86], wren: [60.8, 38], kit: null },
    run: (P) => { P.store.insert("people", KIT, "test"); const t = P.leaveBalance(OFFICE, "tilly"), w = P.leaveBalance(OFFICE, "wren"); return { tilly: [t.annual, t.sick], wren: [w.annual, w.sick], kit: P.leaveBalance(OFFICE, "kit") }; } },
  { name: "Job card: one card per job (sale + install together) with \"was / now\" and the stage tracker — Wren's #4088 sale was $150 now $124.95, install was $120 now $99.96, three stages done, Bonus Paid next", expected: { group: "this-week", lines: [["sales", 150, 124.95], ["install", 120, 99.96]], stage: [true, true, true, false], current: "bonus" },
    run: (P) => { const c = card(P, "wren", "j4088"); return { group: c.group, lines: c.lines.map((l) => [l.kind, l.fullPot, l.pot]), stage: c.stage.map((x) => x.done), current: c.stage.find((x) => x.current).key }; } },
  { name: "Missed folder: Wren's #1950 shows under Missed with its reason, and can be archived", expected: { before: "missed", after: "archived" },
    run: (P) => { const before = card(P, "wren", "j1950").group; P.archiveMissed(U("wren"), "wren", "j1950"); return { before, after: card(P, "wren", "j1950").group }; } },
  { name: "Held shows the Thursday it could pay: #4121 paid 30 Nov → 30-day hold ends Wed 30 Dec → could pay Thu 31 Dec; #4155's card says Recall Open", expected: { group: "held", payDay: "2026-12-31", hold: "ends 2026-12-30", recall: ["held", "Recall Open", true] },
    run: (P) => { P.store.update("jobs", "j4121", { paidOn: "2026-11-30" }, "test"); const c = card(P, "tilly", "j4121"), r = card(P, "tilly", "j4155"); const h = r.stage.find((x) => x.key === "hold"); return { group: c.group, payDay: c.payDay, hold: c.stage.find((x) => x.key === "hold").detail, recall: [r.group, h.label, h.blocked] }; } },
);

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

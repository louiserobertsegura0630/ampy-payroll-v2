// The processes, as actions on the store. Every action: checks who may do it, applies the rule, logs it, and (where
// Finance would text or email) writes a message to the `messages` table instead of sending anything.
import { payWeekOf, addDays, thursdayFrom, dayOf, round2 } from "./rules/dates.js";
import { bonusBook, personWeek, lockLines, changedAfterPayment, xeroRows, xeroCsv, weekDaysOf } from "./rules/payrun.js";
import { signOffState } from "./rules/signoff.js";
import { leaveAllowed } from "./rules/leave.js";
import { hoursBetween } from "./rules/dates.js";
import { taxEstimate } from "./rules/tax.js";

export class Payroll {
  constructor(store, settings, clock = () => new Date().toISOString().slice(0, 16)) { this.store = store; this.s = settings; this.clock = clock; }
  now() { return this.clock(); }
  person(id) { const p = this.store.get("people", id); if (!p) throw err(404, "Person not found"); return p; }
  staff() { return this.store.find("people", (p) => !p.isAdmin); }
  week(day = dayOf(this.now())) { return payWeekOf(day); }
  weekFor(payDay) { return { start: addDays(payDay, -7), end: addDays(payDay, -1), payDay }; }

  // ---- who may do what (pretend auth: the x-user header)
  mustBeOffice(user) { if (!user?.isAdmin) throw err(403, "Only the office can do that"); }
  mustBeSelfOrOffice(user, personId) { if (!user?.isAdmin && user?.id !== personId) throw err(403, "You can only see your own"); }

  // ---- the book of every bonus, with what's already paid
  book() { const s = this.store; return bonusBook({ jobs: s.all("jobs"), people: s.all("people"), reviews: s.all("reviews"), memberships: s.all("memberships"), bookings: s.all("bookings"), settings: this.s }); }
  paidRefs() { const approved = new Set(this.store.find("payRuns", (r) => r.state !== "draft").map((r) => r.id)); return new Set(this.store.find("payLines", (l) => approved.has(l.runId)).map((l) => l.ref)); }
  certsFor(personId) { return this.store.find("hourFixes", (f) => f.personId === personId && f.kind === "certificate").map((f) => f.day); }

  /** One person's week as My Pay shows it. */
  myWeek(personId, payDay = this.week().payDay) {
    const p = this.person(personId), week = this.weekFor(payDay), days = weekDaysOf(week), st = this.store;
    const run = st.find("payRuns", (r) => r.payDay === payDay)[0];
    const signOff = st.find("signOffs", (x) => x.personId === personId && x.payDay === payDay)[0] ?? null;
    const signState = signOffState(signOff, week, this.now(), this.s);
    const w = personWeek({
      person: p, week, settings: this.s, book: this.book(), paidRefs: this.paidRefs(), signOff, signState,
      timesheets: st.find("timesheets", (t) => t.personId === personId && days.includes(dayOf(t.from))),
      fixes: st.find("hourFixes", (f) => f.personId === personId && f.state === "approved" && f.kind === "fix"),
      leave: st.find("leave", (l) => l.personId === personId), certs: this.certsFor(personId),
      receipts: st.all("receipts"), adjustments: st.find("changes", (c) => c.state === "adjust"),
    });
    const dayStates = days.map((day) => { const fix = st.find("hourFixes", (f) => f.personId === personId && f.day === day && f.kind === "fix").pop(); const acc = st.find("hourFixes", (f) => f.personId === personId && f.day === day && f.kind === "accept").pop(); return { day, state: fix ? fix.state : acc ? "accepted" : "waiting", fix: fix ?? null }; });
    const held = this.book().held.filter((h) => h.personId === personId), missed = this.book().missed.filter((m) => m.personId === personId);
    const locked = Boolean(run && run.state !== "draft");
    if (locked) { // an approved run never changes: read the LOCKED lines, not a fresh plan
      const mine = st.find("payLines", (l) => l.runId === run.id && l.personId === personId);
      const wagesLine = mine.find((l) => l.kind === "wages"); const leaveL = mine.filter((l) => ["leave", "leave-loading"].includes(l.kind)); const rest = mine.filter((l) => !["wages", "leave", "leave-loading"].includes(l.kind));
      const bonuses = round2(rest.filter((l) => ["sales", "install", "review", "membership", "booking"].includes(l.kind)).reduce((a, l) => a + l.pay, 0));
      const moneyBack = round2(rest.filter((l) => l.kind === "reimbursement").reduce((a, l) => a + l.pay, 0));
      const adjustments = round2(rest.filter((l) => l.kind === "adjustment").reduce((a, l) => a + l.pay, 0));
      const leaveTotal = round2(leaveL.reduce((a, l) => a + l.pay, 0));
      const total = round2((wagesLine?.pay ?? 0) + leaveTotal + bonuses + adjustments);
      const superBonus = round2(rest.reduce((a, l) => a + (l.superAmount || 0), 0)), superWage = wagesLine?.superAmount ?? 0;
      const tax = taxEstimate(total, this.s);
      return { ...w, wages: { ...w.wages, ...(wagesLine?.snapshot ?? {}), total: wagesLine?.pay ?? 0 }, leave: { ...w.leave, lines: leaveL.map((l) => l.snapshot), total: leaveTotal }, lines: rest, heldLines: [], rolledLines: [], bonuses, moneyBack, adjustments, total, superWage, superBonus, superTotal: round2(superWage + superBonus), tax, net: round2(total - tax), dayStates, signOff, held, missed, run: { id: run.id, state: run.state }, locked: true };
    }
    return { ...w, dayStates, signOff, held, missed, run: run ? { id: run.id, state: run.state } : null, locked };
  }

  // ---- hours: accept a day, fix a day, office decides
  acceptDay(user, personId, day) { this.mustBeSelfOrOffice(user, personId); this.lockCheck(day); return this.store.insert("hourFixes", { personId, day, kind: "accept", state: "accepted" }, user.id); }
  fixDay(user, personId, { day, from, to, lunchMinutes = 0, reason }) {
    this.mustBeSelfOrOffice(user, personId); this.lockCheck(day);
    if (!reason || reason.trim().length < 3) throw err(400, "Say why, so the office knows");
    const hours = round2(hoursBetween(`${day}T${from}`, `${day}T${to}`) - lunchMinutes / 60);
    if (!(hours > 0)) throw err(400, "Clock out must be after clock in");
    const byOffice = user.isAdmin && user.id !== personId;
    return this.store.insert("hourFixes", { personId, day, kind: "fix", from, to, lunchMinutes, hours, reason, state: byOffice ? "approved" : "with office", decidedBy: byOffice ? user.id : null }, user.id);
  }
  decideFix(user, fixId, { approve, reply }) {
    this.mustBeOffice(user); const f = this.store.get("hourFixes", fixId); if (!f || f.state !== "with office") throw err(400, "Nothing to decide");
    const row = this.store.update("hourFixes", fixId, { state: approve ? "approved" : "declined", reply: reply || (approve ? "Approved — paid as fixed" : "Declined — paid as clocked"), decidedBy: user.id, decidedAt: this.now() }, user.id);
    this.message(f.personId, "hour-fix", `Your hours for ${f.day}: ${row.reply}`); return row;
  }
  lockCheck(day) { const run = this.store.find("payRuns", (r) => r.payDay === payWeekOf(day).payDay && r.state !== "draft")[0]; if (run) throw err(409, "That week's pay is approved — ask the office to change it"); }

  // ---- sign-off
  signOff(user, personId, { accept, challengedRefs = [], reason = "" }) {
    this.mustBeSelfOrOffice(user, personId); if (user.id !== personId) throw err(403, "Only the person can sign their own week");
    const week = this.week(); const w = this.myWeek(personId, week.payDay);
    if (!["open"].includes(w.signState)) throw err(409, w.signState === "not-yet" ? "Sign-off opens Wednesday evening" : w.signState === "not-answered" ? "Sign-off closed for this week" : "Already answered");
    if (accept && w.dayStates.some((d) => d.state === "waiting" && w.wages.days.find((x) => x.day === d.day)?.paid > 0)) throw err(409, "Accept or fix every day first");
    if (!accept && (!challengedRefs.length || reason.trim().length < 5)) throw err(400, "Pick the line and say why");
    const row = this.store.insert("signOffs", { personId, payDay: week.payDay, state: accept ? "accepted" : "challenged", challengedRefs, reason, at: this.now(), snapshot: { total: w.total, hours: w.wages.hours } }, user.id);
    if (!accept) for (const ref of challengedRefs) this.store.insert("challenges", { personId, payDay: week.payDay, ref, reason, state: "open" }, user.id);
    return row;
  }
  decideChallenge(user, challengeId, { reply, adjustAmount = 0 }) {
    this.mustBeOffice(user); const c = this.store.get("challenges", challengeId); if (!c || c.state !== "open") throw err(400, "Nothing to decide");
    if (!reply || reply.trim().length < 3) throw err(400, "A reply is required");
    const row = this.store.update("challenges", challengeId, { state: "answered", reply, adjustAmount, decidedBy: user.id, decidedAt: this.now() }, user.id);
    if (adjustAmount) this.store.insert("changes", { personId: c.personId, payDay: this.nextOpenPayDay(c.payDay), amount: adjustAmount, reason: `Challenge ${c.ref}: ${reply}`, state: "adjust" }, user.id);
    const so = this.store.find("signOffs", (x) => x.personId === c.personId && x.payDay === c.payDay)[0];
    if (so && !this.store.find("challenges", (x) => x.personId === c.personId && x.payDay === c.payDay && x.state === "open").length) this.store.update("signOffs", so.id, { challengedRefs: [] }, user.id); // nothing held any more
    this.message(c.personId, "challenge", `Management replied: ${reply}`); return row;
  }
  nextOpenPayDay(payDay) { const run = this.store.find("payRuns", (r) => r.payDay === payDay && r.state !== "draft")[0]; return run ? addDays(payDay, 7) : payDay; }

  // ---- leave
  requestLeave(user, personId, req) {
    this.mustBeSelfOrOffice(user, personId);
    const ok = leaveAllowed(req, this.store.all("blockedPeriods")); if (!ok.ok) throw err(400, ok.reason);
    if (req.kind !== "sick" && req.kind !== "carers" && req.from < dayOf(this.now())) throw err(400, "Only sick / carer's leave can start in the past");
    const byOffice = user.isAdmin && user.id !== personId;
    return this.store.insert("leave", { personId, ...req, state: byOffice ? "approved" : "with office", decidedBy: byOffice ? user.id : null }, user.id);
  }
  decideLeave(user, leaveId, { approve, reason = "" }) {
    this.mustBeOffice(user); const l = this.store.get("leave", leaveId); if (!l || l.state !== "with office") throw err(400, "Nothing to decide");
    if (!approve && reason.trim().length < 3) throw err(400, "A reason is required to decline");
    const row = this.store.update("leave", leaveId, { state: approve ? "approved" : "declined", reason, decidedBy: user.id, decidedAt: this.now() }, user.id);
    this.message(l.personId, "leave", `Your time off ${l.from}${l.to && l.to !== l.from ? " – " + l.to : ""} was ${approve ? "approved" : "declined" + (reason ? ": " + reason : "")}`); return row;
  }

  // ---- receipts
  submitReceipt(user, personId, r) { this.mustBeSelfOrOffice(user, personId); if (!(r.total > 0)) throw err(400, "Total must be more than $0"); return this.store.insert("receipts", { personId, ...r, state: r.paidWith === "card" ? "filed" : "with office" }, user.id); }
  decideReceipt(user, receiptId, { approve, reason = "" }) {
    this.mustBeOffice(user); const r = this.store.get("receipts", receiptId); if (!r || r.state !== "with office") throw err(400, "Nothing to decide");
    if (!approve && reason.trim().length < 3) throw err(400, "A reason is required to decline");
    return this.store.update("receipts", receiptId, { state: approve ? "approved" : "declined", reason, decidedOn: dayOf(this.now()), decidedBy: user.id }, user.id);
  }

  // ---- the pay run
  buildRun(user, payDay = this.week().payDay) {
    this.mustBeOffice(user);
    let run = this.store.find("payRuns", (r) => r.payDay === payDay)[0];
    if (run && run.state !== "draft") throw err(409, "That run is approved — it never changes");
    const weeks = this.staff().map((p) => this.myWeek(p.id, payDay));
    const totals = { total: round2(weeks.reduce((a, w) => a + w.total, 0)), superTotal: round2(weeks.reduce((a, w) => a + w.superTotal, 0)), moneyBack: round2(weeks.reduce((a, w) => a + w.moneyBack, 0)), people: weeks.length, signed: weeks.filter((w) => w.signState === "accepted").length };
    run = run ? this.store.update("payRuns", run.id, { totals, builtAt: this.now() }, user.id) : this.store.insert("payRuns", { payDay, state: "draft", totals, builtAt: this.now() }, user.id);
    return { run, weeks, totals, problems: weeks.flatMap((w) => [...w.heldLines.map((l) => ({ person: w.name, kind: "challenged", ref: l.ref })), ...(w.wages.noRate && !w.wages.offPayroll ? [{ person: w.name, kind: "no pay rate" }] : [])]) };
  }
  /** Read the run: an approved / paid run shows its LOCKED figures; a draft (or none yet) is built fresh. */
  viewRun(user, payDay = this.week().payDay) {
    this.mustBeOffice(user);
    const run = this.store.find("payRuns", (r) => r.payDay === payDay)[0];
    if (!run || run.state === "draft") return this.buildRun(user, payDay);
    const weeks = this.staff().map((p) => this.myWeek(p.id, payDay));
    return { run, weeks, totals: { ...run.totals, signed: weeks.filter((w) => w.signState === "accepted").length }, problems: [] };
  }
  approveRun(user, payDay, { reason = "" } = {}) {
    this.mustBeOffice(user); const built = this.buildRun(user, payDay);
    const unsigned = built.weeks.filter((w) => w.signState !== "accepted");
    if (unsigned.length && reason.trim().length < 5) throw err(409, `${unsigned.length} not signed yet — approve anyway with a reason`);
    const run = this.store.update("payRuns", built.run.id, { state: "approved", approvedAt: this.now(), approvedBy: user.id, approveAnywayReason: unsigned.length ? reason : null, snapshot: built.weeks.map((w) => ({ personId: w.personId, total: w.total, hours: w.wages.hours })) }, user.id);
    for (const l of lockLines(run, built.weeks)) this.store.insert("payLines", l, user.id);
    for (const w of built.weeks) this.message(w.personId, "payslip", `Your pay for ${payDay} is approved: ${w.total.toFixed(2)} before tax`);
    return { run, lines: this.store.find("payLines", (l) => l.runId === run.id) };
  }
  markXero(user, payDay) { this.mustBeOffice(user); const run = this.store.find("payRuns", (r) => r.payDay === payDay && r.state === "approved")[0]; if (!run) throw err(409, "Approve the run first"); return this.store.update("payRuns", run.id, { state: "paid", xeroEnteredAt: this.now(), xeroEnteredBy: user.id }, user.id); }
  xero(user, payDay) { this.mustBeOffice(user); const run = this.store.find("payRuns", (r) => r.payDay === payDay)[0]; const weeks = this.staff().map((p) => this.myWeek(p.id, payDay)); const rows = xeroRows(weeks); return { state: run?.state ?? "not built", rows, csv: xeroCsv(rows), note: "Bonuses already include super — never add super on top of them." }; }
  changed(user) { this.mustBeOffice(user); return changedAfterPayment(this.store.all("payLines"), this.book()); }
  payslips(user, personId) {
    this.mustBeSelfOrOffice(user, personId); const fy = `${dayOf(this.now()) < `${dayOf(this.now()).slice(0, 4)}-${this.s.financialYearStart}` ? Number(dayOf(this.now()).slice(0, 4)) - 1 : dayOf(this.now()).slice(0, 4)}-${this.s.financialYearStart}`;
    const runs = this.store.find("payRuns", (r) => r.state !== "draft" && r.payDay >= fy).sort((a, b) => a.payDay.localeCompare(b.payDay));
    let ytd = 0; const slips = runs.map((r) => { const lines = this.store.find("payLines", (l) => l.runId === r.id && l.personId === personId); const total = round2(lines.filter((l) => l.kind !== "reimbursement").reduce((a, l) => a + l.pay, 0)); ytd = round2(ytd + total); return { payDay: r.payDay, total, moneyBack: round2(lines.filter((l) => l.kind === "reimbursement").reduce((a, l) => a + l.pay, 0)), lines, ytd }; });
    return slips.reverse();
  }
  message(personId, kind, text) { this.store.insert("messages", { personId, kind, text, channel: "text", state: "logged (prototype never sends)" }, "system"); }
}

export function err(status, message) { const e = new Error(message); e.status = status; return e; }

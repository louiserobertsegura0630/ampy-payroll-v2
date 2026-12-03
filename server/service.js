// The processes, as actions on the store. Every action: checks who may do it, applies the rule, logs it, and (where
// Finance would text or email) writes a message to the `messages` table instead of sending anything.
import { payWeekOf, addDays, thursdayFrom, dayOf, round2 } from "./rules/dates.js";
import { bonusBook, personWeek, lockLines, changedAfterPayment, xeroRows, xeroCsv, weekDaysOf } from "./rules/payrun.js";
import { signOffState } from "./rules/signoff.js";
import { leaveAllowed, leaveBalance, getsLeave } from "./rules/leave.js";
import { jobBonus } from "./rules/bonus.js";
import { closeOpenDays, shortDays } from "./rules/clockout.js";
import { scorecard, growMyPay, teamBoardFor } from "./rules/scorecard.js";
import { taxHolding } from "./rules/taxholding.js";
import { hoursBetween } from "./rules/dates.js";
import { taxEstimate } from "./rules/tax.js";

export class Payroll {
  constructor(store, settings, clock = () => new Date().toISOString().slice(0, 16)) { this.store = store; this.s = settings; this.clock = clock; }
  now() { return this.clock(); }
  person(id) { const p = this.store.get("people", id); if (!p) throw err(404, "Person not found"); return p; }
  staff() { return this.store.find("people", (p) => !p.isAdmin && !p.isOwner); } // the owner is never paid through the pay run
  week(day = dayOf(this.now())) { return payWeekOf(day); }
  weekFor(payDay) { return { start: addDays(payDay, -7), end: addDays(payDay, -1), payDay }; }

  // ---- who may do what (pretend auth: the x-user header)
  mustBeOffice(user) { if (!user?.isAdmin) throw err(403, "Only the office can do that"); }
  mustBeSelfOrOffice(user, personId) { if (!user?.isAdmin && user?.id !== personId) throw err(403, "You can only see your own"); }

  // ---- the book of every bonus, with what's already paid
  /** Timesheets as the pay rules see them: open day-clock rows closed at their proven finish ("forgot to clock out"). */
  sheets(personId = null) {
    const st = this.store, out = [];
    for (const p of st.all("people")) { if (personId && p.id !== personId) continue; out.push(...closeOpenDays({ rows: st.find("timesheets", (t) => t.personId === p.id), now: this.now(), person: p, settings: this.s }).rows); }
    return out;
  }
  book() { const s = this.store; return bonusBook({ jobs: s.all("jobs"), people: s.all("people"), reviews: s.all("reviews"), memberships: s.all("memberships"), bookings: s.all("bookings"), receipts: s.all("receipts"), timesheets: this.sheets(), settings: this.s }); }
  paidRefs() { const approved = new Set(this.store.find("payRuns", (r) => r.state !== "draft").map((r) => r.id)); return new Set(this.store.find("payLines", (l) => approved.has(l.runId)).map((l) => l.ref)); }
  certsFor(personId) { return this.store.find("hourFixes", (f) => f.personId === personId && f.kind === "certificate").map((f) => f.day); }

  /** One person's week as My Pay shows it. */
  myWeek(personId, payDay = this.week().payDay) {
    const p = this.person(personId), week = this.weekFor(payDay), days = weekDaysOf(week), st = this.store;
    const run = st.find("payRuns", (r) => r.payDay === payDay)[0];
    const signOff = st.find("signOffs", (x) => x.personId === personId && x.payDay === payDay)[0] ?? null;
    const signState = signOffState(signOff, week, this.now(), this.s);
    const closed = closeOpenDays({ rows: st.find("timesheets", (t) => t.personId === personId), now: this.now(), person: p, settings: this.s });
    const w = personWeek({
      person: p, week, settings: this.s, book: this.book(), paidRefs: this.paidRefs(), signOff, signState,
      timesheets: closed.rows.filter((t) => days.includes(dayOf(t.from))),
      fixes: st.find("hourFixes", (f) => f.personId === personId && f.state === "approved" && f.kind === "fix"),
      leave: st.find("leave", (l) => l.personId === personId), certs: this.certsFor(personId),
      receipts: st.all("receipts"), adjustments: st.find("changes", (c) => c.state === "adjust"),
    });
    const dayStates = days.map((day) => { const fix = st.find("hourFixes", (f) => f.personId === personId && f.day === day && f.kind === "fix").pop(); const acc = st.find("hourFixes", (f) => f.personId === personId && f.day === day && f.kind === "accept").pop(); return { day, state: fix ? fix.state : acc ? "accepted" : "waiting", fix: fix ?? null }; });
    const held = this.book().held.filter((h) => h.personId === personId), missed = this.book().missed.filter((m) => m.personId === personId);
    const leaveDaysList = (w.leave.lines || []).map((l) => l.day);
    w.proven = closed.proven.filter((x) => days.includes(x.day));
    w.shortDays = shortDays({ days: w.wages.days, leaveDays: leaveDaysList, settings: this.s }).map((d) => ({ ...d, note: st.find("dayNotes", (n) => n.personId === personId && n.day === d.day).pop()?.note ?? null }));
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
  acceptDay(user, personId, day) { this.mustBeSelfOrOffice(user, personId); this.dayOverCheck(personId, day); this.lockCheck(day); return this.store.insert("hourFixes", { personId, day, kind: "accept", state: "accepted" }, user.id); }
  fixDay(user, personId, { day, from, to, lunchMinutes = 0, reason }) {
    this.mustBeSelfOrOffice(user, personId); this.dayOverCheck(personId, day); this.lockCheck(day);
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
  /** A day can be accepted or fixed only once it is over: a past date, or today after the person has clocked off. */
  dayOverCheck(personId, day) {
    const now = this.now(), today = dayOf(now);
    if (day > today) throw err(409, "That day hasn't happened yet");
    if (day < today) return;
    const rows = this.store.find("timesheets", (t) => t.personId === personId && dayOf(t.from) === day);
    if (!rows.length || rows.some((t) => !t.to || t.to > now)) throw err(409, "Today's hours can't be fixed until the day is over");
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
    if (!getsLeave(this.person(personId))) throw err(400, "Contractors don't get leave");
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
    const run = this.store.update("payRuns", built.run.id, { state: "approved", approvedAt: this.now(), approvedBy: user.id, approveAnywayReason: unsigned.length ? reason : null, snapshot: built.weeks.map((w) => ({ personId: w.personId, total: w.total, hours: w.wages.hours, tax: w.tax, superTotal: w.superTotal })) }, user.id);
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
  // ---- recalls: frozen while open; an admin releases (the fix's cost goes on the job, the profit check runs again)
  openRecall(user, jobId, { reason = "" } = {}) { this.mustBeOffice(user); const j = this.store.get("jobs", jobId); if (!j) throw err(404, "Job not found"); return this.store.update("jobs", jobId, { recallOpen: true, recallReason: reason, recallReleasedOn: null }, user.id); }
  releaseRecall(user, jobId, { extraCost = 0, note = "" } = {}) {
    this.mustBeOffice(user); const j = this.store.get("jobs", jobId); if (!j?.recallOpen) throw err(400, "No open recall on that job");
    if (!(Number(extraCost) >= 0)) throw err(400, "The fix's cost can't be negative");
    const row = this.store.update("jobs", jobId, { recallOpen: false, recallReleasedOn: dayOf(this.now()), recallCost: round2(Number(j.recallCost || 0) + Number(extraCost || 0)), recallNote: note }, user.id);
    const r = this.book().results[jobId];
    for (const id of r.earners) this.message(id, "recall", `Recall on job ${j.number} is fixed — your bonus is released${r.lines.length ? ` (pays ${r.payDay})` : ", but the job is now under its profit floor so nothing pays"}`);
    return { job: row, bonus: r };
  }
  recalls(user) { this.mustBeOffice(user); const bk = this.book(); return this.store.find("jobs", (j) => j.recallOpen).map((j) => ({ ...j, bonus: bk.results[j.id] })); }

  // ---- leave balances
  leaveBalance(user, personId) { this.mustBeSelfOrOffice(user, personId); return leaveBalance({ person: this.person(personId), requests: this.store.all("leave"), today: dayOf(this.now()), settings: this.s }); }

  // ---- the technician's job cards: one card per job (sale + install together), stage tracker, "was / now"
  bonusCards(user, personId, payDay = this.week().payDay) {
    this.mustBeSelfOrOffice(user, personId);
    const bk = this.book(), paid = this.paidRefs(), people = this.store.all("people");
    const archived = new Set(this.store.find("archives", (a) => a.personId === personId).map((a) => a.jobId));
    const cards = [];
    for (const job of this.store.all("jobs")) {
      const r = bk.results[job.id];
      if (!r.earners.includes(personId)) continue;
      const mine = r.lines.filter((l) => l.personId === personId).map((l) => ({ kind: l.kind, fullPot: l.fullPot, pot: l.pot, pay: l.pay, superAmount: l.superAmount, sharePct: l.sharePct ?? null, paid: paid.has(`${job.id}:${personId}:${l.kind}`) }));
      const missed = r.missed.filter((m) => m.personId === personId);
      const allPaid = mine.length > 0 && mine.every((l) => l.paid);
      const finished = Boolean(job.finishedOn), customerPaid = Boolean(job.paidOn);
      const holdDone = Boolean(r.payDay && r.payDay <= payDay && !job.recallOpen);
      const group = allPaid ? "paid" : r.status === "held" ? "held" : !mine.length ? "missed" : r.payDay > payDay ? "held" : "this-week";
      const stage = [
        { key: "finished", label: "Job Finished", done: finished },
        { key: "paid", label: "Customer Paid", done: customerPaid },
        { key: "hold", label: job.recallOpen ? "Recall Open" : "30-Day Hold", done: holdDone, detail: job.recallOpen ? "frozen" : r.holdEnds ? `ends ${r.holdEnds}` : null, blocked: Boolean(job.recallOpen) },
        { key: "bonus", label: "Bonus Paid", done: allPaid, detail: r.payDay ? (allPaid ? r.payDay : `pays ${r.payDay}`) : null, none: group === "missed" },
      ];
      const current = stage.findIndex((x) => !x.done);
      cards.push({ jobId: job.id, jobNumber: job.number, trade: job.trade, subtotal: r.subtotal, margin: r.margin, target: r.target, floor: r.floor, share: r.share ?? null, status: r.status, group: archived.has(job.id) && group === "missed" ? "archived" : group, payDay: r.payDay ?? null, reason: r.reason, membershipSold: Boolean(job.membershipSold), receiptCost: r.receiptCost, recallOpen: Boolean(job.recallOpen), lines: mine, missed, stage: stage.map((x, i) => ({ ...x, current: i === current })), seller: people.find((p) => p.id === job.soldById)?.name ?? null });
    }
    return cards.sort((a, b) => String(b.payDay || "9").localeCompare(String(a.payDay || "9")));
  }
  archiveMissed(user, personId, jobId) { this.mustBeSelfOrOffice(user, personId); if (this.store.find("archives", (a) => a.personId === personId && a.jobId === jobId).length) return { ok: true }; return this.store.insert("archives", { personId, jobId }, user.id); }

  // ---- left early: the app asks why; it never cuts pay
  addDayNote(user, personId, { day, note }) { this.mustBeSelfOrOffice(user, personId); if (!note || note.trim().length < 3) throw err(400, "Write a few words"); return this.store.insert("dayNotes", { personId, day, note: note.trim() }, user.id); }

  // ---- scorecard (pays nothing), Grow My Pay, Team Board
  scorecard(user, personId, days = this.s.scoreDefaultDays) {
    this.mustBeSelfOrOffice(user, personId); const d = Math.min(90, Math.max(7, Number(days) || this.s.scoreDefaultDays));
    const st = this.store, bk = this.book();
    return scorecard({ person: this.person(personId), days: d, today: dayOf(this.now()), quotes: st.all("quotes"), calls: st.all("calls"), jobResults: bk.results, jobs: st.all("jobs"), memberships: st.all("memberships"), settings: this.s });
  }
  growMyPay(user, personId, input = {}, days) { return growMyPay(this.scorecard(user, personId, days), input, this.s); }
  teamBoard(user, days) { if (!user) throw err(401, "Log in first"); const viewer = this.store.get("people", user.id) ?? user; return teamBoardFor(viewer, this.staff().map((p) => this.scorecard({ id: p.id, isAdmin: true }, p.id, days))); }
  setTeamBoard(user, personId, on) { this.mustBeSelfOrOffice(user, personId); if (user.id !== personId && !user.isAdmin) throw err(403, "Only you can choose this"); return this.store.update("people", personId, { teamBoard: Boolean(on) }, user.id); }

  // ---- Tax Holding: after each approved pay run, how much to set aside (PAYG estimate + super owing)
  taxHolding(user) { this.mustBeOffice(user); return taxHolding(this.store.all("payRuns"), this.store.all("setAside")); }
  markSetAside(user, runId) { this.mustBeOffice(user); const r = this.store.get("payRuns", runId); if (!r || r.state === "draft") throw err(400, "Approve the run first"); if (this.store.find("setAside", (m) => m.runId === runId).length) return { ok: true }; return this.store.insert("setAside", { runId }, user.id); }

  message(personId, kind, text) { this.store.insert("messages", { personId, kind, text, channel: "text", state: "logged (prototype never sends)" }, "system"); }
}

export function err(status, message) { const e = new Error(message); e.status = status; return e; }

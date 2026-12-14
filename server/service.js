// The processes, as actions on the store. Every action: checks who may do it, applies the rule, logs it, and (where
// Finance would text or email) writes a message to the `messages` table instead of sending anything.
import { payWeekOf, addDays, thursdayFrom, dayOf, round2 } from "./rules/dates.js";
import { bonusBook, personWeek, lockLines, changedAfterPayment, xeroRows, xeroCsv, weekDaysOf, BONUS_KINDS, finalPayPlan, isFormer } from "./rules/payrun.js";
import { signOffState } from "./rules/signoff.js";
import { leaveAllowed, leaveBalance, getsLeave, noticeOk, shutdownRequests, leaveDays } from "./rules/leave.js";
import { jobBonus, withSuper, finalPayDay } from "./rules/bonus.js";
import { closeOpenDays, shortDays, stillClockedIn } from "./rules/clockout.js";
import { unpaidLunchMinutes } from "./rules/hours.js";
import { scorecard, growMyPay, teamBoardFor } from "./rules/scorecard.js";
import { taxHolding } from "./rules/taxholding.js";
import { hoursBetween } from "./rules/dates.js";
import { taxEstimate } from "./rules/tax.js";

export class Payroll {
  constructor(store, settings, clock = () => new Date().toISOString().slice(0, 16)) { this.store = store; this.s = settings; this.clock = clock; }
  now() { return this.clock(); }
  person(id) { const p = this.store.get("people", id); if (!p) throw err(404, "Person not found"); return p; }
  staff() { return this.store.find("people", (p) => !p.isAdmin && !p.isOwner); } // the owner is never paid through the pay run
  /** The Thursday run for a pay day. A final pay run (one leaver, Louise 14 Dec) has a personId and is kept apart. */
  mainRun(payDay) { return this.store.find("payRuns", (r) => r.payDay === payDay && !r.personId && r.kind !== "former")[0]; }
  /** Former employees' bonuses for a pay day, approved by the owner as their own run (Kat, 14 Dec). */
  formerRun(payDay) { return this.store.find("payRuns", (r) => r.kind === "former" && r.payDay === payDay)[0]; }
  /** People who have left and whose final pay day has passed (Kat, 14 Dec): never in the Thursday run. */
  formerStaff(payDay) { return this.staff().filter((p) => isFormer(p, payDay, this.s)); }
  finalRunOf(personId, payDay) { return this.store.find("payRuns", (r) => r.kind === "final" && r.personId === personId && r.payDay === payDay)[0]; }
  /** Who is in the Thursday run: everyone except a leaver whose final pay already went out in its own run. */
  runStaff(payDay) { return this.staff().filter((p) => !this.finalRunOf(p.id, payDay) && !isFormer(p, payDay, this.s)); }
  week(day = dayOf(this.now())) { return payWeekOf(day); }
  weekFor(payDay) { return { start: addDays(payDay, -7), end: addDays(payDay, -1), payDay }; }
  /** Today's run: on a Thursday (pay day) it is today's, otherwise the coming Thursday's. Sign-off, My Pay and the Pay Run use it. */
  runPayDay() { const today = dayOf(this.now()); return payWeekOf(today).start === today ? today : this.week().payDay; }

  // ---- who may do what (pretend auth: the x-user header)
  mustBeOffice(user) { if (!user?.isAdmin) throw err(403, "Only the office can do that"); }
  mustBeOwner(user) { if (!user?.isOwner) throw err(403, "Only the owner can approve that"); } // Cody #21: negative leave only when he approves it
  mustBeOfficeOrOwner(user) { if (!user?.isAdmin && !user?.isOwner) throw err(403, "Only the office or the owner can see that"); }
  mustBeSelfOrOffice(user, personId) { if (!user?.isAdmin && user?.id !== personId) throw err(403, "You can only see your own"); }

  // ---- the book of every bonus, with what's already paid
  /** Timesheets as the pay rules see them: open day-clock rows closed at their proven finish ("forgot to clock out"). */
  sheets(personId = null) {
    const st = this.store, out = [];
    for (const p of st.all("people")) { if (personId && p.id !== personId) continue; out.push(...closeOpenDays({ rows: st.find("timesheets", (t) => t.personId === p.id), now: this.now(), person: p, settings: this.s }).rows); }
    return out;
  }
  book() { const s = this.store; return bonusBook({ jobs: s.all("jobs"), people: s.all("people"), reviews: s.all("reviews"), memberships: s.all("memberships"), bookings: s.all("bookings"), receipts: s.all("receipts"), estimates: s.all("estimates") ?? [], timesheets: this.sheets(), settings: this.s }); }
  paidRefs() { const approved = new Set(this.store.find("payRuns", (r) => r.state !== "draft").map((r) => r.id)); return new Set(this.store.find("payLines", (l) => approved.has(l.runId)).map((l) => l.ref)); }
  certsFor(personId) { return this.store.find("hourFixes", (f) => f.personId === personId && f.kind === "certificate").map((f) => f.day); }
  /** The person's Wednesday clock-out (opens their sign-off early), or null. */
  clockOffFor(personId, week) {
    const wed = addDays(week.start, 6), rows = this.store.find("timesheets", (t) => t.personId === personId && dayOf(t.from) === wed);
    if (!rows.length || rows.some((t) => !t.to)) return null;
    const last = rows.map((t) => t.to).sort().pop(); return last <= this.now() ? last : null;
  }
  signStateFor(personId, payDay) {
    const week = this.weekFor(payDay), p = this.person(personId);
    const signOff = this.store.find("signOffs", (x) => x.personId === personId && x.payDay === payDay)[0] ?? null;
    // Kat (14 Dec): after the final pay a leaver's bonuses keep coming in the normal weekly pay run — they can't sign off, so none is needed
    const goneBefore = Boolean(p.leftOn) && this.s.leaversEarn === "as-due" && payDay > finalPayDay(p);
    return { signOff, signState: signOffState(signOff, week, this.now(), this.s, { clockOff: this.clockOffFor(personId, week), casual: p.employmentType === "casual" || goneBefore }) };
  }

  /** A person's leave requests + their Christmas shutdown days as annual leave (Kat #4) — so the days come off the balance. */
  leaveFor(personId) {
    const st = this.store, person = this.person(personId), real = st.find("leave", (l) => l.personId === personId);
    const workedDays = [...new Set(st.find("timesheets", (t) => t.personId === personId && t.kind !== "lunch").map((t) => dayOf(t.from)))];
    const takenDays = real.filter((r) => r.state === "approved").flatMap((r) => leaveDays(r, this.s).map((d) => d.day));
    return [...real, ...shutdownRequests({ person, workedDays, takenDays, settings: this.s })];
  }

  /** One person's week as My Pay shows it. */
  myWeek(personId, payDay = this.runPayDay()) {
    const p = this.person(personId), week = this.weekFor(payDay), days = weekDaysOf(week), st = this.store;
    const run = this.finalRunOf(personId, payDay) ?? (isFormer(p, payDay, this.s) ? this.formerRun(payDay) : this.mainRun(payDay)) ?? null; // the run this person is in
    const { signOff, signState } = this.signStateFor(personId, payDay);
    const closed = closeOpenDays({ rows: st.find("timesheets", (t) => t.personId === personId), now: this.now(), person: p, settings: this.s });
    const w = personWeek({
      person: p, week, settings: this.s, book: this.book(), paidRefs: this.paidRefs(), signOff, signState,
      timesheets: closed.rows.filter((t) => t.to && days.includes(dayOf(t.from))),
      fixes: st.find("hourFixes", (f) => f.personId === personId && f.state === "approved" && f.kind === "fix"),
      leave: this.leaveFor(personId), certs: this.certsFor(personId),
      receipts: st.all("receipts"), adjustments: st.find("changes", (c) => c.state === "adjust"), extras: st.find("changes", (c) => c.state === "extra"),
      waivedMeals: st.find("hourFixes", (f) => f.personId === personId && f.kind === "meal-waived").map((f) => f.day),
    });
    w.stillClockedIn = stillClockedIn({ rows: st.find("timesheets", (t) => t.personId === personId), now: this.now() });
    w.stillClockedInText = w.stillClockedIn ? "You're still clocked in. Please clock out in ServiceTitan." : null;
    w.questions = st.find("questions", (q) => q.personId === personId && days.includes(q.day));
    const dayStates = days.map((day) => { const fix = st.find("hourFixes", (f) => f.personId === personId && f.day === day && f.kind === "fix").pop(); const acc = st.find("hourFixes", (f) => f.personId === personId && f.day === day && f.kind === "accept").pop(); return { day, state: fix ? fix.state : acc ? "accepted" : "waiting", fix: fix ?? null }; });
    const held = this.book().held.filter((h) => h.personId === personId), missed = this.book().missed.filter((m) => m.personId === personId);
    const leaveDaysList = (w.leave.lines || []).map((l) => l.day);
    w.proven = closed.proven.filter((x) => days.includes(x.day));
    w.shortDays = shortDays({ days: w.wages.days, leaveDays: leaveDaysList, settings: this.s }).map((d) => ({ ...d, note: st.find("dayNotes", (n) => n.personId === personId && n.day === d.day).pop()?.note ?? null }));
    const locked = Boolean(run && run.state !== "draft");
    if (locked) { // an approved run never changes: read the LOCKED lines, not a fresh plan
      const mine = st.find("payLines", (l) => l.runId === run.id && l.personId === personId);
      const LEAVE = ["leave", "leave-loading", "public-holiday"], OWN = ["wages", "allowance", "meal", ...LEAVE];
      const wagesLine = mine.find((l) => l.kind === "wages"); const leaveL = mine.filter((l) => LEAVE.includes(l.kind)); const rest = mine.filter((l) => !OWN.includes(l.kind));
      const sumOf = (ls) => round2(ls.reduce((a, l) => a + l.pay, 0));
      const bonuses = sumOf(rest.filter((l) => BONUS_KINDS.includes(l.kind))), moneyBack = sumOf(rest.filter((l) => l.kind === "reimbursement"));
      const adjustments = sumOf(rest.filter((l) => l.kind === "adjustment")), extraPay = sumOf(rest.filter((l) => l.kind === "extra-pay"));
      const allowanceTotal = sumOf(mine.filter((l) => l.kind === "allowance")), mealTotal = sumOf(mine.filter((l) => l.kind === "meal")), leaveTotal = sumOf(leaveL);
      const total = sumOf(mine.filter((l) => l.kind !== "reimbursement"));
      const superBonus = round2(rest.reduce((a, l) => a + (l.superAmount || 0), 0)), superWage = wagesLine?.superAmount ?? 0;
      const tax = run.xeroTax?.[personId] ?? taxEstimate(total, this.s);
      return { ...w, wages: { ...w.wages, ...(wagesLine?.snapshot ?? {}), total: wagesLine?.pay ?? 0 }, allowances: mine.filter((l) => l.kind === "allowance").map((l) => l.snapshot), allowanceTotal, meals: mine.filter((l) => l.kind === "meal").map((l) => l.snapshot), mealTotal, leave: { ...w.leave, lines: leaveL.map((l) => l.snapshot), total: leaveTotal }, lines: rest, heldLines: [], rolledLines: [], bonuses, moneyBack, adjustments, extraPay, total, superWage, superBonus, superTotal: round2(superWage + superBonus), tax, taxFromXero: run.xeroTax?.[personId] != null, net: round2(total - tax), dayStates, signOff, held, missed, run: { id: run.id, state: run.state }, locked: true };
    }
    return { ...w, dayStates, signOff, held, missed, run: run ? { id: run.id, state: run.state } : null, locked };
  }

  // ---- hours: accept a day, fix a day, office decides
  acceptDay(user, personId, day) { this.mustBeSelfOrOffice(user, personId); this.dayOverCheck(personId, day); this.lockCheck(day); return this.store.insert("hourFixes", { personId, day, kind: "accept", state: "accepted" }, user.id); }
  /** workedThroughLunch (Kat #14): no lunch is taken off; the Pay Run flags the day for the Award meal-break penalty. */
  fixDay(user, personId, { day, from, to, lunchMinutes = 0, workedThroughLunch = false, reason }) {
    this.mustBeSelfOrOffice(user, personId); this.dayOverCheck(personId, day); this.lockCheck(day);
    if (!reason || reason.trim().length < 3) throw err(400, "Say why, so the office knows");
    const worked = hoursBetween(`${day}T${from}`, `${day}T${to}`); // the lunch rule: a lunch counts up to 45 min, 10 min paid, never under 30 unpaid
    const unpaid = workedThroughLunch ? 0 : Number(lunchMinutes) > 0 ? unpaidLunchMinutes(Number(lunchMinutes), this.s) : worked > this.s.lunchAfterHours ? unpaidLunchMinutes(this.s.lunchMinutes, this.s) : 0;
    const hours = round2(worked - unpaid / 60);
    if (!(hours > 0)) throw err(400, "Clock out must be after clock in");
    const byOffice = user.isAdmin && user.id !== personId;
    return this.store.insert("hourFixes", { personId, day, kind: "fix", from, to, lunchMinutes: workedThroughLunch ? 0 : lunchMinutes, workedThroughLunch: Boolean(workedThroughLunch), hours, reason, state: byOffice ? "approved" : "with office", decidedBy: byOffice ? user.id : null }, user.id);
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
  lockCheck(day) { const run = this.store.find("payRuns", (r) => r.payDay === payWeekOf(day).payDay && r.state !== "draft" && !r.personId && r.kind !== "former")[0]; if (run) throw err(409, "That week's pay is approved — ask the office to change it"); }

  // ---- sign-off
  signOff(user, personId, { accept, challengedRefs = [], reason = "" }) {
    this.mustBeSelfOrOffice(user, personId); if (user.id !== personId) throw err(403, "Only the person can sign their own week");
    const week = this.weekFor(this.runPayDay()); const w = this.myWeek(personId, week.payDay);
    if (w.stillClockedIn) throw err(409, "You're still clocked in. Please clock out in ServiceTitan.");
    if (w.signState === "not-needed") throw err(409, this.person(personId).leftOn ? "No sign-off needed after leaving — your bonuses pay as they come due" : "Casuals don't sign off — your hours pay as they are");
    if (!["open"].includes(w.signState)) throw err(409, w.signState === "not-yet" ? "Sign-off opens Wednesday when you clock off (or at 5 pm)" : w.signState === "not-answered" ? "Sign-off closed for this week" : "Already answered");
    if (this.s.sickCertBlockRollsBonuses && w.certMissing.length) throw err(409, `Upload your sick certificate for ${w.certMissing.map((c) => c.day).join(", ")} first (or the owner can accept without one)`);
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
  requestLeave(user, personId, reqIn = {}) {
    this.mustBeSelfOrOffice(user, personId);
    // Kat (10 Dec): sick or carer's leave carries the person's own answer to "use my annual leave if my sick leave runs out" — never
    // pre-ticked, kept with the date and time and the words agreed to. Only the person can tick it; the app builds the record itself.
    const { useAnnualLeave = false, annualConsent: _ignored, ...req } = reqIn;
    const sick = ["sick", "carers"].includes(req.kind);
    if (useAnnualLeave && !sick) throw err(400, "The annual leave box is only for sick or carer's leave");
    if (useAnnualLeave && user.id !== personId) throw err(403, "Only the person can tick this box — they agree from their own phone");
    if (!getsLeave(this.person(personId))) throw err(400, "Contractors don't get leave");
    const ok = leaveAllowed(req, this.store.all("blockedPeriods")); if (!ok.ok) throw err(400, ok.reason);
    if (req.kind !== "sick" && req.kind !== "carers" && req.from < dayOf(this.now())) throw err(400, "Only sick / carer's leave can start in the past");
    const byOffice = user.isAdmin && user.id !== personId;
    if (!byOffice) { const n = noticeOk(req, dayOf(this.now()), this.s); if (!n.ok) throw err(400, n.reason); }
    const balanceWarning = this.balanceWarning(personId, req); // Kat #10: a warning, never a block
    const consent = sick ? { annualConsent: useAnnualLeave ? { given: true, at: this.now(), by: user.id, wording: this.s.sickAnnualConsentText } : { given: false, at: this.now(), by: user.id } } : {};
    return this.store.insert("leave", { personId, ...req, ...consent, state: byOffice ? "approved" : "with office", decidedBy: byOffice ? user.id : null, ...(balanceWarning ? { balanceWarning } : {}) }, user.id);
  }
  /** Kat (10 Dec): the person ticks "use my annual leave" on a sick or carer's request after sending it — until that pay is approved. */
  giveAnnualConsent(user, leaveId) {
    const l = this.store.get("leave", leaveId); if (!l) throw err(404, "Leave not found");
    if (user?.id !== l.personId) throw err(403, "Only the person can tick this box — they agree from their own phone");
    if (!["sick", "carers"].includes(l.kind)) throw err(400, "The annual leave box is only for sick or carer's leave");
    if (l.annualConsent?.given) return l;
    const payDay = payWeekOf(l.from).payDay;
    if (this.store.find("payRuns", (r) => r.payDay === payDay && r.state !== "draft").length) throw err(400, "That pay has already been approved — ask Kat");
    return this.store.update("leave", leaveId, { annualConsent: { given: true, at: this.now(), by: user.id, wording: this.s.sickAnnualConsentText, afterSending: true } }, user.id);
  }
  /** "You have X h of annual leave, this asks for Y h" — or null when there's enough (or no balance to check). */
  balanceWarning(personId, req) {
    const bucket = req.kind === "annual" ? "annual" : ["sick", "carers"].includes(req.kind) ? "sick" : null; if (!bucket) return null;
    const bal = leaveBalance({ person: this.person(personId), requests: this.leaveFor(personId), today: req.from, settings: this.s }); if (!bal) return null;
    const asked = round2(leaveDays({ ...req, to: req.to || req.from }, this.s).reduce((a, d) => a + d.hours, 0));
    return asked > bal[bucket] ? `You have ${Math.max(0, bal[bucket])} h of ${bucket === "annual" ? "annual" : "sick / carer's"} leave; this asks for ${asked} h. Anything past your balance is unpaid unless the owner approves it.` : null;
  }
  decideLeave(user, leaveId, { approve, reason = "" }) {
    this.mustBeOffice(user); const l = this.store.get("leave", leaveId); if (!l || l.state !== "with office") throw err(400, "Nothing to decide");
    if (!approve && reason.trim().length < 3) throw err(400, "A reason is required to decline");
    const row = this.store.update("leave", leaveId, { state: approve ? "approved" : "declined", reason, decidedBy: user.id, decidedAt: this.now() }, user.id);
    this.message(l.personId, "leave", `Your time off ${l.from}${l.to && l.to !== l.from ? " – " + l.to : ""} was ${approve ? "approved" : "declined" + (reason ? ": " + reason : "")}`); return row;
  }

  /** Sick certificate: the person uploads it (or the office files it) → that day no longer blocks Sign. */
  addCertificate(user, personId, { day, file = null }) { this.mustBeSelfOrOffice(user, personId); if (!day) throw err(400, "Which day?"); return this.store.insert("hourFixes", { personId, day, kind: "certificate", file, state: "filed" }, user.id); }
  /** An admin (or the owner) waives the certificate for one sick day → nothing is held and Sign works again; pay doesn't change (Cody #21). */
  waiveCertificate(user, personId, { day, reason = "" }) { if (!user?.isOwner) this.mustBeOffice(user); return this.store.insert("hourFixes", { personId, day, kind: "certificate", waived: true, reason: reason || "Accepted without a certificate", state: "accepted" }, user.id); }
  /** The owner pays a leave request even though the balance has run out (or stops that). Kat #10: exceptional only, so a written reason. */
  /** Cody #21: let a person go into negative sick or annual leave — only the owner approves it, with a written reason (kept with who). */
  setLeavePaid(user, leaveId, { payAnyway = true, reason = "" } = {}) {
    this.mustBeOwner(user); const l = this.store.get("leave", leaveId); if (!l) throw err(404, "Leave not found");
    if (payAnyway && String(reason).trim().length < this.s.payAnywayMinReason) throw err(400, "Write why this leave is paid past the balance (it's kept on record)");
    return this.store.update("leave", leaveId, { payAnyway: Boolean(payAnyway), payAnywayReason: payAnyway ? String(reason).trim() : null, payAnywayBy: payAnyway ? user.id : null }, user.id);
  }
  /** "Told the day before" → no overtime meal that day. */
  waiveMeal(user, personId, { day }) { this.mustBeOffice(user); return this.store.insert("hourFixes", { personId, day, kind: "meal-waived", state: "accepted" }, user.id); }

  // ---- Extra Pay: a one-off amount with a reason (5+ characters); it includes super
  addExtraPay(user, personId, { amount, reason = "", payDay = this.runPayDay() }) {
    this.mustBeOffice(user); this.person(personId);
    if (!(Number(amount) > 0)) throw err(400, "Amount must be more than $0");
    if (String(reason).trim().length < this.s.extraPayMinReason) throw err(400, `Give a reason of at least ${this.s.extraPayMinReason} characters`);
    const pd = this.nextOpenPayDay(payDay), split = withSuper(Number(amount), this.s, this.person(personId));
    return this.store.insert("changes", { personId, payDay: pd, amount: round2(Number(amount)), reason: String(reason).trim(), state: "extra", pay: split.pay, superAmount: split.superAmount }, user.id);
  }

  // ---- the owner's Thursday check: accept, edit or QUESTION a day (the person gets a text)
  questionDay(user, personId, { day, question = "" }) {
    this.mustBeOffice(user); if (String(question).trim().length < 3) throw err(400, "Write the question");
    const row = this.store.insert("questions", { personId, day, question: question.trim(), state: "open", answerBy: `${this.week(day).payDay}T${this.s.questionAnswerBy}` }, user.id);
    this.message(personId, "question", `Question about your hours on ${day}: ${question.trim()} — please answer before ${clock12(this.s.questionAnswerBy)}`); return row;
  }
  answerQuestion(user, questionId, { answer = "" }) {
    const q = this.store.get("questions", questionId); if (!q) throw err(404, "Question not found"); this.mustBeSelfOrOffice(user, q.personId);
    if (String(answer).trim().length < 2) throw err(400, "Write an answer"); return this.store.update("questions", questionId, { state: "answered", answer: answer.trim(), answeredAt: this.now() }, user.id);
  }

  // ---- texts (Cody #17): sign-off opens at 5 pm Wednesday (hours, bonus, money back); reminders at 6, 8 and 9 pm to anyone who
  // hasn't submitted. The times and the wording are settings the office can edit (setReminders).
  sendReminders(user, { kind = "reminder" } = {}) {
    this.mustBeOffice(user); const week = this.weekFor(this.runPayDay()), out = [];
    for (const p of this.staff()) {
      const w = this.myWeek(p.id, week.payDay);
      if (["accepted", "challenged", "not-needed", "not-answered"].includes(w.signState)) continue;
      const text = fillText(this.s.signOffTexts?.[kind === "open" ? "open" : "reminder"] ?? "", { payDay: week.payDay, hours: w.wages.hours, bonuses: w.bonuses.toFixed(2), moneyBack: w.moneyBack.toFixed(2), closes: clock12(this.s.signOffClosesTime) });
      this.message(p.id, kind === "open" ? "sign-off-open" : "reminder", text); out.push(p.id);
    }
    return { sent: out.length, to: out };
  }

  /** Cody #17: the office edits the sign-off times and the text wording. Every change is logged with before and after. */
  setReminders(user, { opensTime, closesTime, remindersAt, texts } = {}) {
    if (!user?.isOwner) this.mustBeOffice(user);
    const hhmm = (v, what) => { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v))) throw err(400, `${what}: use a 24-hour time like 18:00`); return String(v); };
    const before = { opensTime: this.s.signOffOpensTime, closesTime: this.s.signOffClosesTime, remindersAt: [...this.s.remindersAt], texts: { ...this.s.signOffTexts } };
    const after = { ...before, texts: { ...before.texts } };
    if (opensTime != null) after.opensTime = hhmm(opensTime, "Opens");
    if (closesTime != null) after.closesTime = hhmm(closesTime, "Closes");
    if (remindersAt != null) after.remindersAt = [...new Set(remindersAt.map((x) => hhmm(x, "Reminder")))].sort();
    if (after.remindersAt.some((x) => x < after.opensTime)) throw err(400, `Reminders go after sign-off opens (${after.opensTime})`);
    for (const [k, v] of Object.entries(texts || {})) {
      if (!(k in TEXT_FIELDS)) throw err(400, `Unknown text: ${k}`);
      const words = String(v ?? "").trim(), bad = [...words.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).filter((f) => !TEXT_FIELDS[k].includes(f));
      if (words.length < 10) throw err(400, `Write the ${k} text`);
      if (bad.length) throw err(400, `The ${k} text can only fill in ${TEXT_FIELDS[k].map((f) => `{${f}}`).join(" ")} — not {${bad[0]}}`);
      after.texts[k] = words;
    }
    Object.assign(this.s, { signOffOpensTime: after.opensTime, signOffClosesTime: after.closesTime, remindersAt: after.remindersAt, signOffTexts: after.texts });
    this.store.insert("settingsLog", { key: "signOffTexts", before, after }, user.id); return after;
  }

  // ---- trade targets: the owner edits each trade's profit target (logged, never silently changed)
  setTradeTargets(user, targets = {}) {
    this.mustBeOffice(user); const before = { ...this.s.profitTargets }, after = { ...before };
    for (const [trade, v] of Object.entries(targets)) { const n = Number(v); if (!(n > 0 && n < 100)) throw err(400, `${trade}: target must be between 0 and 100`); after[trade] = n; }
    this.s.profitTargets = after; this.store.insert("settingsLog", { key: "profitTargets", before, after }, user.id); return after;
  }

  // ---- true hourly rate = (wages + allowances + bonuses + Extra Pay) ÷ hours worked, for the week and all time
  trueHourly(user, personId, payDay = this.runPayDay()) {
    this.mustBeSelfOrOffice(user, personId); const w = this.myWeek(personId, payDay);
    const weekMoney = round2(w.wages.total + (w.allowanceTotal || 0) + w.bonuses + (w.extraPay || 0));
    const week = { money: weekMoney, hours: w.wages.hours, rate: w.wages.hours ? round2(weekMoney / w.wages.hours) : null, xeroRate: w.payRate?.xeroRate ?? null };
    const runs = this.store.find("payRuns", (r) => r.state !== "draft");
    let money = 0, hours = 0;
    for (const r of runs) { const ls = this.store.find("payLines", (l) => l.runId === r.id && l.personId === personId); money += ls.filter((l) => ["wages", "allowance", "extra-pay", ...BONUS_KINDS].includes(l.kind)).reduce((a, l) => a + l.pay, 0); hours += ls.find((l) => l.kind === "wages")?.snapshot?.hours ?? 0; }
    return { week, allTime: hours ? { money: round2(money), hours: round2(hours), rate: round2(money / hours), runs: runs.length } : null };
  }

  // ---- receipts
  submitReceipt(user, personId, r) { this.mustBeSelfOrOffice(user, personId); if (!(r.total > 0)) throw err(400, "Total must be more than $0"); return this.store.insert("receipts", { personId, ...r, state: r.paidWith === "card" ? "filed" : "with office" }, user.id); }
  decideReceipt(user, receiptId, { approve, reason = "" }) {
    this.mustBeOffice(user); const r = this.store.get("receipts", receiptId); if (!r || r.state !== "with office") throw err(400, "Nothing to decide");
    if (!approve && reason.trim().length < 3) throw err(400, "A reason is required to decline");
    return this.store.update("receipts", receiptId, { state: approve ? "approved" : "declined", reason, decidedOn: dayOf(this.now()), decidedBy: user.id }, user.id);
  }

  // ---- the pay run
  buildRun(user, payDay = this.runPayDay()) {
    this.mustBeOffice(user);
    let run = this.mainRun(payDay);
    if (run && run.state !== "draft") throw err(409, "That run is approved — it never changes");
    const weeks = this.runStaff(payDay).map((p) => this.myWeek(p.id, payDay));
    const totals = { total: round2(weeks.reduce((a, w) => a + w.total, 0)), superTotal: round2(weeks.reduce((a, w) => a + w.superTotal, 0)), moneyBack: round2(weeks.reduce((a, w) => a + w.moneyBack, 0)), people: weeks.length, signed: weeks.filter((w) => w.signState === "accepted").length, needToSign: weeks.filter((w) => w.signState !== "not-needed").length };
    run = run ? this.store.update("payRuns", run.id, { totals, builtAt: this.now() }, user.id) : this.store.insert("payRuns", { payDay, state: "draft", totals, builtAt: this.now() }, user.id);
    const former = this.s.formerBonusesSeparate ? this.formerBonuses(user, payDay) : null;
    const formerProblem = former?.people.length && !former.run ? [{ person: "Former employees", personId: null, kind: "former-bonuses", text: `${former.people.length} former employee${former.people.length > 1 ? "s" : ""}: $${former.total.toFixed(2)} of bonuses listed separately — not in this run. The owner approves them, then Kat pays them through Xero on their own (Kat, 14 Dec)` }] : [];
    return { run, weeks, totals, groups: groupTotals(weeks), former, problems: [...formerProblem, ...weeks.flatMap((w) => [...w.heldLines.map((l) => ({ person: w.name, personId: w.personId, kind: "challenged", ref: l.ref })), ...(w.problems || []).map((p) => ({ person: w.name, personId: w.personId, ...p })), ...(w.stillClockedIn ? [{ person: w.name, personId: w.personId, kind: "still-clocked-in", text: "Still clocked in" }] : [])])] };
  }
  /** Read the run: an approved / paid run shows its LOCKED figures; a draft (or none yet) is built fresh. */
  viewRun(user, payDay = this.runPayDay()) {
    this.mustBeOffice(user);
    const run = this.mainRun(payDay);
    if (!run || run.state === "draft") return this.buildRun(user, payDay);
    const weeks = this.runStaff(payDay).map((p) => this.myWeek(p.id, payDay));
    return { run, weeks, totals: { ...run.totals, signed: weeks.filter((w) => w.signState === "accepted").length }, groups: groupTotals(weeks), former: this.s.formerBonusesSeparate ? this.formerBonuses(user, payDay) : null, problems: [] };
  }
  approveRun(user, payDay, { reason = "" } = {}) {
    this.mustBeOffice(user); const built = this.buildRun(user, payDay);
    const unsigned = built.weeks.filter((w) => !["accepted", "not-needed"].includes(w.signState));
    if (unsigned.length && reason.trim().length < 5) throw err(409, `${unsigned.length} not signed yet — approve anyway with a reason`);
    const run = this.store.update("payRuns", built.run.id, { state: "approved", approvedAt: this.now(), approvedBy: user.id, approveAnywayReason: unsigned.length ? reason : null, snapshot: built.weeks.map((w) => ({ personId: w.personId, total: w.total, hours: w.wages.hours, tax: w.tax, superTotal: w.superTotal })) }, user.id);
    for (const l of lockLines(run, built.weeks)) this.store.insert("payLines", l, user.id);
    for (const w of built.weeks) this.message(w.personId, "payslip", `Your pay for ${payDay} is approved: ${w.total.toFixed(2)} before tax`);
    return { run, lines: this.store.find("payLines", (l) => l.runId === run.id) };
  }
  /**
   * Former employees' bonuses for a pay day (Kat, 14 Dec, second email): everyone who left and whose final pay day has passed, with
   * their bonuses due by that day and not paid yet (or, once approved, the locked lines). Not part of the Thursday run.
   */
  formerBonuses(user, payDay = this.runPayDay()) {
    this.mustBeOfficeOrOwner(user);
    const run = this.formerRun(payDay) ?? null, bk = this.book(), paid = this.paidRefs();
    const people = this.formerStaff(payDay).map((p) => {
      const fp = finalPayDay(p);
      const lines = run
        ? this.store.find("payLines", (l) => l.runId === run.id && l.personId === p.id).map((l) => ({ ref: l.ref, kind: l.kind, jobNumber: l.snapshot?.jobNumber ?? null, pay: l.pay, superAmount: l.superAmount || 0, note: l.snapshot?.note ?? null }))
        : bk.due.filter((l) => l.personId === p.id && !paid.has(l.ref) && l.payDay && l.payDay > fp && l.payDay <= payDay).map((l) => ({ ref: l.ref, kind: l.kind, jobNumber: l.jobNumber ?? null, pay: l.pay, superAmount: l.superAmount || 0, payDay: l.payDay, note: l.note ?? null }));
      return { personId: p.id, name: p.name, leftOn: p.leftOn, lines, total: round2(lines.reduce((a, l) => a + l.pay, 0)) };
    }).filter((x) => x.lines.length);
    const total = round2(people.reduce((a, x) => a + x.total, 0)), superTotal = round2(people.reduce((a, x) => a + x.lines.reduce((b, l) => b + l.superAmount, 0), 0));
    return { payDay, state: run?.state ?? (people.length ? "waiting for the owner" : "nothing due"), run, people, total, superTotal, outstanding: this.formerOutstanding(),
      note: "Not in the Thursday run: the owner approves these, then Kat pays them through Xero on their own (Kat, 14 Dec)" };
  }
  /**
   * Every former employee's bonus that isn't paid yet (Kat, 14 Dec: keep a record until paid, so nothing is overlooked) — due later,
   * waiting for the owner, approved but not entered in Xero, still held (job not finished or paid, recall open), or due with a final
   * pay that was never approved. A line leaves the list only when its run is marked entered in Xero.
   */
  formerOutstanding() {
    if (!(this.s.leaversEarn === "as-due" && this.s.formerBonusesSeparate)) return [];
    const bk = this.book(), today = this.runPayDay(), runs = new Map(this.store.all("payRuns").map((r) => [r.id, r]));
    const lockedIn = new Map(this.store.all("payLines").filter((l) => runs.get(l.runId)?.state !== "draft").map((l) => [l.ref, runs.get(l.runId)]));
    const out = [];
    for (const p of this.staff().filter((x) => x.leftOn)) {
      const fp = finalPayDay(p), row = (x) => ({ personId: p.id, name: p.name, leftOn: p.leftOn, ...x });
      for (const l of bk.due.filter((l) => l.personId === p.id && l.payDay)) {
        const r = lockedIn.get(l.ref); if (r?.state === "paid") continue;
        if (l.payDay <= fp && !r) { if (fp < today) out.push(row({ ref: l.ref, jobNumber: l.jobNumber ?? null, kind: l.kind, pay: l.pay, payDay: l.payDay, status: `Was due with the final pay on ${fp} but not paid — check` })); continue; }
        if (l.payDay <= fp) continue; // in the final pay, which is approved: paid with it
        out.push(row({ ref: l.ref, jobNumber: l.jobNumber ?? null, kind: l.kind, pay: l.pay, payDay: l.payDay, status: r ? "Approved — waiting to be paid through Xero" : l.payDay <= today ? "Waiting for the owner's approval" : `Due ${l.payDay}` }));
      }
      for (const h of bk.held.filter((h) => h.personId === p.id && h.leaver)) out.push(row({ ref: h.ref ?? null, jobNumber: h.jobNumber ?? null, kind: h.kind ?? "bonus", pay: h.pay ?? null, payDay: h.payDay ?? null, status: `Waiting: ${h.reason}` }));
    }
    return out;
  }
  /** The owner approves the former employees' bonuses for a pay day as their own run (Kat, 14 Dec): locked like any run. */
  approveFormerBonuses(user, payDay = this.runPayDay()) {
    this.mustBeOwner(user);
    if (this.formerRun(payDay)) throw err(409, "These former employees' bonuses are already approved — they never change");
    const f = this.formerBonuses(user, payDay);
    if (!f.people.length) throw err(409, "No former employees' bonuses to approve for this pay day");
    const run = this.store.insert("payRuns", { payDay, kind: "former", state: "approved", approvedAt: this.now(), approvedBy: user.id, totals: { total: f.total, superTotal: f.superTotal, people: f.people.length }, snapshot: f.people.map((x) => ({ personId: x.personId, total: x.total })) }, user.id);
    for (const x of f.people) for (const l of x.lines) this.store.insert("payLines", { ref: l.ref, personId: x.personId, kind: l.kind, pay: l.pay, superAmount: l.superAmount, snapshot: { note: l.note, jobNumber: l.jobNumber }, runId: run.id, payDay, lockedAt: this.now() }, user.id);
    for (const x of f.people) this.message(x.personId, "payslip", `Your bonus${x.lines.length > 1 ? "es" : ""} after leaving (${x.total.toFixed(2)} before tax) ${x.lines.length > 1 ? "are" : "is"} approved and will be paid through Xero`);
    return { run, people: f.people };
  }
  /** A leaver's final pay: when it is due and their week as it stands (Kat and Louise, 14 Dec). */
  finalPay(user, personId) {
    this.mustBeOffice(user); const p = this.person(personId); if (!p.leftOn) throw err(409, "Set their leaving day first");
    const plan = finalPayPlan(p, this.s); return { plan, run: this.finalRunOf(personId, plan.payDay) ?? null, week: this.myWeek(personId, plan.payDay) };
  }
  /**
   * Approve a leaver's final pay as its own run (Louise, 14 Dec): for when the Thursday pay day is too late (Electrical Award 17.6).
   * It locks that one person's week like any run, so the Thursday run then leaves them out. No sign-off is needed (Kat, 10 Dec).
   */
  approveFinalPay(user, personId) {
    this.mustBeOffice(user); const p = this.person(personId); if (!p.leftOn) throw err(409, "Set their leaving day first");
    const plan = finalPayPlan(p, this.s), main = this.mainRun(plan.payDay);
    if (main && main.state !== "draft") throw err(409, `The ${plan.payDay} run is already approved — the final pay went out in it`);
    if (this.finalRunOf(personId, plan.payDay)) throw err(409, "This final pay is already approved — it never changes");
    const w = this.myWeek(personId, plan.payDay);
    const run = this.store.insert("payRuns", { payDay: plan.payDay, kind: "final", personId, payBy: plan.wagesBy, state: "approved", approvedAt: this.now(), approvedBy: user.id, totals: { total: w.total, superTotal: w.superTotal, moneyBack: w.moneyBack, people: 1 }, snapshot: [{ personId, total: w.total, hours: w.wages.hours, tax: w.tax, superTotal: w.superTotal }] }, user.id);
    for (const l of lockLines(run, [w])) this.store.insert("payLines", l, user.id);
    this.message(personId, "payslip", `Your final pay is approved: ${w.total.toFixed(2)} before tax, paid by ${plan.wagesBy}`);
    return { run, plan, week: w, lines: this.store.find("payLines", (l) => l.runId === run.id) };
  }
  /**
   * "Mark entered in Xero": the run is paid. tax = { personId: Xero's tax figure } read from Xero's payslips (the app never
   * works tax out itself). Each person is then emailed Ampy's detailed payslip: every line, every bonus, and Xero's tax.
   */
  markXero(user, payDay, { tax = {}, personId = null, former = false } = {}) {
    this.mustBeOffice(user); const run = personId ? this.store.find("payRuns", (r) => r.kind === "final" && r.personId === personId && r.state === "approved")[0] : former ? this.store.find("payRuns", (r) => r.kind === "former" && r.payDay === payDay && r.state === "approved")[0] : this.store.find("payRuns", (r) => r.payDay === payDay && r.state === "approved" && !r.personId && r.kind !== "former")[0]; if (!run) throw err(409, "Approve the run first");
    const xeroTax = Object.fromEntries(Object.entries(tax).filter(([, v]) => Number(v) >= 0).map(([k, v]) => [k, round2(Number(v))]));
    const row = this.store.update("payRuns", run.id, { state: "paid", xeroEnteredAt: this.now(), xeroEnteredBy: user.id, xeroTax }, user.id);
    for (const pid of new Set(this.store.find("payLines", (l) => l.runId === run.id).map((l) => l.personId))) {
      const slip = this.payslipDetail(pid, run);
      this.store.insert("messages", { personId: pid, kind: "payslip-email", channel: "email", state: "logged (prototype never sends)", subject: `Your Ampy payslip — ${payDay}`, text: slip.text, payslip: slip }, "system");
    }
    return row;
  }
  /** Ampy's detailed payslip for one person on a locked run: every line, the bonuses, super and Xero's tax. */
  payslipDetail(personId, run) {
    const ls = this.store.find("payLines", (l) => l.runId === run.id && l.personId === personId), p = this.person(personId);
    const label = (l) => ({ wages: `Wages (${l.snapshot?.hours ?? ""} h)`, allowance: `Allowance — ${l.snapshot?.name}`, meal: `Overtime meal ${l.snapshot?.day ?? ""}`, reimbursement: `Money back — ${l.snapshot?.note ?? ""} (Xero bill)`, "extra-pay": `Extra Pay — ${l.snapshot?.note ?? ""}` })[l.kind] ?? (l.snapshot?.label || `${l.kind}${l.snapshot?.jobNumber ? " " + l.snapshot.jobNumber : ""}`);
    const lines = ls.map((l) => ({ label: label(l), kind: l.kind, amount: l.pay, superInside: l.superAmount && l.kind !== "wages" ? l.superAmount : 0 }));
    const gross = round2(ls.filter((l) => l.kind !== "reimbursement").reduce((a, l) => a + l.pay, 0)), tax = run.xeroTax?.[personId] ?? null;
    const text = [`Payslip for ${p.name} — ${run.kind === "final" ? `final pay, paid by ${run.payBy}` : run.kind === "former" ? `bonuses after leaving, paid ${run.payDay}` : `paid ${run.payDay}`}`, ...lines.map((l) => `${l.label}: $${l.amount.toFixed(2)}${l.superInside ? ` (+ $${l.superInside.toFixed(2)} super inside the bonus)` : ""}`), `Gross: $${gross.toFixed(2)}`, tax == null ? "Tax: waiting for Xero's figure" : `Tax (from Xero): $${tax.toFixed(2)}`, tax == null ? "" : `Net: $${round2(gross - tax).toFixed(2)}`].filter(Boolean).join("\n");
    return { name: p.name, payDay: run.payDay, lines, gross, tax, net: tax == null ? null : round2(gross - tax), text };
  }
  xero(user, payDay, personId = null, former = false) { this.mustBeOffice(user); const fr = personId ? this.store.find("payRuns", (r) => r.kind === "final" && r.personId === personId)[0] : null; const run = personId ? fr : former ? this.formerRun(payDay) : this.mainRun(payDay); const weeks = personId ? [this.myWeek(personId, fr?.payDay ?? finalPayPlan(this.person(personId), this.s).payDay)] : former ? this.formerBonuses(user, payDay).people.map((x) => this.myWeek(x.personId, payDay)) : this.runStaff(payDay).map((p) => this.myWeek(p.id, payDay)); const rows = xeroRows(weeks); return { state: run?.state ?? "not built", rows, csv: xeroCsv(rows), note: "Bonuses already include super — never add super on top of them." }; }
  changed(user) { this.mustBeOffice(user); return changedAfterPayment(this.store.all("payLines"), this.book()); }
  payslips(user, personId) {
    this.mustBeSelfOrOffice(user, personId); const fy = `${dayOf(this.now()) < `${dayOf(this.now()).slice(0, 4)}-${this.s.financialYearStart}` ? Number(dayOf(this.now()).slice(0, 4)) - 1 : dayOf(this.now()).slice(0, 4)}-${this.s.financialYearStart}`;
    const runs = this.store.find("payRuns", (r) => r.state !== "draft" && r.payDay >= fy).sort((a, b) => a.payDay.localeCompare(b.payDay));
    let ytd = 0; const slips = runs.map((r) => { const lines = this.store.find("payLines", (l) => l.runId === r.id && l.personId === personId); const total = round2(lines.filter((l) => l.kind !== "reimbursement").reduce((a, l) => a + l.pay, 0)); ytd = round2(ytd + total); return { payDay: r.payDay, state: r.state, total, moneyBack: round2(lines.filter((l) => l.kind === "reimbursement").reduce((a, l) => a + l.pay, 0)), tax: r.xeroTax?.[personId] ?? null, taxFromXero: r.xeroTax?.[personId] != null, lines, ytd }; });
    return slips.reverse();
  }
  // ---- recalls: frozen while open; an admin releases (the fix's cost goes on the job, the profit check runs again)
  openRecall(user, jobId, { reason = "" } = {}) { this.mustBeOffice(user); const j = this.store.get("jobs", jobId); if (!j) throw err(404, "Job not found"); return this.store.update("jobs", jobId, { recallOpen: true, recallReason: reason, recallReleasedOn: null }, user.id); }
  releaseRecall(user, jobId, { extraCost = 0, note = "" } = {}) {
    this.mustBeOffice(user); const j = this.store.get("jobs", jobId); if (!j?.recallOpen) throw err(400, "No open recall on that job");
    if (!(Number(extraCost) >= 0)) throw err(400, "The fix's cost can't be negative");
    const row = this.store.update("jobs", jobId, { recallOpen: false, recallReleasedOn: dayOf(this.now()), recallCost: round2(Number(j.recallCost || 0) + Number(extraCost || 0)), recallNote: note }, user.id);
    const r = this.book().results[jobId];
    for (const id of r.earners) this.message(id, "recall", `Recall on job ${j.number} is fixed — ${r.lines.length ? `the 30-day wait starts again, so your bonus pays ${r.payDay}` : "but the job is now at or under its profit floor, so nothing pays"}`);
    return { job: row, bonus: r };
  }
  recalls(user) { this.mustBeOffice(user); const bk = this.book(); return this.store.find("jobs", (j) => bk.results[j.id]?.recallOpen).map((j) => ({ ...j, bonus: bk.results[j.id] })); } // opened by hand, or a linked recall job still open (Cody, 14 Dec)

  // ---- leave balances
  leaveBalance(user, personId) { this.mustBeSelfOrOffice(user, personId); return leaveBalance({ person: this.person(personId), requests: this.leaveFor(personId), today: dayOf(this.now()), settings: this.s }); }

  // ---- the technician's job cards: one card per job (sale + install together), stage tracker, "was / now"
  bonusCards(user, personId, payDay = this.runPayDay()) {
    this.mustBeSelfOrOffice(user, personId);
    const bk = this.book(), paid = this.paidRefs(), people = this.store.all("people");
    const archived = new Set(this.store.find("archives", (a) => a.personId === personId).map((a) => a.jobId));
    const cards = [];
    for (const job of this.store.all("jobs")) {
      const r = bk.results[job.id];
      if (!r || !r.earners.includes(personId)) continue; // a recall job has no card of its own (Cody, 14 Dec)
      const recallOpen = Boolean(r.recallOpen);
      const toCard = (l) => ({ kind: l.kind, fullPot: l.fullPot, pot: l.pot, pay: l.pay, superAmount: l.superAmount, sharePct: l.sharePct ?? null, paid: paid.has(`${job.id}:${personId}:${l.kind}`) });
      const mine = r.lines.filter((l) => l.personId === personId).map(toCard);
      const estimate = (r.estimate || []).filter((l) => l.personId === personId).map(toCard); // "if all goes well" (not finished / not paid yet)
      const missed = r.missed.filter((m) => m.personId === personId);
      const allPaid = mine.length > 0 && mine.every((l) => l.paid);
      const finished = Boolean(job.finishedOn), customerPaid = Boolean(job.paidOn);
      const holdDone = Boolean(r.payDay && r.payDay <= payDay && !recallOpen);
      const ongoing = r.status === "held" && (!finished || !customerPaid);
      const group = allPaid ? "paid" : ongoing ? "ongoing" : r.status === "held" ? "held" : !mine.length ? "missed" : r.payDay > payDay ? "held" : "this-week";
      const missedMoney = round2(mine.reduce((a, l) => a + (withSuper(l.fullPot, this.s, this.person(personId)).pay - l.pay), 0) + missed.reduce((a, m) => a + (m.wouldBe || 0), 0));
      const stage = [
        { key: "finished", label: "Job Finished", done: finished },
        { key: "paid", label: "Customer Paid", done: customerPaid },
        { key: "hold", label: recallOpen ? "Recall Open" : "30-Day Hold", done: holdDone, detail: recallOpen ? "frozen" : r.holdEnds ? `ends ${r.holdEnds}` : null, blocked: recallOpen },
        { key: "bonus", label: "Bonus Paid", done: allPaid, detail: group === "missed" ? null : recallOpen ? "after the recall is done" : r.payDay ? (allPaid ? r.payDay : `pays ${r.payDay}`) : null, none: group === "missed" },
      ];
      const current = stage.findIndex((x) => !x.done);
      cards.push({ jobId: job.id, jobNumber: job.number, trade: job.trade, subtotal: r.subtotal, marginBefore: r.marginBefore, margin: r.margin, target: r.target, floor: r.floor, share: r.share ?? null, status: r.status, group: archived.has(job.id) && group === "missed" ? "archived" : group, payDay: r.payDay ?? null, reason: r.reason, membershipSold: Boolean(job.membershipSold), financeFeePct: job.financeFeePct ?? null, receiptCost: r.receiptCost, recallOpen: Boolean(job.recallOpen), lines: mine, estimate, missed, missedMoney, partBonus: r.status === "part", flags: r.flags || [], working: r.working, stage: stage.map((x, i) => ({ ...x, current: i === current })), seller: people.find((p) => p.id === job.soldById)?.name ?? null });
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
  // ---- Awards (Kat #26): the office picks each person's Award as they're taken on (Electrical, Clerks or Plumbing). Logged.
  setAward(user, personId, { award } = {}) {
    this.mustBeOffice(user); const p = this.person(personId);
    if (!this.s.awards?.[award]) throw err(400, `Pick an Award: ${Object.keys(this.s.awards || {}).join(", ")}`);
    this.store.insert("settingsLog", { key: `award:${personId}`, before: p.award ?? null, after: award }, user.id);
    return this.store.update("people", personId, { award }, user.id);
  }
  setTeamBoard(user, personId, on) { this.mustBeSelfOrOffice(user, personId); if (user.id !== personId && !user.isAdmin) throw err(403, "Only you can choose this"); return this.store.update("people", personId, { teamBoard: Boolean(on) }, user.id); }

  // ---- Tax Holding: after each approved pay run, how much to set aside (PAYG estimate + super owing)
  taxHolding(user) { this.mustBeOffice(user); return taxHolding(this.store.all("payRuns"), this.store.all("setAside")); }
  markSetAside(user, runId) { this.mustBeOffice(user); const r = this.store.get("payRuns", runId); if (!r || r.state === "draft") throw err(400, "Approve the run first"); if (this.store.find("setAside", (m) => m.runId === runId).length) return { ok: true }; return this.store.insert("setAside", { runId }, user.id); }

  message(personId, kind, text) { this.store.insert("messages", { personId, kind, text, channel: "text", state: "logged (prototype never sends)" }, "system"); }
}

export function err(status, message) { const e = new Error(message); e.status = status; return e; }
/** "09:00" → "9 am", "14:00" → "2 pm", "20:30" → "8:30 pm". */
/** Fill {field} in a text. */
export const fillText = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m));
const TEXT_FIELD_NAMES = ["payDay", "hours", "bonuses", "moneyBack", "closes"], TEXT_FIELDS = { open: TEXT_FIELD_NAMES, reminder: TEXT_FIELD_NAMES };
export const clock12 = (t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? ":" + String(m).padStart(2, "0") : ""} ${h >= 12 ? "pm" : "am"}`; };
/** Pay Run filter: totals for office and technicians. */
function groupTotals(weeks) {
  const out = {};
  for (const g of ["office", "tech"]) { const ws = weeks.filter((w) => w.group === g); out[g] = { people: ws.length, total: round2(ws.reduce((a, w) => a + w.total, 0)), signed: ws.filter((w) => w.signState === "accepted").length }; }
  return out;
}

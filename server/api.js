// HTTP API (node:http, no packages). JSON in, JSON out. Pretend login: the `x-user` header is a person id ("wren") or
// "office". Staff can only read and act on their own; the office can do everything.
//   GET  /api/health                      GET  /api/settings                  GET  /api/people
//   GET  /api/my-week/:person[?payDay=]   POST /api/days/:person/accept {day}  POST /api/days/:person/fix {day,from,to,lunchMinutes,reason}
//   GET  /api/hour-fixes                  POST /api/hour-fixes/:id/decide {approve, reply}
//   POST /api/sign-off/:person {accept | challengedRefs, reason}   GET /api/challenges   POST /api/challenges/:id/decide {reply, adjustAmount}
//   GET  /api/leave[?person=]             POST /api/leave/:person {kind, from, to, partDay, hours}   POST /api/leave/:id/decide {approve, reason}
//   GET  /api/receipts[?person=]          POST /api/receipts/:person {shop,total,gst,jobNumber,paidWith}  POST /api/receipts/:id/decide {approve, reason}
//   GET  /api/bonuses/:person             GET  /api/pay-run[?payDay=]  POST /api/pay-run/build  POST /api/pay-run/approve {reason}  POST /api/pay-run/xero-entered
//   GET  /api/xero[?payDay=]  GET /api/xero.csv   GET /api/changed-after-payment   GET /api/payslips/:person   GET /api/messages[?person=]   GET /api/audit
//   GET  /api/bonus-cards/:person         POST /api/missed/:person/archive {jobId}   GET /api/leave-balance/:person
//   GET  /api/recalls (office: opened by hand, or a linked recall job still open)            POST /api/jobs/:id/open-recall {reason}     POST /api/jobs/:id/release-recall {extraCost, note}
//   POST /api/days/:person/note {day, note}   GET /api/scorecard/:person[?days=]   POST /api/scorecard/:person/team-board {on}
//   GET  /api/grow-my-pay/:person[?accepted=&sale=&profit=&days=]   GET /api/team-board[?days=]
//   GET  /api/tax-holding (office)        POST /api/tax-holding/:runId/set-aside
//   POST /api/certificates/:person {day}   POST /api/certificates/:person/waive {day, reason} (office: accept without one)
//   POST /api/leave/:id/consent (the person: use my annual leave if my sick leave runs out, Kat 10 Dec; a new sick request takes useAnnualLeave)
//   POST /api/leave/:id/pay-anyway {payAnyway} (office)   POST /api/meals/:person/waive {day} (office: told the day before)
//   POST /api/extra-pay/:person {amount, reason, payDay} (office)   GET /api/true-hourly/:person[?payDay=]
//   GET  /api/questions   POST /api/questions/:person {day, question} (office)   POST /api/questions/:id/answer {answer}
//   POST /api/reminders {kind: "open" | "reminder"} (office)   POST /api/settings/targets {targets: { Electrical: 65, … }} (office)
//   POST /api/settings/reminders {opensTime, closesTime, remindersAt: ["18:00", …], texts: {open, reminder}} (office — Cody #17)
//   POST /api/people/:person/award {award: "electrical" | "clerks" | "plumbing"} (office, Kat #26)
//   GET  /api/final-pay/:person   POST /api/final-pay/:person/approve   POST /api/final-pay/:person/xero-entered {tax}  (a leaver's own final pay run)
//   GET  /api/former-bonuses[?payDay=] (office or owner)   POST /api/former-bonuses/approve {payDay} (the owner)   GET /api/former-bonuses/xero[?payDay=]
//   POST /api/former-bonuses/xero-entered {payDay, tax} (office)  (former employees' bonuses, kept apart from the Thursday run — Kat, 14 Dec)
//   GET  /api/pay-run[?payDay=&group=office|tech]   POST /api/pay-run/xero-entered {payDay, tax: { personId: Xero's tax }}
//   POST /api/reset                       (office; wipes the throwaway JSON data and seeds the made-up company again)
//   POST /api/test-run                    (runs the scenarios against this server's own rules → { passed, failed, results })
import { createServer } from "node:http";
import { readFileSync, existsSync } from "node:fs";

export function makeHandler(payroll, { prototypeDir = null, runScenarios = null, reseed = null } = {}) {
  const P = payroll, st = payroll.store;
  const json = (res, status, body) => { res.writeHead(status, { "content-type": "application/json; charset=utf-8", "access-control-allow-origin": "*", "access-control-allow-headers": "content-type, x-user", "access-control-allow-methods": "GET, POST, OPTIONS" }); res.end(JSON.stringify(body)); };
  const body = (req) => new Promise((ok) => { let d = ""; req.on("data", (c) => (d += c)); req.on("end", () => { try { ok(d ? JSON.parse(d) : {}); } catch { ok({}); } }); });
  return async (req, res) => {
    try {
      if (req.method === "OPTIONS") return json(res, 204, {});
      const url = new URL(req.url, "http://x"); const parts = url.pathname.split("/").filter(Boolean); const q = Object.fromEntries(url.searchParams);
      if (parts[0] !== "api") {
        const file = prototypeDir && (parts.length ? new URL(parts.join("/"), prototypeDir) : new URL("index.html", prototypeDir));
        if (file && existsSync(file)) { res.writeHead(200, { "content-type": "text/html; charset=utf-8" }); return res.end(readFileSync(file)); }
        return json(res, 404, { error: "Not found" });
      }
      const userId = req.headers["x-user"]; const user = userId ? st.get("people", String(userId)) : null;
      const needUser = () => { if (!user) throw Object.assign(new Error("Log in first (x-user header)"), { status: 401 }); return user; };
      const [, r, a, b] = parts; const B = req.method === "POST" ? await body(req) : {};
      if (r === "health") return json(res, 200, { ok: true, now: P.now(), week: P.week() });
      if (r === "people" && b === "award") return json(res, 200, P.setAward(needUser(), a, B));
      if (r === "settings" && a === "targets") return json(res, 200, P.setTradeTargets(needUser(), B.targets || {}));
      if (r === "settings" && a === "reminders") return json(res, 200, P.setReminders(needUser(), B));
      if (r === "settings") { needUser(); return json(res, 200, user.isAdmin ? P.s : { payDay: P.s.payDay, profitTargets: P.s.profitTargets }); }
      if (r === "people") { needUser(); return json(res, 200, P.staff().map((p) => (user.isAdmin ? p : { id: p.id, name: p.name, role: p.role }))); }
      if (r === "my-week") { needUser(); P.mustBeSelfOrOffice(user, a); return json(res, 200, P.myWeek(a, q.payDay)); }
      if (r === "days" && b === "accept") return json(res, 200, P.acceptDay(needUser(), a, B.day));
      if (r === "days" && b === "fix") return json(res, 200, P.fixDay(needUser(), a, B));
      if (r === "hour-fixes" && !a) { P.mustBeOffice(needUser()); return json(res, 200, st.find("hourFixes", (f) => f.kind === "fix")); }
      if (r === "hour-fixes" && b === "decide") return json(res, 200, P.decideFix(needUser(), a, B));
      if (r === "sign-off") return json(res, 200, P.signOff(needUser(), a, B));
      if (r === "challenges" && !a) { P.mustBeOffice(needUser()); return json(res, 200, st.all("challenges")); }
      if (r === "challenges" && b === "decide") return json(res, 200, P.decideChallenge(needUser(), a, B));
      if (r === "leave" && !a) { needUser(); return json(res, 200, st.find("leave", (l) => user.isAdmin ? (!q.person || l.personId === q.person) : l.personId === user.id)); }
      if (r === "leave" && b === "decide") return json(res, 200, P.decideLeave(needUser(), a, B));
      if (r === "leave" && b === "pay-anyway") return json(res, 200, P.setLeavePaid(needUser(), a, B));
      if (r === "leave" && b === "consent") return json(res, 200, P.giveAnnualConsent(needUser(), a));
      if (r === "certificates" && b === "waive") return json(res, 200, P.waiveCertificate(needUser(), a, B));
      if (r === "certificates" && a) return json(res, 200, P.addCertificate(needUser(), a, B));
      if (r === "meals" && b === "waive") return json(res, 200, P.waiveMeal(needUser(), a, B));
      if (r === "extra-pay" && a) return json(res, 200, P.addExtraPay(needUser(), a, B));
      if (r === "true-hourly") return json(res, 200, P.trueHourly(needUser(), a, q.payDay));
      if (r === "questions" && !a) { needUser(); return json(res, 200, st.find("questions", (x) => user.isAdmin || x.personId === user.id)); }
      if (r === "questions" && b === "answer") return json(res, 200, P.answerQuestion(needUser(), a, B));
      if (r === "questions" && a) return json(res, 200, P.questionDay(needUser(), a, B));
      if (r === "reminders" && req.method === "POST") return json(res, 200, P.sendReminders(needUser(), B));
      if (r === "leave" && a) return json(res, 200, P.requestLeave(needUser(), a, B));
      if (r === "receipts" && !a) { needUser(); return json(res, 200, st.find("receipts", (x) => user.isAdmin ? (!q.person || x.personId === q.person) : x.personId === user.id)); }
      if (r === "receipts" && b === "decide") return json(res, 200, P.decideReceipt(needUser(), a, B));
      if (r === "receipts" && a) return json(res, 200, P.submitReceipt(needUser(), a, B));
      if (r === "bonuses") { needUser(); P.mustBeSelfOrOffice(user, a); const bk = P.book(); const mine = (l) => l.personId === a; return json(res, 200, { due: bk.due.filter(mine), held: bk.held.filter(mine), missed: bk.missed.filter(mine) }); }
      if (r === "days" && b === "note") return json(res, 200, P.addDayNote(needUser(), a, B));
      if (r === "scorecard" && b === "team-board") return json(res, 200, P.setTeamBoard(needUser(), a, B.on));
      if (r === "scorecard") return json(res, 200, P.scorecard(needUser(), a, q.days));
      if (r === "grow-my-pay") return json(res, 200, P.growMyPay(needUser(), a, { quotesAcceptedPct: q.accepted != null ? Number(q.accepted) : undefined, averageSale: q.sale != null ? Number(q.sale) : undefined, profitPct: q.profit != null ? Number(q.profit) : undefined }, q.days));
      if (r === "team-board") return json(res, 200, P.teamBoard(needUser(), q.days));
      if (r === "tax-holding" && b === "set-aside") return json(res, 200, P.markSetAside(needUser(), a));
      if (r === "tax-holding") return json(res, 200, P.taxHolding(needUser()));
      if (r === "bonus-cards") { needUser(); return json(res, 200, P.bonusCards(user, a, q.payDay)); }
      if (r === "missed" && b === "archive") return json(res, 200, P.archiveMissed(needUser(), a, B.jobId));
      if (r === "leave-balance") return json(res, 200, P.leaveBalance(needUser(), a));
      if (r === "recalls") return json(res, 200, P.recalls(needUser()));
      if (r === "jobs" && b === "open-recall") return json(res, 200, P.openRecall(needUser(), a, B));
      if (r === "jobs" && b === "release-recall") return json(res, 200, P.releaseRecall(needUser(), a, B));
      if (r === "pay-run" && !a) { P.mustBeOffice(needUser()); const v = P.viewRun(user, q.payDay); return json(res, 200, q.group ? { ...v, weeks: v.weeks.filter((w) => w.group === q.group), problems: v.problems.filter((x) => v.weeks.find((w) => w.personId === x.personId)?.group === q.group) } : v); }
      if (r === "former-bonuses" && a === "approve") return json(res, 200, P.approveFormerBonuses(needUser(), B.payDay ?? P.runPayDay()));
      if (r === "former-bonuses" && a === "xero-entered") return json(res, 200, P.markXero(needUser(), B.payDay ?? P.runPayDay(), { ...B, former: true }));
      if (r === "former-bonuses" && a === "xero") return json(res, 200, P.xero(needUser(), q.payDay ?? P.runPayDay(), null, true));
      if (r === "former-bonuses" && !a) return json(res, 200, P.formerBonuses(needUser(), q.payDay ?? P.runPayDay()));
      if (r === "final-pay" && a && b === "approve") return json(res, 200, P.approveFinalPay(needUser(), a));
      if (r === "final-pay" && a && b === "xero-entered") return json(res, 200, P.markXero(needUser(), null, { ...B, personId: a }));
      if (r === "final-pay" && a) return json(res, 200, P.finalPay(needUser(), a));
      if (r === "pay-run" && a === "build") return json(res, 200, P.buildRun(needUser(), B.payDay));
      if (r === "pay-run" && a === "approve") return json(res, 200, P.approveRun(needUser(), B.payDay ?? P.runPayDay(), B));
      if (r === "pay-run" && a === "xero-entered") return json(res, 200, P.markXero(needUser(), B.payDay ?? P.runPayDay(), B));
      if (r === "xero") return json(res, 200, P.xero(needUser(), q.payDay ?? P.runPayDay(), q.person ?? null));
      if (r === "xero.csv") { const x = P.xero(needUser(), q.payDay ?? P.runPayDay()); res.writeHead(200, { "content-type": "text/csv; charset=utf-8" }); return res.end(x.csv); }
      if (r === "changed-after-payment") return json(res, 200, P.changed(needUser()));
      if (r === "payslips") return json(res, 200, P.payslips(needUser(), a));
      if (r === "messages") { needUser(); return json(res, 200, st.find("messages", (m) => user.isAdmin ? (!q.person || m.personId === q.person) : m.personId === user.id)); }
      if (r === "audit") { P.mustBeOffice(needUser()); return json(res, 200, st.all("audit").slice(-200)); }
      if (r === "reset" && req.method === "POST") { P.mustBeOffice(needUser()); if (!reseed) return json(res, 501, { error: "No reseed wired" }); reseed(); return json(res, 200, { ok: true, note: "Throwaway data reset to the made-up company" }); }
      if (r === "test-run" && req.method === "POST") { P.mustBeOffice(needUser()); if (!runScenarios) return json(res, 501, { error: "No scenarios wired" }); return json(res, 200, await runScenarios()); }
      return json(res, 404, { error: "No such route" });
    } catch (e) { return json(res, e.status || 500, { error: e.message }); }
  };
}

export function startServer(payroll, opts = {}) { const srv = createServer(makeHandler(payroll, opts)); return new Promise((ok) => srv.listen(opts.port ?? 3100, () => ok(srv))); }

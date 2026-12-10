// Weekly sign-off. Pure. Ampy Payroll Manual (Sign-off and Pay Run): the window opens Wednesday when the person clocks off
// in ServiceTitan, or at 5 pm (whichever comes first), and closes Thursday at the time in Settings (9 am, when the office has
// ticked everything off — Cody #17). Accept =
// every line pays. Challenge = the challenged lines are held until the office replies, the rest pays. Not answered by the
// close = hours, leave and money back still pay; every bonus rolls to the next pay day. Casuals don't sign.
import { at, addDays } from "./dates.js";

/** clockOff = the person's Wednesday clock-out ("YYYY-MM-DDTHH:MM"), when there is one. */
export function windowFor(week, s, clockOff = null) {
  const wed = addDays(week.start, 6), five = `${wed}T${s.signOffOpensTime}`; // Wednesday = the week's start (Thursday) + 6 days
  const opens = clockOff && clockOff.startsWith(wed) && clockOff < five ? clockOff : five;
  return { opens, closes: `${week.payDay}T${s.signOffClosesTime}` };
}

export function signOffState(signOff, week, now, s, { clockOff = null, casual = false } = {}) {
  const w = windowFor(week, s, clockOff);
  if (casual) return "not-needed";
  if (signOff?.state === "accepted") return "accepted";
  if (signOff?.state === "challenged") return "challenged";
  if (at(now) >= at(w.closes)) return "not-answered";
  if (at(now) < at(w.opens)) return "not-yet";
  return "open";
}

/** Which lines pay this week, which are held (challenged) and which roll (not answered). lines carry { ref, kind }. */
export function applySignOff(lines, state, challengedRefs = []) {
  const ROLLS = new Set(["sales", "install", "review", "membership", "booking"]);
  const paid = [], held = [], rolled = [];
  for (const l of lines) {
    if (state === "challenged" && challengedRefs.includes(l.ref)) held.push(l);
    else if (state === "not-answered" && ROLLS.has(l.kind)) rolled.push(l);
    else paid.push(l);
  }
  return { paid, held, rolled };
}

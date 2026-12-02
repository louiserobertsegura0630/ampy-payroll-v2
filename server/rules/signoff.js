// Weekly sign-off. Pure. Mirrors Finance: the window opens Wednesday evening (or when the person clocks off) and closes
// Thursday morning. Accept = every line pays. Challenge = the challenged lines are held until the office replies, the rest
// pays. Not answered by the close = hours, leave and money back still pay; bonuses roll to the next pay day.
import { at, addDays } from "./dates.js";

export function windowFor(week, s) {
  // Wednesday = the week's start (Thursday) + 6 days
  return { opens: `${addDays(week.start, 6)}T${s.signOffOpensTime}`, closes: `${week.payDay}T${s.signOffClosesTime}` };
}

export function signOffState(signOff, week, now, s) {
  const w = windowFor(week, s);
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

// Settings = the rules. These are PLACEHOLDER example values so the public code never holds Ampy's real numbers.
// The real values go in server/settings.local.json (git-ignored) and are merged over these at start-up.
// Every setting change at runtime is logged in the audit log (never deleted).
import { readFileSync, existsSync } from "node:fs";

export const DEFAULTS = {
  payDay: "thursday", // the week is Thu → Wed, paid the Thursday after
  // hours (Payroll Manual › Hours and Overtime)
  lunchMinutes: 45, lunchAfterHours: 5, // no lunch clocked (or left running) → counts as 45 min; days of 5 h or less lose no lunch
  paidSmokoMinutes: 10, // Kat (#1): 10 min paid rest break (Electrical 13.9, Clerks 15.2) — never taken off pay
  minUnpaidLunchMinutes: 30, // the unpaid part of lunch is never under 30 min
  ordinaryDailyHours: 7.6, ordinaryWeeklyHours: 38, otFirstHours: 2, otFirstMult: 1.5, otAfterMult: 2,
  leaveCountsTowardWeek: true, // Kat (#12): leave and a public holiday not worked count toward the 38
  // when ordinary hours may be worked (Kat: each Award has its own). Weekday time outside the span is overtime.
  spans: { tech: { from: "06:00", to: "18:00" }, office: { from: "07:00", to: "19:00", saturdayTo: "12:30" } }, // Electrical 13.3; Clerks 13.3
  officeMaxOrdinaryDay: 10, // Clerks 21.1(b): past 10 ordinary hours in a day is overtime
  // weekends and public holidays: rate tiers and the minimum hours paid
  saturday: { firstHours: 2, firstMult: 1.5, afterMult: 2, minHours: 4, officeMinHours: 3 }, // Kat (#9): techs 4 h minimum, 2 h at 1.5× then 2× (Electrical 20.1, 20.3); office 3 h minimum only after 38 h that week (Clerks 21.4(b))
  sunday: { mult: 2, minHours: 4 },
  publicHolidayMult: 2.5, publicHolidayMinHours: 4,
  officeSaturdayMorning: { mult: 1.25 }, // Clerks 24.2: office staff whose agreed hours include Saturday morning (person.saturdayMorningOrdinary) — 7 am to 12:30 pm, while the week is under 38
  publicHolidays: ["2026-12-25", "2026-12-28", "2027-01-01", "2027-01-26"],
  // weekly award allowances (technicians): paid in full for any week with hours; none on the offset clause
  allowances: { tool: 22.31, industry: 41.41, licence: 40.29 },
  // overtime meals: on each day's own overtime past that day's ordinary finish. Techs: weekends and public holidays too
  // (Kat #15; Electrical 18.5(a)); office: overtime after their ordinary finish (Clerks 19.5), so none on Saturdays (Kat #25)
  meals: { tech: { afterHours: 2, amount: 20.60, weekends: true }, office: { overHours: 1.5, amount: 20.75, secondOverHours: 4, secondAmount: 16.62 } },
  // Award minimum rates (Kat #8, Electrical 16.2). A new line each year: it starts from the first full pay week on or after `from`.
  // An entry may also carry new `allowances` (they replace the ones above from that week).
  awardRates: [{ from: "2026-07-01", grade5: 29.45, grade1: 26.44 }],
  // apprentices: at least this % of the Electrical worker Grade 5 rate, by year (Kat #8, Electrical 16.4)
  apprenticePct: { standard: [50, 60, 70, 82], year12: [55, 65, 70, 82] },
  adultApprentice: { year1PctOfGrade5: 80, laterYears: "grade1", allowancePct: [80, 87, 87, 87] }, // 21 or over at the start (from 2014): Electrical 16.4(b)(v)–(vi)
  grade5Rate: null, // leave null — the rate comes from awardRates (a number here overrides it, for tests)
  apprenticeBelowMinimum: "top-up", // Kat (#8): pay the Award minimum AND flag it, so Kat fixes the rate in Xero
  // leave
  leaveHoursPerDay: 7.6, annualLeaveLoadingPct: 17.5,
  sickCertificateAfterDays: 0, // every sick day needs a certificate or statutory declaration (from 5 Nov)
  holdSickWithoutCertificate: false, // OFF on Live: sick pay is paid on time (Kat #21: don't hold the rest of the pay)
  annualLeaveHoursPerYear: 152, sickLeaveHoursPerYear: 76, // Kat (#2): 10 sick days (76 h) a year — the NES
  leaveHoursFromServiceTitan: 7.6, // Kat (#5): a leave day is 7.6 h (the person's ordinary day), not ServiceTitan's 8
  christmasDaysPay: "annual-leave", // Kat (#4): shutdown days are annual leave (with loading), taken off the balance
  shutdownDays: ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-04", "2027-01-05", "2027-01-06", "2027-01-07", "2027-01-08"], // ServiceTitan marks them "Public Holiday" — they are not
  noBalance: "unpaid", // no leave balance left → unpaid leave / unpaid sick leave (only the owner can pay it anyway — into a negative balance — with a written reason, Cody #21)
  sickRunsOut: "annual-then-unpaid", // Cody (#21, 10 Dec): sick or carer's leave runs out → the rest comes from annual leave (with loading), then unpaid.
  // Kat (10 Dec): annual leave is only used when the person ticked the consent box on that sick leave request; no tick → the rest is
  // unpaid. "unpaid" = straight to unpaid sick leave (Kat #10)
  sickAnnualNeedsConsent: true, // Kat (10 Dec): the box is never pre-ticked; the request keeps who, the date and time and the words agreed to
  sickAnnualConsentText: "I authorise AMPY to use my available annual leave balance to cover any portion of this sick leave request that exceeds my available paid personal/carer's leave balance. I understand that any remaining hours will be treated as unpaid leave.", // Kat's wording (10 Dec)
  partBalance: "split", // Kat (#10): balance runs out part-way through a day → pay what's left, the rest as sickRunsOut / noBalance say.
  // Confirmed 10 Dec (Louise: Cody's #21 answer already covers it)
  leaveBalanceSource: "xero", // Kat (#10): Xero's balance is the real one; the app starts from it (person.leaveOpening) and must be checked against it
  payAnywayMinReason: 5, // Kat (#10): paying leave past the balance is only for exceptional cases, approved and written down
  leaveNoticeDays: 14, // requests need 2 weeks' notice, or a reason (sick and carer's leave never)
  // bonuses (example values — set the real ones privately)
  salesPct: 5, installPct: 5, minJobSubtotal: 1000, holdDays: 30, // both jars need the job to be at least $1,000 before GST
  legacyBelowJob: 2000, legacyJobNumbers: ["2019"], // old system jobs never earn (number below 2000, plus #2019)
  membershipTargetDrop: 2.5, // a membership sold on the job lowers its profit target (and floor) by 2.5 points
  membershipDropNeeds2AWeek: false, // Cody (#16, 10 Dec): every membership job gets the drop — if selling a membership could cost a tech bonus, they won't sell it
  financeTargetDrop: "half-fee", // Cody (#6, 10 Dec): half the plan's merchant fee, so techs don't avoid finance and lose the job. "flat" = financeFlatDrop points.
  // Ed (#6): the fee itself stays in overhead (it goes into the rate we bill customers) — it is never a job cost
  financeFlatDrop: 2.5,
  // Cody (#6): the Customer Finance plans. A job carries its plan (job.financePlan) or its fee (job.financeFeePct).
  financePlans: [
    { key: "12-month", name: "12-month no-interest", feePct: 7 }, // the main one → target −3.5 points
    { key: "6-month-hybrid-1", name: "6-month hybrid (plan 1)", feePct: 1.75 }, // → −0.875
    { key: "6-month-hybrid-2", name: "6-month hybrid (plan 2)", feePct: 1.75 }, // → −0.875
  ],
  // Cody (#7, 10 Dec): leavers keep their bonuses. Kat (10 Dec): most Awards say the final pay goes out within 7 days of leaving
  // (Fair Work), so earned bonuses go with it — Cody's fallback. "final-pay" = a bonus due after the final pay is brought forward onto it
  // when its job was finished and paid in full by the end of the final pay week (no recall open); a bonus not earned by then is held for
  // review (Cody decides). The final pay also pays its bonuses without waiting for sign-off. The final pay is the Thursday after the pay
  // week they leave in, so it is never more than 7 days after the leaving day.
  // ("final-pay" was the 10 Dec rule; replaced by "as-due" on 14 Dec.)
  // Other values: "4-weeks" = Cody's first idea (paid as they come due for 4 more weekly pays; not allowed, Kat 10 Dec); "review" = every
  // bonus from the leaving date held (Kat #7); false = nothing from the leaving date; true = earn as normal
  // Kat (14 Dec): "as-due" = a leaver's bonuses are never cancelled. Those finalised and due by the final pay go in it; the rest keep
  // going through the normal 30-day wait and checks (a recall still restarts the wait) and are paid in the normal weekly pay run, with
  // the usual Thursday approval, once they clear (Louise, 14 Dec). A leaver can't sign off after the final pay, so those weeks need none.
  // Kat (14 Dec, second email): after the final pay they are NOT in the weekly Xero pay run, see formerBonusesSeparate.
  // Electrical Award clause 17.6: wages owed by the end of the next business day after leaving; other Award / NES amounts within 7 days.
  leaversEarn: "as-due",
  // Kat (14 Dec, second email): a former employee (after their final pay) no longer appears in the weekly Xero pay run. Their bonuses
  // are listed separately on the Pay Run, the owner (Cody) approves them, Kat pays them through Xero on their own, and the app keeps
  // every one on the outstanding list until it is paid. false = they go in the normal weekly pay run (Louise's first 14 Dec answer).
  formerBonusesSeparate: true,
  // Open for Cody (Kat, 14 Dec): a recall during the review period. true = the wait starts again from the day the recall is fixed
  // (today's rule); false = the bonus only stays on hold until the recall is fixed and the final margin is known, then pays on the
  // later of its first due day and the fix.
  recallRestartsWait: true,
  // Cody (14 Dec): a recall ServiceTitan links to the original job (recallForId). This fee on the recall invoice = the customer's issue,
  // nothing comes off anyone's bonus; not charged = our fault, the recall's time at burden rate (overtime after hours) goes on the
  // original job, for everyone who earns on it (seller and installers)
  recallFee: 199,
  // Open for Cody: do warranty jobs (linked by warrantyId) count the same way? false = today's rule (the manual: warranty jobs don't count)
  warrantyRecallsCount: false,
  leaverBonusWeeks: 4, // only for "4-weeks"
  leaverRuleCheckedByKat: true, // Kat (14 Dec): checked against the Electrical Award, clause 17.6
  leaverPaysOutAnnualLeave: true, // Cody (#7): unused annual leave is paid out on the final pay, with the 17.5% loading (Electrical 21.4(c), Clerks 32.3(b)) —
  // none when dismissed for misconduct (person.leftFor "misconduct"). Sick leave is never paid out (the NES).
  timeAllowance: "pay-gap", // Cody (#19, 10 Dec): option A — paid 20% less than the top tech → 20% more time (10 h sold → 12 h). "same-cost" = option B (12.5 h)
  timeAllowanceTopRate: null, // null = the highest pay rate among techs still here
  labourOnCostPct: 0, // only used when a person has no burden rate yet (then labour = rate × (1 + on-cost %), flagged). Ed and Cody are finalising each tech's burden rate (#18)
  overtimeJobCost: "job", // Ed (#18): overtime is charged to the job it was worked on. "spread" = over all the week's job hours (his fallback); "none" = no overtime in job costs
  hireMinimum: 500, // hire of $500 or more goes on the job's true cost
  sundriesPct: 0, // Sandbox adds 2% sundries to true cost; Live adds none
  rulesFrom: "2026-08-13", firstPayDay: "2026-11-05", // jobs paid before rulesFrom were paid the old way; bonuses due before the first pay day are paid once, as catch-up
  superRatePct: 12, // bonuses INCLUDE super: pay = pot ÷ 1.12
  // Kat (#11): super is only due on ordinary time earnings (OTE). true = super is paid on it.
  superOn: {
    ordinary: true, officeSaturday: true, // ordinary hours (office Saturday morning is ordinary time at 1.25×)
    ot1: false, ot2: false, saturday1: false, saturday2: false, sunday: false, // overtime is not OTE
    holiday: true, // Kat (#24): a public holiday worked gets super
    leave: true, leaveLoading: true, publicHoliday: true, // paid leave, its loading and a public holiday not worked
    leavePayout: false, // unused annual leave (and its loading) paid out on termination is not OTE or qualifying earnings (ATO, Payday Super
    // from 1 Jul 2026, Table 13) — Kat confirmed 10 Dec. Only the termination payout: leave taken keeps super, and so would a cash-out
    // during employment (the app has none)
    allowances: { tool: true, industry: true, licence: true }, // Kat (#11, #23): super on all three, each with its own setting
    meals: false, // overtime meals: never
  },
  // Awards (Kat #26). Each person is on one: person.award, else office → Clerks, trade Plumbing → Plumbing, everyone else →
  // Electrical. Plumbing is listed but not built yet: its hours work differently (8 h days with a rostered day off every
  // 4 weeks, or another arrangement agreed with the staff — clauses 15.2, 15.4), with its own rates and allowances. Until
  // the first plumber starts and Kat confirms how they will work, a plumber's wages, leave and allowances are done by hand.
  awards: {
    electrical: { code: "MA000025", name: "Electrical, Electronic and Communications Contracting Award 2020", built: true },
    clerks: { code: "MA000002", name: "Clerks – Private Sector Award 2020", built: true },
    plumbing: { code: "MA000036", name: "Plumbing and Fire Sprinklers Award 2020", built: false },
  },
  awardToConfirm: [], // Kat (#26) left air conditioning techs to Cody; Louise (10 Dec): they are on the Electrical Award, so nothing is flagged.
  // Put a trade back in here to flag its techs until person.award is set
  profitTargets: { Electrical: 65, Plumbing: 60, HVAC: 50, Solar: 50, Default: 65 }, // the owner edits these in Settings
  bonusFloorPts: 10, // floor = target − 10; between floor and target the sliding scale pays a part bonus
  reviewAmount: 30, reviewOfficeAmount: 30, reviewMinJob: 500, reviewsFrom: "2026-10-01", membershipPct: 10, bookingAmount: 5,
  rankWeights: { qualified: 100, apprentice4: 75, apprentice3: 60, apprentice2: 45, apprentice1: 30, office: 100 },
  noLevelWeight: 100, // no level set → counts as 100 and the office gets a flag
  // forgot to clock out: pay to the last job + the drive back + 6 min (van GPS later)
  driveBackMinutes: 25, unloadMinutes: 6,
  // scorecard (pays nothing)
  scoreGoals: { quotesAcceptedPct: 70, optionsPerQuote: 4, averageSale: 3000, profitPct: 65, recalls: 0, bookingRatePct: 90, membershipsPerWeek: 2 },
  scoreDefaultDays: 90,
  // sign-off (Cody #17, 10 Dec): timesheets open at 5 pm Wednesday (or when the person clocks off, if earlier); reminder texts at 6, 8 and
  // 9 pm to anyone who hasn't submitted; techs contact the office before the close if there's a problem; the office ticks everything off
  // by 9 am Thursday. Times and wording are editable (Payroll.setReminders, logged).
  signOffOpensDay: 3, signOffOpensTime: "17:00",
  signOffClosesTime: "09:00", // Cody (#17): the office ticks everything off by 9 am Thursday — unsigned bonuses roll at the close. Cody (10 Dec):
  // happy with 9 am, and it must be changeable without code — the office or the owner changes it on Settings › Sign-Off Times
  remindersAt: ["18:00", "20:00", "21:00"], // Wednesday
  // the texts: {payDay} {hours} {bonuses} {moneyBack} {closes} are filled in (either text can use any of them)
  signOffTexts: {
    open: "Your pay for {payDay} is ready: {hours} h, bonuses ${bonuses}, money back ${moneyBack}. Please check and submit by {closes} Thursday.",
    reminder: "Reminder: please check and submit your pay for {payDay} by {closes} Thursday — unsubmitted bonuses roll to next week. Problem? Contact the office.",
  },
  questionAnswerBy: "08:30", // the owner's question text: "please answer before 8:30 am" — leaves time before Kat starts at 9
  sickCertBlockRollsBonuses: true, // Cody (#21, 10 Dec): a missing certificate blocks Sign, so only the bonuses roll. Wages and sick pay still pay on time; an admin can waive the certificate for one case
  extraPayMinReason: 5,
  // tax: a rough weekly estimate for Tax Holding only — payslips use Xero's real figure
  taxBrackets: [[350, 0], [700, 0.19], [1800, 0.325], [Infinity, 0.37]],
  financialYearStart: "07-01",
};

export function loadSettings(file = new URL("./settings.local.json", import.meta.url)) {
  let local = {};
  try { if (existsSync(file)) local = JSON.parse(readFileSync(file, "utf8")); } catch { local = {}; }
  return mergeSettings(DEFAULTS, local);
}

/** Settings over settings: nested groups (targets, weights, allowances …) merge key by key. */
export function mergeSettings(base, over = {}) {
  const out = { ...base, ...over };
  for (const k of ["profitTargets", "rankWeights", "allowances", "saturday", "sunday", "officeSaturdayMorning", "scoreGoals", "adultApprentice", "signOffTexts"]) out[k] = { ...base[k], ...(over[k] || {}) };
  out.meals = { tech: { ...base.meals.tech, ...(over.meals?.tech || {}) }, office: { ...base.meals.office, ...(over.meals?.office || {}) } };
  out.spans = { tech: { ...base.spans?.tech, ...(over.spans?.tech || {}) }, office: { ...base.spans?.office, ...(over.spans?.office || {}) } };
  out.awards = Object.fromEntries([...new Set([...Object.keys(base.awards || {}), ...Object.keys(over.awards || {})])].map((k) => [k, { ...base.awards?.[k], ...(over.awards?.[k] || {}) }]));
  out.superOn = { ...base.superOn, ...(over.superOn || {}), allowances: { ...base.superOn?.allowances, ...(over.superOn?.allowances || {}) } };
  return out;
}

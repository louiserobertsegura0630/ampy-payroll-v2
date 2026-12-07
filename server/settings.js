// Settings = the rules. These are PLACEHOLDER example values so the public code never holds Ampy's real numbers.
// The real values go in server/settings.local.json (git-ignored) and are merged over these at start-up.
// Every setting change at runtime is logged in the audit log (never deleted).
import { readFileSync, existsSync } from "node:fs";

export const DEFAULTS = {
  payDay: "thursday", // the week is Thu → Wed, paid the Thursday after
  // hours (Payroll Manual › Hours and Overtime)
  lunchMinutes: 45, lunchAfterHours: 5, // no lunch clocked (or left running) → counts as 45 min; days of 5 h or less lose no lunch
  paidSmokoMinutes: 10, // Open question #1 (10 or 15?): the first part of lunch is a paid smoko
  minUnpaidLunchMinutes: 30, // the unpaid part of lunch is never under 30 min
  ordinaryDailyHours: 7.6, ordinaryWeeklyHours: 38, otFirstHours: 2, otFirstMult: 1.5, otAfterMult: 2,
  leaveCountsTowardWeek: true, // leave (and a public holiday not worked) counts toward the 38
  // weekends and public holidays: rate tiers and the minimum hours paid
  saturday: { firstHours: 2, firstMult: 1.5, afterMult: 2, minHours: 4, officeMinHours: 3 },
  sunday: { mult: 2, minHours: 4 },
  publicHolidayMult: 2.5, publicHolidayMinHours: 4,
  officeSaturdayMorning: { mult: 1.25, until: "12:30", maxHours: 5.5 }, // office only, and only after a full week
  publicHolidays: ["2026-12-25", "2026-12-28", "2027-01-01", "2027-01-26"],
  // weekly award allowances (technicians): paid in full for any week with hours; none on the offset clause
  allowances: { tool: 22.31, industry: 41.41, licence: 40.29 },
  // overtime meals: worked on each day's own overtime past that day's ordinary finish
  meals: { tech: { afterHours: 2, amount: 20.60 }, office: { overHours: 1.5, amount: 20.75, secondOverHours: 4, secondAmount: 16.62 } },
  // apprentices: at least this % of the Electrical worker Grade 5 rate, by year
  apprenticePct: { standard: [50, 60, 70, 82], year12: [55, 65, 70, 82] },
  grade5Rate: null, // Open question #8: the real Grade 5 rate (null = the minimum check is off)
  adultApprenticeRate: null, // Open question #8
  apprenticeBelowMinimum: "top-up", // Open question #8: "top-up" (pay the minimum and flag it) or "flag" (flag only)
  // leave
  leaveHoursPerDay: 7.6, annualLeaveLoadingPct: 17.5,
  sickCertificateAfterDays: 0, // every sick day needs a certificate or statutory declaration (from 5 Nov)
  holdSickWithoutCertificate: false, // OFF on Live: sick pay is paid on time; a missing certificate only blocks Sign
  annualLeaveHoursPerYear: 152, sickLeaveHoursPerYear: 76, // Open question #2 (6 or 10 sick days): today 10 days (76 h)
  leaveHoursFromServiceTitan: 7.6, // Open question #5 (8 h or 7.6 h a day): today the app pays 7.6
  christmasDaysPay: "public-holiday", // Open question #4: shutdown days marked "Public Holiday" pay as "public-holiday" or "annual-leave"
  shutdownDays: [], // Christmas shutdown days ServiceTitan marks "Public Holiday" (not real public holidays)
  noBalance: "unpaid", // no leave balance left → unpaid leave / unpaid sick leave (the owner can mark it paid by hand)
  partBalance: "split", // Open question #10: balance runs out part-way through a day → pay what's left, the rest unpaid
  leaveNoticeDays: 14, // requests need 2 weeks' notice, or a reason (sick and carer's leave never)
  // bonuses (example values — set the real ones privately)
  salesPct: 5, installPct: 5, minJobSubtotal: 1000, holdDays: 30, // both jars need the job to be at least $1,000 before GST
  legacyBelowJob: 2000, legacyJobNumbers: ["2019"], // old system jobs never earn (number below 2000, plus #2019)
  membershipTargetDrop: 2.5, // a membership sold on the job lowers its profit target (and floor) by 2.5 points
  membershipDropNeeds2AWeek: false, // Open question #11: today every membership job gets the drop
  financeTargetDrop: "half-fee", // Open question #6: "half-fee" (half the plan's merchant fee) or "flat" (financeFlatDrop points)
  financeFlatDrop: 2.5,
  leaversEarn: false, // Open question #7: people who left earn nothing from their leaving date
  labourOnCostPct: 0, // only used when a person has no burden rate yet (then labour = rate × (1 + on-cost %), flagged)
  overtimeJobCost: "spread", // Open question #13: overtime cost spread over the week's job hours
  hireMinimum: 500, // hire of $500 or more goes on the job's true cost
  sundriesPct: 0, // Sandbox adds 2% sundries to true cost; Live adds none
  rulesFrom: "2026-08-13", firstPayDay: "2026-11-05", // jobs paid before rulesFrom were paid the old way; bonuses due before the first pay day are paid once, as catch-up
  superRatePct: 12, // bonuses INCLUDE super: pay = pot ÷ 1.12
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
  // sign-off: opens Wednesday when the person clocks off (or at 5 pm), closes Thursday at the close time
  signOffOpensDay: 3, signOffOpensTime: "17:00",
  signOffClosesTime: "14:00", // Open question #12: today 2 pm (the owner checks from 5:30 am)
  remindersAt: ["20:00", "07:00"], // reminder texts: 8 pm Wednesday, 7 am Thursday
  questionAnswerBy: "09:00", // the owner's question text: "please answer before 9 am"
  sickCertBlockRollsBonuses: true, // Open question #16: a missing certificate blocks Sign, so bonuses roll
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
  for (const k of ["profitTargets", "rankWeights", "allowances", "saturday", "sunday", "officeSaturdayMorning", "scoreGoals"]) out[k] = { ...base[k], ...(over[k] || {}) };
  out.meals = { tech: { ...base.meals.tech, ...(over.meals?.tech || {}) }, office: { ...base.meals.office, ...(over.meals?.office || {}) } };
  return out;
}

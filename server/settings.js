// Settings = the rules. These are PLACEHOLDER example values so the public code never holds Ampy's real numbers.
// The real values go in server/settings.local.json (git-ignored) and are merged over these at start-up.
// Every setting change at runtime is logged in the audit log (never deleted).
import { readFileSync, existsSync } from "node:fs";

export const DEFAULTS = {
  payDay: "thursday", // the week is Thu → Wed, paid the Thursday after
  // hours
  lunchMinutes: 30, lunchAfterHours: 5, // unpaid lunch taken off a day over 5 h, unless the timesheets already show a gap that long
  ordinaryWeeklyHours: 38, otFirstHours: 2, otFirstMult: 1.5, otAfterMult: 2, weekendMult: 1.5, publicHolidayMult: 2.5,
  publicHolidays: ["2026-12-25", "2026-12-28", "2027-01-01", "2027-01-26"],
  // leave
  leaveHoursPerDay: 7.6, annualLeaveLoadingPct: 17.5, sickCertificateAfterDays: 1,
  annualLeaveHoursPerYear: 152, sickLeaveHoursPerYear: 76, // full-time: 4 weeks' annual leave + 10 sick days a year (accrue weekly)
  // bonuses (example values — set the real ones privately)
  salesPct: 5, installPct: 5, minJobSubtotal: 1000, holdDays: 30, // both jars need the job to be at least $1,000 before GST
  legacyBelowJob: 2000, legacyJobNumbers: [], // old system jobs never earn (number below 2000, plus any listed here)
  membershipTargetDrop: 2.5, // a membership sold on the job lowers its profit target (and floor) by 2.5 points
  labourOnCostPct: 0, // extra % on a tech's rate when working out a job's labour cost (0 = plain pay rate; Ed to set)
  rulesFrom: "2026-08-13", firstPayDay: "2026-11-05", // jobs paid before rulesFrom were paid the old way; bonuses due before the first pay day are paid once, as catch-up
  superRatePct: 12, // bonuses INCLUDE super: pay = pot ÷ 1.12
  profitTargets: { Electrical: 65, HVAC: 50, Plumbing: 60, Default: 65 }, // margin AFTER the full bonus must reach this
  bonusFloorPts: 10, // under the target but within this many points → a part bonus, sliding down to $0 at the floor
  reviewAmount: 30, reviewOfficeAmount: 30, membershipPct: 10, bookingAmount: 5,
  rankWeights: { qualified: 100, apprentice4: 75, apprentice3: 60, apprentice2: 45, apprentice1: 30, office: 100 },
  // forgot to clock out: proven finish = last job + drive back to the shed + unload (van GPS later)
  driveBackMinutes: 25, unloadMinutes: 10,
  // scorecard (pays nothing): goals from the 3 Dec meeting notes
  scoreGoals: { quotesAcceptedPct: 70, optionsPerQuote: 4, averageSale: 3000, profitPct: 65, recalls: 0, bookingRatePct: 90, membershipsPerMonth: 8 },
  scoreDefaultDays: 90,
  // sign-off
  signOffOpensDay: 3, signOffOpensTime: "17:00", signOffClosesTime: "08:00", // opens Wednesday 5 pm, closes Thursday 8 am
  // tax: a rough weekly estimate only — the real figure comes from Xero
  taxBrackets: [[350, 0], [700, 0.19], [1800, 0.325], [Infinity, 0.37]],
  financialYearStart: "07-01",
};

export function loadSettings(file = new URL("./settings.local.json", import.meta.url)) {
  let local = {};
  try { if (existsSync(file)) local = JSON.parse(readFileSync(file, "utf8")); } catch { local = {}; }
  return { ...DEFAULTS, ...local, profitTargets: { ...DEFAULTS.profitTargets, ...(local.profitTargets || {}) }, rankWeights: { ...DEFAULTS.rankWeights, ...(local.rankWeights || {}) } };
}

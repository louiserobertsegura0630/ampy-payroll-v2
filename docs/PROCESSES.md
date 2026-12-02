# Ampy Payroll v2 — the processes (and where each lives)

Every process the current Finance app runs, rebuilt from scratch here. Written so Ed can check the rules and Louise
can test them. Real values for percentages, targets and rates go in `server/settings.local.json` (never uploaded);
the code ships with placeholder examples.

| # | Process | Rule in plain words | Code | Checked by |
|---|---|---|---|---|
| 1 | People | Name, role, trade, hourly rate, rank (apprentice years change the install split), office or tradesperson, admin. Off-payroll people get bonuses only. | `server/seed.js`, `people` table | scenarios 1–6 |
| 2 | Hours worked | Clock-ins merged (overlaps never counted twice), each block on the day it starts. | `rules/hours.js` `mergeDays` | hours.test |
| 3 | Unpaid lunch | A day over 5 h loses 30 min, unless the timesheets already show a gap that long. | `rules/hours.js` `dayHours` | hours.test, scenario 2 |
| 4 | Overtime | Weekly: first 38 h ordinary, next 2 h at 1.5×, the rest at 2×. Saturday / Sunday 1.5×. Public holidays 2.5×. | `rules/hours.js` `weekHours` | hours.test, scenarios 1, 3 |
| 5 | Hour fixes | Staff fix a day (clock in, out, lunch, reason) → office approves (paid as fixed) or declines (paid as clocked) → the person gets a message. An office fix is approved at once. | `service.js` `fixDay`, `decideFix` | scenarios 9, 10 |
| 6 | Accept a day | Each finished day is accepted or fixed before sign-off. | `service.js` `acceptDay` | scenario 11 |
| 7 | Leave | Request → with office → approved / declined (reason) → message. Blocked periods refuse annual / unpaid; sick always allowed. | `service.js` `requestLeave`, `decideLeave`; `rules/leave.js` | hours.test, scenario 14 |
| 8 | Leave pay | 7.6 h a day at the rate (weekends / public holidays never), annual adds 17.5% loading, sick beyond the free day held until a certificate, unpaid $0. Never counts toward the 38. | `rules/leave.js` `leaveLines` | hours.test, scenario 4 |
| 9 | Sign-off window | Opens Wednesday 5 pm, closes Thursday 8 am. | `rules/signoff.js` | bonus.test |
| 10 | Sign-off | Accept (every day done first) = all pays. Challenge a line with a reason = that line held, the rest pays; the office replies (and can add an adjustment). Not answered = hours, leave and money back pay; bonuses roll to next Thursday. | `service.js` `signOff`, `decideChallenge`; `rules/signoff.js` `applySignOff` | scenarios 11–13 |
| 11 | Job bonus pots | Sales 5% of the subtotal ex GST to the seller (job ≥ $1,000). Install 5% shared by everyone with hours on the job, by counted hours = hours × rank weight (job ≥ $500). | `rules/bonus.js` `jobBonus`, `installShares` | bonus.test, scenarios 5, 6 |
| 12 | Profit check | Margin AFTER the full bonus = (subtotal − cost − recall cost − 10%) ÷ subtotal must reach the trade's target (Electrical 65, HVAC 50 …). Under the target but within 10 points → a part bonus sliding to $0 at the floor. Below → missed, with the reason. | `rules/bonus.js` | bonus.test |
| 13 | Super inside | A bonus includes super: pay = pot ÷ 1.12. Wages get 12% super on top. | `rules/bonus.js` `withSuper` | bonus.test, scenario 7 |
| 14 | 30-day hold | Payable on the first Thursday on or after (later of finished, fully paid) + 30 days. Not finished or not fully paid → held. | `rules/bonus.js` | bonus.test, scenario 6 |
| 15 | Recalls | A recall job's cost is added to the original job before the profit check. | `rules/bonus.js` | bonus.test |
| 16 | Reviews, memberships, bookings | 5-star review $30 to the lead tech (+ $30 office share when named); 4 stars nothing. Membership 10% of the payment. Booking $5 when the tech arrived. All super-inside. | `rules/bonus.js` | bonus.test, scenario 6 |
| 17 | Receipts | Submit → with office → approved (money back on the next Thursday, on top of pay) / declined (reason). Company card → filed, never paid back. | `service.js` `submitReceipt`, `decideReceipt` | scenario 15 |
| 18 | Pay run draft | Built for the Thursday from everything above, per person, with the sign-off applied. Problems listed (challenged lines, no pay rate). | `rules/payrun.js` `personWeek`; `service.js` `buildRun` | scenario 8 |
| 19 | Approve | Needs everyone signed, or a written reason (logged). Approving locks every line as a snapshot — the run never rebuilds. A bonus is never paid twice. | `service.js` `approveRun`; `rules/payrun.js` `lockLines` | scenarios 16, 17 |
| 20 | Entered in Xero | Approved → paid. | `service.js` `markXero` | scenario 17 |
| 21 | Changed after payment | A locked bonus line whose would-be amount now differs by more than $1 is listed; the paid line never changes by itself. | `rules/payrun.js` `changedAfterPayment` | scenario 18 |
| 22 | Xero sheet | One row per person: hours by bucket, wages, leave, bonuses (super inside), super in bonuses, money back, adjustments. CSV download. | `rules/payrun.js` `xeroRows`, `xeroCsv` | scenario 19 |
| 23 | Payslips | Per approved run, with year to date from 1 July; money back shown on top, not inside. | `service.js` `payslips` | scenario 20 |
| 24 | Tax | A rough estimate from placeholder brackets. The real figure comes from Xero. | `rules/tax.js` | bonus.test |
| 25 | Privacy | Staff see only their own; the office sees everyone. | `service.js` `mustBe…`, `api.js` | scenario 21, api.test |
| 26 | Messages | Wherever Finance texts or emails (fix decided, leave decided, challenge reply, payslip ready), a message row is logged. The prototype never sends. | `service.js` `message` | scenarios 9, 14 |
| 27 | Audit | Every insert / update logged with who, when, before, after. Nothing is ever deleted. | `server/store.js` | scenario 22 |
| 28 | Test Run | Every scenario runs on a fresh made-up company against hand-written expected answers: `npm run test:scenarios` or `POST /api/test-run`. | `test/scenarios.mjs` | — |

**Not built yet (Finance has these):** ServiceTitan / Xero / hub connections (this backend reads its own tables), receipt photo reading, texts actually sending, weighted "used vs quoted hours" on cards, Check Materials, scorecards and reports.

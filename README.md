# Ampy Payroll v2 — prototype

A clickable prototype of the new payroll system, built from scratch by Louise.

- **Made-up data only.** Every person, hour, dollar and receipt in here is invented. Nothing is connected to Xero, ServiceTitan, the bank or the Ampy Hub.
- **One file.** `prototype/index.html` is the whole app. Served by the backend (`npm start`) it shows **Live backend** and every tap goes through the API; opened on its own (GitHub Pages, the preview link) it shows **Built-in data** and runs on its own made-up figures.
- **Two sides.** Staff (phone first): Home, Hours, Payslips, Receipts, Time Off, sign-off and flag. Office: Pay Run, Who's Signed, Fixes & Flags, Xero export.
- **Pay rules are prototype rules**, not the real award rules. The real rules come later, with Ed's sign-off.

## Look
Ampy orange + blue, white cards, Day and Night. Layout from the dashboard template (Dec 2026).

## Free web address (GitHub Pages)
`docs/index.html` is the copy GitHub Pages serves. After changing `prototype/index.html`, run `node scripts/build-pages.mjs` and commit both.
Turn it on once: Settings › Pages › Source: Deploy from a branch › Branch `main`, folder `/docs` › Save.

## Backend (works, made-up data)
The same processes as the current Finance app, rebuilt from scratch and following the **Ampy Payroll Manual** — hours
(45-min lunch rule, weekly and day-by-day overtime, weekend minimums), allowances and overtime meals, leave (balances,
unpaid when used up, sick certificates), hour fixes, sign-off and challenges, job bonuses (sliding scale from the margin
before bonus, true cost at burden rate, 30-day hold, recalls), reviews / bookings / memberships, Extra Pay, receipts, the
Thursday pay run (approve, lock, Xero, detailed payslips), changed-after-payment, messages and an audit log. The list,
rule by rule, with where each lives and which test checks it — plus the open questions kept as settings:
`docs/PROCESSES.md`.

```
npm start                 # http://localhost:3100 — the API + the prototype page; made-up company seeded on first start
npm test                  # unit tests on the rules + the manual's worked examples (answers written by hand)
npm run test:scenarios    # the Test Run: 63 scenarios through the real processes on a fresh made-up company
```
Pretend login = the `x-user` header (`wren`, `jo`, … or `office`). Every route is listed at the top of `server/api.js`.
`POST /api/test-run` runs the scenarios on a running server. `PAYROLL_NOW=2026-12-02T18:00 npm start` freezes the clock
at the seed's Wednesday evening (sign-off open).

**Real numbers stay private.** `server/settings.js` holds placeholder example values (percentages, targets, rates).
Ampy's real ones go in `server/settings.local.json`, which git ignores. `data/*.json` (the throwaway database) is ignored too.

No packages to install: plain Node 20+.

## Free hosting (Render)
`render.yaml` describes one free web service. On render.com: New › Blueprint › pick this repo › Apply. The address Render
gives then serves the page with **Live backend** on. The free plan sleeps when idle (first open ~30 s) and keeps no files,
so the made-up data resets to the seed on every restart.

## Status
Prototype. Not the live system. Nothing is connected to Xero, ServiceTitan, the bank or the Ampy Hub.

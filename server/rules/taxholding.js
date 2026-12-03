// Tax Holding. Pure. Meeting notes 3 Dec: "Finance also shows how much to set aside after each pay run."
//   For each approved pay run: tax withheld from pay (PAYG — an ESTIMATE here; Xero has the real figure) + super owing
//   (12% on wages, plus the super inside bonuses) = the money to put aside. Super is paid to the funds each quarter, PAYG to
//   the tax office; the quarter's running totals are shown too.
import { round2 } from "./dates.js";

export const quarterOf = (day) => { const [y, m] = day.split("-").map(Number); const q = Math.floor((m - 1) / 3) + 1; return `${y} Q${q}`; };

/** runs = approved / paid pay runs with their snapshot [{ personId, total, tax, superTotal }]; setAside = marks. */
export function taxHolding(runs, setAside = []) {
  const rows = runs.filter((r) => r.state !== "draft").sort((a, b) => b.payDay.localeCompare(a.payDay)).map((r) => {
    const payg = round2((r.snapshot || []).reduce((a, x) => a + (x.tax || 0), 0));
    const sup = round2((r.snapshot || []).reduce((a, x) => a + (x.superTotal || 0), 0));
    const mark = setAside.find((m) => m.runId === r.id) ?? null;
    return { runId: r.id, payDay: r.payDay, quarter: quarterOf(r.payDay), payg, super: sup, total: round2(payg + sup), setAside: Boolean(mark), setAsideBy: mark?.createdBy ?? null, setAsideAt: mark?.createdAt ?? null };
  });
  const quarters = {};
  for (const r of rows) { const q = (quarters[r.quarter] ||= { quarter: r.quarter, payg: 0, super: 0, total: 0, notSetAside: 0 }); q.payg = round2(q.payg + r.payg); q.super = round2(q.super + r.super); q.total = round2(q.total + r.total); if (!r.setAside) q.notSetAside = round2(q.notSetAside + r.total); }
  return { runs: rows, quarters: Object.values(quarters) };
}

// The 7 days of a pay week (Thu → Wed) as "YYYY-MM-DD". Pure; shared by the pay run and the labour rules.
export const weekDaysOf = (week) => Array.from({ length: 7 }, (_, i) => { const d = new Date(Date.UTC(...week.start.split("-").map((n, j) => (j === 1 ? Number(n) - 1 : Number(n))))); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });

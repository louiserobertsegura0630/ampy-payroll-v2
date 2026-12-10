// The database: plain JSON files in data/ (one per table), kept in memory and written after every change.
// Rules: nothing is ever deleted — records change state (and keep their history); every write is logged in `audit`
// with who, when, before and after. Swap this for Postgres later without touching the rules.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";

export const TABLES = ["people", "timesheets", "jobs", "reviews", "memberships", "bookings", "leave", "blockedPeriods", "hourFixes", "signOffs", "challenges", "receipts", "payRuns", "payLines", "changes", "messages", "archives", "quotes", "calls", "estimates", "setAside", "dayNotes", "questions", "audit", "settingsLog"];

export function openStore(dir = new URL("../data/", import.meta.url)) {
  const path = (t) => new URL(`${t}.json`, dir);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  const db = {};
  for (const t of TABLES) { try { db[t] = existsSync(path(t)) ? JSON.parse(readFileSync(path(t), "utf8")) : []; } catch { db[t] = []; } }
  let seq = db.audit.length;
  const save = (t) => writeFileSync(path(t), JSON.stringify(db[t], null, 1));
  const now = () => new Date().toISOString();
  const api = {
    db,
    all: (t) => db[t],
    get: (t, id) => db[t].find((r) => r.id === id) ?? null,
    find: (t, fn) => db[t].filter(fn),
    nextId: (t) => `${t.slice(0, 3)}_${String(db[t].length + 1).padStart(4, "0")}`,
    /** Add a record. who = the person or "office" or "system". */
    insert(t, rec, who = "system") {
      const row = { id: rec.id ?? api.nextId(t), ...rec, createdAt: rec.createdAt ?? now(), createdBy: who };
      db[t].push(row); api.log(who, `insert ${t}`, null, row); save(t); return row;
    },
    /** Change a record's fields (state changes, replies). Never removes a record. */
    update(t, id, patch, who = "system") {
      const row = api.get(t, id); if (!row) throw new Error(`${t} ${id} not found`);
      const before = { ...row }; Object.assign(row, patch, { updatedAt: now(), updatedBy: who });
      api.log(who, `update ${t}`, before, row); save(t); return row;
    },
    log(who, action, before, after) { db.audit.push({ id: `aud_${String(++seq).padStart(6, "0")}`, at: now(), who, action, before, after }); save("audit"); },
    /** Only for tests and the "start again" button: wipes the throwaway JSON files, never a real database. */
    reset() { for (const t of TABLES) { db[t] = []; save(t); } seq = 0; },
    isEmpty: () => db.people.length === 0,
  };
  return api;
}

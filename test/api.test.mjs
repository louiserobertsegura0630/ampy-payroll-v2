// The HTTP API end to end: log in as staff / office with the x-user header, act, read back.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startServer } from "../server/api.js";
import { freshPayroll, runScenarios } from "./scenarios.mjs";

let srv, base;
before(async () => { srv = await startServer(freshPayroll(), { port: 0, runScenarios: () => runScenarios() }); base = `http://127.0.0.1:${srv.address().port}`; });
after(() => srv.close());
const call = async (path, user, body) => { const r = await fetch(base + path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", ...(user ? { "x-user": user } : {}) }, body: body ? JSON.stringify(body) : undefined }); return { status: r.status, body: await r.json() }; };

test("no login → 401; staff can't read the office pay run → 403", async () => {
  assert.equal((await call("/api/people")).status, 401);
  assert.equal((await call("/api/pay-run", "jo")).status, 403);
  assert.equal((await call("/api/my-week/wren", "jo")).status, 403);
});

test("Wren reads her week, accepts her days and signs off", async () => {
  const w = await call("/api/my-week/wren", "wren"); assert.equal(w.status, 200); assert.equal(w.body.total, 3056.83); assert.equal(w.body.signState, "open");
  for (const d of ["2026-11-26", "2026-11-27", "2026-11-30", "2026-12-01", "2026-12-02"]) assert.equal((await call("/api/days/wren/accept", "wren", { day: d })).status, 200);
  const so = await call("/api/sign-off/wren", "wren", { accept: true }); assert.equal(so.status, 200); assert.equal(so.body.state, "accepted");
  assert.equal((await call("/api/my-week/wren", "wren")).body.signState, "accepted");
});

test("the office builds, approves (with a reason) and exports the run; payslips and messages appear", async () => {
  const b = await call("/api/pay-run", "office"); assert.equal(b.body.totals.total, 11328.11); // incl. Sam's $20.60 Saturday overtime meal (Kat #15)
  assert.equal((await call("/api/pay-run/approve", "office", {})).status, 409);
  const a = await call("/api/pay-run/approve", "office", { reason: "Everyone was told by phone" }); assert.equal(a.status, 200); assert.equal(a.body.run.state, "approved");
  const x = await fetch(base + "/api/xero.csv", { headers: { "x-user": "office" } }); assert.equal(x.headers.get("content-type"), "text/csv; charset=utf-8"); assert.equal((await x.text()).split("\n").length, 6);
  const slips = await call("/api/payslips/wren", "wren"); assert.equal(slips.body[0].total, 3056.83);
  const msgs = await call("/api/messages", "wren"); assert.ok(msgs.body.some((m) => m.kind === "payslip"));
});

test("POST /api/test-run runs every scenario on a fresh copy and reports pass / fail", async () => {
  const r = await call("/api/test-run", "office", {}); assert.equal(r.status, 200); assert.equal(r.body.failed, 0, JSON.stringify(r.body.results.filter((x) => !x.ok), null, 1)); assert.ok(r.body.total >= 20);
});

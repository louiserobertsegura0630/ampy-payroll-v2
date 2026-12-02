// Start the backend: node server/index.js  → http://localhost:3100  (the prototype page is served at / too)
// Made-up data is seeded on first start. PAYROLL_NOW=2026-12-02T14:00 freezes the clock (the tests do this).
import { openStore } from "./store.js";
import { loadSettings } from "./settings.js";
import { seed, TODAY } from "./seed.js";
import { Payroll } from "./service.js";
import { startServer } from "./api.js";
import { runScenarios } from "../test/scenarios.mjs";

const store = openStore();
if (store.isEmpty()) seed(store);
const clock = process.env.PAYROLL_NOW ? () => process.env.PAYROLL_NOW : () => new Date().toISOString().slice(0, 16);
const payroll = new Payroll(store, loadSettings(), clock);
const port = Number(process.env.PORT || 3100);
await startServer(payroll, { port, prototypeDir: new URL("../prototype/", import.meta.url), runScenarios: () => runScenarios({ fresh: true }), reseed: () => { store.reset(); seed(store); } });
console.log(`Ampy Payroll v2 backend on http://localhost:${port}  (today ${payroll.now()}, pay day ${payroll.week().payDay}; made-up data; nothing is sent anywhere)`);
console.log(`Tip: PAYROLL_NOW=${TODAY} node server/index.js  freezes the clock at the seed's Wednesday`);

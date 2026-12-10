// Ampy Test Co — a MADE-UP company for the prototype and its tests. Nobody here is real. Week Thu 26 Nov – Wed 2 Dec 2026,
// paid Thu 3 Dec. Figures are chosen so the hand-written expected answers in test/ are easy to check by hand.
export const TODAY = "2026-12-02T18:00"; // Wednesday 6 pm — the sign-off window is open (it opens at clock-off or 5 pm, closes Thu 9 am, Cody #17)

export function seed(store) {
  const who = "seed";
  const people = [
    { id: "wren", name: "Wren Hale", role: "Electrician", trade: "Electrical", rate: 55, rank: "qualified", employmentType: "full-time", email: "wren@example.com", mobile: "0491 570 156", leaveOpening: { asAt: "2026-11-26", annual: 60.8, sick: 38 } },
    { id: "jo", name: "Jo Park", role: "Apprentice (yr 3)", trade: "Electrical", rate: 32, rank: "apprentice3", apprenticeType: "standard", employmentType: "full-time", email: "jo@example.com", mobile: "0491 570 157", leaveOpening: { asAt: "2026-11-26", annual: 22.8, sick: 15.2 } },
    { id: "sam", name: "Sam Reyes", role: "HVAC Technician", trade: "HVAC", rate: 58, rank: "qualified", employmentType: "full-time", email: "sam@example.com", mobile: "0491 570 158", leaveOpening: { asAt: "2026-11-26", annual: 98.8, sick: 53.2 } },
    { id: "alex", name: "Alex Moss", role: "CSR (office)", trade: "Office", rate: 34, rank: "office", employmentType: "full-time", email: "alex@example.com", mobile: "0491 570 159", isOffice: true, leaveOpening: { asAt: "2026-11-26", annual: 41.8, sick: 30.4 } },
    { id: "tilly", name: "Tilly Marsh", role: "Electrician", trade: "Electrical", rate: 55, rank: "qualified", employmentType: "full-time", email: "tilly@example.com", mobile: "0491 570 160", leaveOpening: { asAt: "2026-11-19", annual: 45.6, sick: 30.4 } },
    { id: "owner", name: "Dana Cole", role: "Owner", trade: "Electrical", rank: "qualified", isOwner: true, email: "dana@example.com" }, // made up — the owner never earns a bonus and isn't in the pay run
    { id: "office", name: "Office", role: "Admin", isAdmin: true, email: "office@example.com" },
  ];
  people.forEach((p) => store.insert("people", p, who));

  // timesheets: Thu 26 Nov → Wed 2 Dec (Melbourne times written down)
  const sheet = (personId, day, from, to, jobId = null) => store.insert("timesheets", { personId, from: `${day}T${from}`, to: `${day}T${to}`, jobId }, who);
  const W = ["2026-11-26", "2026-11-27", "2026-11-28", "2026-11-29", "2026-11-30", "2026-12-01", "2026-12-02"];
  // Lunch rule: no lunch clocked → 45 min, of which 10 min is a paid smoko → 35 min unpaid on any day over 5 h.
  // Wren: 8.2 / 7.9 / – / – / 8.5 / 9.1 / 6.2 paid (each day one block, 35 min taken off) → 39.9 h. Weekly: 38 ord + 1.9 at 1.5×
  // ($2,246.75); day by day: 36.6 ord + 3.3 at 1.5× ($2,285.25) → she is a tech, so day by day pays
  sheet("wren", W[0], "07:00", "15:47", "j4102"); sheet("wren", W[1], "07:00", "15:29", "j4102"); sheet("wren", W[4], "07:00", "16:05", "j4088"); sheet("wren", W[5], "07:00", "16:41", "j4088"); sheet("wren", W[6], "07:00", "13:47");
  // Jo: 7.6 × 4 + 8.4 → 38.8 h (Tue has two blocks with a 45-min gap = her lunch: 10 min of it paid → 8.23 worked + 0.17 = 8.4)
  for (const d of [W[0], W[1], W[4], W[6]]) sheet("jo", d, "07:00", "15:11", "j4088");
  sheet("jo", W[5], "07:00", "11:00", "j4088"); sheet("jo", W[5], "11:45", "15:59", "j4088");
  // Sam: 8 × 5 weekdays + 4 h Saturday → 40 h weekdays (38 + 2 at 1.5×) + Saturday 2 h at 1.5× and 2 h at 2×
  for (const d of [W[0], W[1], W[4], W[5], W[6]]) sheet("sam", d, "07:00", "15:35", "j4110");
  sheet("sam", W[2], "08:00", "12:00", "j4110");
  // Alex (office): 7.6 × 5
  for (const d of [W[0], W[1], W[4], W[5], W[6]]) sheet("alex", d, "08:30", "16:41");
  // Tilly: 4 days of 7.6 (Thu off = approved annual leave, which counts toward her 38)
  for (const d of [W[1], W[4], W[5], W[6]]) sheet("tilly", d, "07:00", "15:11", "j4121");

  // jobs (invoices): subtotal ex GST, cost = materials + labour, hours on the job per person
  store.insert("jobs", { id: "j4102", number: "#4102", trade: "Electrical", subtotal: 4250, cost: 900, soldById: "wren", hoursByPerson: { wren: 16.1 }, finishedOn: "2026-10-30", paidOn: "2026-11-02", recallCost: 0 }, who); // + Wren's $86.40 receipt ($78.55 ex GST) = $978.55 cost → 76.98% before bonus, 66.98% after → full; paid 2 Nov + 30 = 2 Dec → Thu 3 Dec
  store.insert("jobs", { id: "j4088", number: "#4088", trade: "Electrical", subtotal: 3000, cost: 800, soldById: "wren", hoursByPerson: { wren: 6, jo: 2.5 }, finishedOn: "2026-10-29", paidOn: "2026-11-03", recallCost: 0 }, who); // 73.33% before bonus → (73.33 − 55) ÷ 20 = 91.67% of each jar; install split 6 : 1.5 counted hours = 80 / 20
  store.insert("jobs", { id: "j4110", number: "#4110", trade: "HVAC", subtotal: 3600, cost: 1500, soldById: "sam", hoursByPerson: { sam: 20 }, finishedOn: "2026-11-01", paidOn: "2026-11-03", recallCost: 0 }, who); // 58.33% before bonus (48.33% after the full bonus < 50 target) → (58.33 − 40) ÷ 20 = 91.67% part
  store.insert("jobs", { id: "j4121", number: "#4121", trade: "Electrical", subtotal: 1800, cost: 300, soldById: "tilly", hoursByPerson: { tilly: 9 }, finishedOn: "2026-11-28", paidOn: null, recallCost: 0 }, who); // not paid yet → held
  store.insert("jobs", { id: "j4130", number: "#4130", trade: "Electrical", subtotal: 900, cost: 200, soldById: "tilly", hoursByPerson: { tilly: 3 }, finishedOn: "2026-10-28", paidOn: "2026-11-03", recallCost: 0 }, who); // under $1,000 sales minimum → install only

  store.insert("jobs", { id: "j1950", number: "#1950", trade: "Electrical", subtotal: 2400, cost: 500, soldById: "wren", hoursByPerson: { wren: 6 }, finishedOn: "2026-10-20", paidOn: "2026-10-22", recallCost: 0 }, who); // old system job (below #2000) → never earns
  store.insert("jobs", { id: "j4155", number: "#4155", trade: "Electrical", subtotal: 2600, cost: 600, soldById: "tilly", hoursByPerson: { tilly: 8 }, finishedOn: "2026-10-15", paidOn: "2026-10-16", recallCost: 0, recallOpen: true, recallReason: "Smoke alarm chirping again" }, who); // 30 days long over, but a recall is open → frozen
  store.insert("jobs", { id: "j4170", number: "#4170", trade: "Electrical", subtotal: 2000, cost: 400, soldById: "owner", hoursByPerson: { owner: 4, tilly: 4 }, finishedOn: "2026-10-30", paidOn: "2026-11-02", recallCost: 0 }, who); // owner sold + worked → no sale jar for anyone; Tilly gets the whole install jar

  store.insert("reviews", { id: "rv1", stars: 5, leadTechId: "wren", officeId: "alex", state: "approved", date: "2026-11-27", payDay: "2026-12-03", reviewer: "Sam T.", techNamed: true }, who);
  store.insert("reviews", { id: "rv2", stars: 5, leadTechId: "wren", officeId: null, state: "approved", date: "2026-11-30", payDay: "2026-12-03", reviewer: "Pat L.", techNamed: true }, who);
  store.insert("reviews", { id: "rv3", stars: 4, leadTechId: "sam", officeId: null, state: "approved", date: "2026-11-30", payDay: "2026-12-03", reviewer: "Lee K." }, who); // 4 stars → nothing
  store.insert("bookings", { id: "bk1", bookedById: "alex", jobNumber: "#4140", jobType: "Electrical Sales", techArrived: true, payDay: "2026-12-03" }, who); // new sales job → $5
  store.insert("bookings", { id: "bk2", bookedById: "alex", jobNumber: "#4141", jobType: "Electrical Sales", techArrived: false, payDay: "2026-12-03" }, who); // cancelled before arrival → nothing
  store.insert("bookings", { id: "bk3", bookedById: "alex", jobNumber: "#4142", jobType: "Electrical Install", techArrived: true, payDay: "2026-12-03" }, who); // install → nothing
  store.insert("bookings", { id: "bk4", bookedById: "alex", jobNumber: "#4140", jobType: "Electrical Sales", techArrived: true, payDay: "2026-12-03" }, who); // same job booked again → nothing (once per job)
  store.insert("bookings", { id: "bk5", bookedById: "alex", jobNumber: "#4143", jobType: "Electrical Sales (Free)", techArrived: true, payDay: "2026-12-03" }, who); // "(Free)" → nothing
  store.insert("bookings", { id: "bk6", bookedById: "owner", jobNumber: "#4144", jobType: "HVAC Sales", techArrived: true, payDay: "2026-12-03" }, who); // owner → never

  store.insert("leave", { id: "lv1", personId: "tilly", kind: "annual", from: "2026-11-26", to: "2026-11-26", partDay: false, state: "approved", decidedBy: "office" }, who);
  store.insert("leave", { id: "lv2", personId: "jo", kind: "annual", from: "2026-12-14", to: "2026-12-14", partDay: false, state: "with office" }, who);
  store.insert("blockedPeriods", { id: "bp1", from: "2026-12-21", to: "2027-01-08", message: "Christmas shutdown — no annual leave" }, who);

  // scorecard data (made up): quotes given in the last 90 days, the office's calls, memberships sold
  const quote = (techId, date, options, sold, value) => store.insert("quotes", { techId, date, options, sold, value: sold ? value : 0, quoted: value }, who);
  // Wren: 10 quotes, 7 sold (70%), 40 options (4.0 a quote), sold $21,000 (average $3,000)
  [["2026-09-14", 4, true, 3000], ["2026-09-28", 5, false, 2200], ["2026-10-06", 3, true, 2500], ["2026-10-15", 4, true, 3500], ["2026-10-27", 4, false, 1900],
   ["2026-11-03", 4, true, 3000], ["2026-11-12", 5, true, 4000], ["2026-11-19", 3, false, 2600], ["2026-11-24", 4, true, 2000], ["2026-11-30", 4, true, 3000]].forEach((q) => quote("wren", ...q));
  // Sam: 8 quotes, 6 sold (75%), 34 options (4.25), sold $24,000 (average $4,000)
  [["2026-09-10", 4, true, 3600], ["2026-09-24", 4, true, 4200], ["2026-10-08", 5, false, 3100], ["2026-10-22", 4, true, 3900],
   ["2026-11-05", 4, true, 4500], ["2026-11-16", 5, false, 2800], ["2026-11-23", 4, true, 3000], ["2026-11-30", 4, true, 4800]].forEach((q) => quote("sam", ...q));
  // Tilly: 6 quotes, 3 sold (50%), 18 options (3.0), sold $6,400 (average $2,133.33)
  [["2026-09-18", 3, true, 2600], ["2026-10-02", 3, false, 1500], ["2026-10-20", 2, true, 1800], ["2026-11-06", 4, false, 2900], ["2026-11-18", 3, true, 2000], ["2026-11-27", 3, false, 1700]].forEach((q) => quote("tilly", ...q));
  // Alex (office): 20 calls in November, 18 booked (90%)
  for (let i = 0; i < 20; i++) store.insert("calls", { csrId: "alex", date: `2026-11-${String(3 + i).padStart(2, "0")}`, booked: i !== 4 && i !== 13 }, who);
  // memberships Wren sold in November — 10% of each payment pays from January (not in this week's pay)
  store.insert("memberships", { id: "ms1", soldById: "wren", soldOn: "2026-11-10", amount: 33, payDay: "2027-01-07" }, who);
  store.insert("memberships", { id: "ms2", soldById: "wren", soldOn: "2026-11-24", amount: 33, payDay: "2027-01-07" }, who);

  store.insert("receipts", { id: "rc1", personId: "wren", shop: "Rexel Bendigo", total: 86.4, gst: 7.85, jobNumber: "#4102", paidWith: "reimburse", state: "approved", decidedOn: "2026-11-30", decidedBy: "office" }, who);
  store.insert("receipts", { id: "rc2", personId: "sam", shop: "BP Golden Square", total: 72.15, gst: 6.56, jobNumber: null, paidWith: "card", cardLast4: "4821", state: "filed" }, who);
  store.insert("receipts", { id: "rc3", personId: "jo", shop: "Bunnings Epsom", total: 48.9, gst: 4.45, jobNumber: "#4088", paidWith: "reimburse", state: "with office" }, who);
}

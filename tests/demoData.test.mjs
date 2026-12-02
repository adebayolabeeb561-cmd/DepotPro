// Run with:  node --test tests/demoData.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { installBrowserShims } from "./shim.mjs";

const memory = installBrowserShims();

// Imported AFTER the shims exist, because the app's storage layer needs localStorage.
const config = await import("../js/config.js");
const demo = await import("../js/data/demoData.js");
const store = await import("../js/data/store.js");
const storage = await import("../js/data/storage.js");
const dashboard = await import("../js/services/dashboardService.js");
const finance = await import("../js/services/financeService.js");
const accounts = await import("../js/services/accountService.js");
const inventory = await import("../js/services/inventoryService.js");
const stock = await import("../js/services/stockService.js");
const { toISODate, addDays } = await import("../js/utils.js");

const today = toISODate();
const startDate = addDays(today, -(demo.DEMO_PLAN.days - 1));
const sum = (list, pick) => list.reduce((total, item) => total + pick(item), 0);
const countsNow = () => Object.fromEntries(
  ["products", "customers", "suppliers", "sales", "purchases", "expenses", "payments", "stockMovements", "accountEntries"].map((n) => [n, store.getAll(n).length])
);

let firstRun; // record counts after the first successful load

test.beforeEach(() => { memory.clear(); memory.writes = 0; });

test("the demo plan matches the app's rules", () => {
  assert.doesNotThrow(() => demo.checkDemoPlan());
});

test("a payment method the app rejects is named BEFORE anything is saved", () => {
  const original = [...config.PURCHASE_PAYMENT_METHODS];
  config.PURCHASE_PAYMENT_METHODS.splice(0, config.PURCHASE_PAYMENT_METHODS.length, "cash", "card"); // 'transfer' no longer accepted
  try {
    assert.throws(() => demo.loadDemoData(), /purchase payment method is "transfer" but the app only accepts: cash, card/i);
    assert.equal(memory.length, 0, "nothing may be saved");
  } finally {
    config.PURCHASE_PAYMENT_METHODS.splice(0, config.PURCHASE_PAYMENT_METHODS.length, ...original);
  }

  const plan = demo.DEMO_PLAN;
  const originalMethod = plan.customerPayment;
  plan.customerPayment = "cheque";
  try {
    assert.throws(() => demo.loadDemoData(), /customer debt-payment method is "cheque"/i);
    assert.equal(memory.length, 0);
  } finally {
    plan.customerPayment = originalMethod;
  }
});

test("loading demo data creates products, purchases, sales and expenses", () => {
  const counts = demo.loadDemoData();
  firstRun = counts;
  console.log("  created:", JSON.stringify(counts));

  assert.equal(counts.products, 10);
  assert.equal(counts.customers, 5);
  assert.equal(counts.suppliers, 1);
  assert.equal(counts.purchases, 1 + demo.DEMO_PLAN.restockDays.length);
  assert.ok(counts.sales >= 100 && counts.sales <= 135, `sales: ${counts.sales}`);
  assert.equal(counts.expenses, 17); // 7 weekly x 2 + 3 utilities
  assert.ok(counts.stockMovements > counts.sales);
  assert.deepEqual(counts, countsNow());
  assert.equal(storage.loadJSON("demoLoaded", false), true);
});

test("every stored payment method is one the app accepts", () => {
  demo.loadDemoData();
  for (const s of store.getAll("sales")) assert.ok(config.PAYMENT_METHODS.includes(s.paymentMethod), `sale ${s.invoiceNo}`);
  for (const p of store.getAll("purchases")) assert.ok(config.PURCHASE_PAYMENT_METHODS.includes(p.paymentMethod), `purchase ${p.purchaseNo}`);
  for (const p of store.getAll("payments")) assert.ok(config.CUSTOMER_PAYMENT_METHODS.includes(p.method), "customer payment");
  for (const e of store.getAll("expenses")) assert.ok(e.paymentMethod === "" || config.EXPENSE_PAYMENT_METHODS.includes(e.paymentMethod), `expense ${e.expenseNo}`);
  // No duplicate ids or invoice numbers, nothing voided.
  const ids = ["products", "customers", "sales", "purchases", "expenses", "stockMovements"].flatMap((n) => store.getAll(n).map((r) => r.id));
  assert.equal(new Set(ids).size, ids.length);
  const invoices = store.getAll("sales").map((s) => s.invoiceNo);
  assert.equal(new Set(invoices).size, invoices.length);
  assert.ok(store.getAll("sales").every((s) => s.status === "active"));
});

test("dashboard figures are produced and agree with independent sums of the raw records", () => {
  demo.loadDemoData();
  const data = dashboard.getDashboardData(today);
  assert.equal(data.hasData, true);
  assert.equal(data.isDemo, true);
  for (const value of Object.values(data.cards)) assert.ok(value === null || Number.isFinite(value));

  // Sales, expenses, profit: recomputed straight from the records.
  const sales = store.getAll("sales");
  const revenue = sum(sales, (s) => s.totalKobo);
  const cost = sum(sales, (s) => sum(s.lines, (l) => l.quantity * l.unitCostKobo));
  const expenses = sum(store.getAll("expenses"), (e) => e.amountKobo);
  const writeOffs = sum(store.getAll("stockMovements"), (m) => {
    const c = m.unitCostKobo ?? 0;
    if (m.type === "damage" || m.type === "adjustment_out") return -m.quantityChange * c;
    if (m.type === "adjustment_in") return -m.quantityChange * c;
    return 0;
  });
  const pnl = finance.getProfitAndLoss(startDate, today);
  assert.equal(pnl.revenueKobo, revenue);
  assert.equal(pnl.costOfGoodsKobo, cost);
  assert.equal(pnl.expensesKobo, expenses);
  assert.equal(pnl.stockAdjustmentsKobo, writeOffs);
  assert.equal(pnl.netProfitKobo, revenue - cost - expenses - writeOffs);

  // Debts: unpaid part of credit sales minus debt payments.
  const unpaid = sum(sales, (s) => s.totalKobo - s.amountPaidKobo);
  const paidOff = sum(store.getAll("payments"), (p) => p.amountKobo);
  assert.equal(finance.getOutstandingDebts(today).totalKobo, unpaid - paidOff);
  assert.ok(unpaid - paidOff > 0, "the demo should leave some customers owing money");
});

test("stock balances for every product and no product is negative", () => {
  demo.loadDemoData();
  const purchased = new Map();
  for (const p of store.getAll("purchases")) for (const l of p.lines) purchased.set(l.productId, (purchased.get(l.productId) ?? 0) + l.quantity);
  const sold = new Map();
  for (const s of store.getAll("sales")) for (const l of s.lines) sold.set(l.productId, (sold.get(l.productId) ?? 0) + l.quantity);
  const adjusted = new Map();
  for (const m of store.getAll("stockMovements")) if (m.type === "damage" || m.type.startsWith("adjustment")) adjusted.set(m.productId, (adjusted.get(m.productId) ?? 0) + m.quantityChange);

  const rows = inventory.getInventoryRows(startDate, today);
  assert.equal(rows.length, 10);
  for (const row of rows) {
    const expected = (purchased.get(row.id) ?? 0) - (sold.get(row.id) ?? 0) + (adjusted.get(row.id) ?? 0);
    assert.equal(row.closing, expected, row.name);
    assert.ok(row.closing >= 0, row.name);
  }
  const statuses = new Set(rows.map((r) => r.status));
  console.log("  stock statuses present:", [...statuses].join(", "));
});

test("account balances equal an independent calculation and never go negative", () => {
  demo.loadDemoData();
  const entries = store.getAll("accountEntries");
  const openings = sum(entries.filter((e) => e.kind === "opening"), (e) => e.amountKobo);
  const deposits = sum(entries.filter((e) => e.kind === "deposit"), (e) => e.amountKobo);
  const sales = store.getAll("sales");
  const moneyFromSales = sum(sales, (s) => (s.paymentMethod === "credit" ? s.amountPaidKobo : s.totalKobo));
  const moneyFromDebts = sum(store.getAll("payments"), (p) => p.amountKobo);
  const moneyOut = sum(store.getAll("purchases"), (p) => p.totalKobo) + sum(store.getAll("expenses"), (e) => e.amountKobo);
  const expectedTotal = openings + deposits + moneyFromSales + moneyFromDebts - moneyOut; // transfers move money, they don't change the total

  const { lines, balances } = accounts.getLedger();
  assert.equal(balances.cash + balances.bank, expectedTotal);
  assert.ok(lines.every((l) => l.balanceKobo >= 0), "no account is ever overdrawn");
  assert.equal(entries.filter((e) => e.kind === "transfer").length, 1);
  console.log("  final balances (₦):", balances.cash / 100, balances.bank / 100);
});

test("loading twice does not create duplicates, and changes nothing", () => {
  demo.loadDemoData();
  const before = memory.snapshot();
  assert.throws(() => demo.loadDemoData(), /empty system/);
  assert.equal(memory.snapshot(), before, "storage must be byte-for-byte unchanged");
});

test("remove then load again gives the same counts (no leftovers, no doubling)", () => {
  demo.loadDemoData();
  demo.removeDemoData();
  assert.equal(memory.length, 0);
  const second = demo.loadDemoData();
  assert.deepEqual(second, firstRun);
  demo.removeDemoData();
  assert.deepEqual(demo.loadDemoData(), firstRun);
});

test("it refuses to load on top of existing real records", () => {
  store.add("customers", { name: "A real customer" });
  const before = memory.snapshot();
  assert.throws(() => demo.loadDemoData(), /found existing customers/);
  assert.equal(memory.snapshot(), before);
});

test("settings survive 'remove demo data'", () => {
  storage.saveJSON("settings", { businessName: "Adebayo Ltd" });
  demo.loadDemoData();
  demo.removeDemoData();
  assert.deepEqual(storage.loadJSON("settings", null), { businessName: "Adebayo Ltd" });
});

test("a failure in the MIDDLE of generation saves nothing", () => {
  // The customer payments list is first read on day 23 of generation (when the
  // cash-transfer balance check runs), by which time products, customers, a
  // supplier, ~20 days of purchases/sales/expenses are already staged.
  memory.throwOnReadKey = "depotpro:payments";
  try {
    assert.throws(() => demo.loadDemoData(), /Browser storage is blocked or unavailable/);
  } finally {
    memory.throwOnReadKey = null;
  }
  assert.equal(memory.length, 0, "no partial records may remain");
  assert.equal(memory.writes, 0, "not a single write reached storage");
});

test("a failure while SAVING (storage full) rolls everything back", () => {
  memory.setItem("depotpro:settings", JSON.stringify({ businessName: "Keep me" }));
  const before = memory.snapshot();
  memory.writes = 0;
  memory.failWritesAfter = 4; // the 5th write fails, part-way through the commit
  try {
    assert.throws(() => demo.loadDemoData(), /Nothing was saved/);
  } finally {
    memory.failWritesAfter = Infinity;
  }
  assert.equal(memory.snapshot(), before, "storage is exactly as it was");
});

test("runAtomically discards staged writes when the work throws, and keeps them when it succeeds", () => {
  assert.throws(() => storage.runAtomically(() => { storage.saveJSON("a", [1]); storage.saveJSON("b", [2]); throw new Error("boom"); }), /boom/);
  assert.equal(memory.length, 0);
  storage.runAtomically(() => { storage.saveJSON("a", [1]); assert.deepEqual(storage.loadJSON("a", null), [1]); });
  assert.deepEqual(storage.loadJSON("a", null), [1]);
  assert.throws(() => storage.runAtomically(() => storage.runAtomically(() => {})), /already running/);
});

test("validation is still enforced (the services reject bad input)", () => {
  assert.throws(() => stock.recordPurchase({ date: today, supplierId: "x", lines: [] }), /Payment method must be one of: cash, card, transfer/);
  assert.throws(() => finance.recordCustomerPayment({ date: today, customerId: "x", amountKobo: 100 }), /Payment method must be one of: cash, card, transfer/);
});
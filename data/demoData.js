import { getAll } from "./store.js";
import { saveJSON, runAtomically, clearBusinessData } from "./storage.js";
import {
  UNITS,
  PAYMENT_METHODS,
  PURCHASE_PAYMENT_METHODS,
  CUSTOMER_PAYMENT_METHODS,
  EXPENSE_PAYMENT_METHODS,
  CUSTOMER_TYPES,
  DEFAULT_EXPENSE_CATEGORIES,
  MONEY_IN_PURPOSES,
  ACCOUNT_LABELS,
} from "../config.js";
import { addProduct } from "../services/productService.js";
import { addCustomer } from "../services/customerService.js";
import { addSupplier } from "../services/supplierService.js";
import { recordPurchase, recordSale, recordStockAdjustment, getAvailableQuantity } from "../services/stockService.js";
import { recordExpense, recordCustomerPayment, getCustomerBalance } from "../services/financeService.js";
import { recordOpeningBalance, recordMoneyIn, recordTransfer, getAvailableBalance, getLedger } from "../services/accountService.js";
import { getInventoryRows } from "../services/inventoryService.js";
import { getDashboardData } from "../services/dashboardService.js";
import { addDays, toISODate } from "../utils.js";

// Every list of records DepotPro stores. Loading demo data requires ALL of them
// to be empty, so it can never mix with (or duplicate) real records.
const COLLECTIONS = [
  "products", "customers", "suppliers", "sales", "purchases",
  "expenses", "payments", "stockMovements", "accountEntries",
];

// ==========================================================
// THE DEMO PLAN: every value the generator uses, in ONE place.
// All amounts are in KOBO (480000 kobo = ₦4,800). All names are invented.
// Payment methods here must be values the app's rules accept: that is
// checked by checkDemoPlan() BEFORE anything is created.
// ==========================================================
const DEMO_PRODUCTS = [
  { name: "Pepsi 50cl", category: "Drinks", brand: "Pepsi", unit: "crate", costKobo: 480000, priceKobo: 550000, reorderLevel: 20, openingQty: 60, restock: true },
  { name: "7UP 50cl", category: "Drinks", brand: "7UP", unit: "crate", costKobo: 480000, priceKobo: 550000, reorderLevel: 20, openingQty: 60, restock: true },
  { name: "Mirinda 50cl", category: "Drinks", brand: "Mirinda", unit: "crate", costKobo: 480000, priceKobo: 550000, reorderLevel: 15, openingQty: 60, restock: true },
  { name: "Coca-Cola 50cl", category: "Drinks", brand: "Coca-Cola", unit: "crate", costKobo: 500000, priceKobo: 580000, reorderLevel: 20, openingQty: 60, restock: true },
  { name: "Teem 50cl", category: "Drinks", brand: "Teem", unit: "crate", costKobo: 480000, priceKobo: 550000, reorderLevel: 15, openingQty: 25, restock: false }, // never re-ordered: runs out
  { name: "Malta Guinness", category: "Drinks", brand: "Guinness", unit: "carton", costKobo: 840000, priceKobo: 950000, reorderLevel: 10, openingQty: 40, restock: true },
  { name: "Lipton Ice Tea", category: "Drinks", brand: "Lipton", unit: "carton", costKobo: 630000, priceKobo: 720000, reorderLevel: 10, openingQty: 40, restock: true, restockQty: 12 }, // small re-orders: ends LOW
  { name: "Supa Komando", category: "Drinks", brand: "Supa Komando", unit: "carton", costKobo: 520000, priceKobo: 600000, reorderLevel: 8, openingQty: 20, restock: false }, // never re-ordered: runs out
  { name: "Indomie", category: "Food", brand: "Indomie", unit: "carton", costKobo: 740000, priceKobo: 820000, reorderLevel: 10, openingQty: 40, restock: true },
  { name: "Fanta 50cl", category: "Drinks", brand: "Fanta", unit: "crate", costKobo: 480000, priceKobo: 550000, reorderLevel: 15, openingQty: 60, restock: true },
];

const DEMO_CUSTOMERS = [
  { name: "Demo Customer A (Mama Stores)", phone: "0803 000 0001", type: "vip", notes: "Pays within the week." },
  { name: "Demo Customer B (Bello Ventures)", phone: "0806 000 0002", type: "regular", notes: "" },
  { name: "Demo Customer C (Grace Supermarket)", phone: "0812 000 0003", type: "vip", notes: "Orders every Monday." },
  { name: "Demo Customer D (Tunde Provisions)", phone: "0907 000 0004", type: "regular", notes: "" },
  { name: "Demo Customer E (Ngozi Retail)", phone: "0705 000 0005", type: "regular", notes: "" },
];

export const DEMO_PLAN = {
  days: 45, // history length, ending today (day 0 is the oldest)
  restockDays: [14, 28, 40], // days with a re-order of the restocked products
  restockQuantity: 40,
  salePaymentPattern: ["cash", "transfer", "cash", "card", "credit"], // sales rotate through these
  purchasePayment: "transfer", // how every demo purchase is paid
  customerPayment: "cash", // how customers pay off debts
  customerPaymentDays: [25, 38],
  expenses: [
    // "every" = recorded on every Nth day. paymentMethod "" means "not recorded".
    { every: 7, category: "Transport", description: "Demo: delivery fuel", amountKobo: 1_200_000, paymentMethod: "cash" },
    { every: 7, category: "Salaries", description: "Demo: staff wages", amountKobo: 3_000_000, paymentMethod: "transfer" },
    { every: 15, category: "Utilities", description: "Demo: electricity", amountKobo: 2_000_000, paymentMethod: "card" },
  ],
  openingBalances: { cash: 30_000_000, bank: 1_200_000_000 },
  cashBanked: { day: 22, from: "cash", to: "bank", amountKobo: 20_000_000 },
  ownerDeposit: { day: 32, account: "bank", purpose: "Owner's deposit", amountKobo: 50_000_000 },
};

// ==========================================================
// PREFLIGHT: checks every value above against the app's own rules and names
// the exact mismatch, BEFORE anything is created. This does not replace the
// services' validation (they still check everything); it makes a mismatch
// obvious instead of surfacing as a bare "Payment method must be one of...".
// ==========================================================
export function checkDemoPlan() {
  const problems = [];
  const mustBeIn = (value, allowed, what) => {
    if (!allowed.includes(value)) problems.push(`${what} is "${value}" but the app only accepts: ${allowed.join(", ")}`);
  };
  const isPositiveInt = (n) => Number.isInteger(n) && n > 0;
  const accountKeys = Object.keys(ACCOUNT_LABELS);

  for (const p of DEMO_PRODUCTS) {
    mustBeIn(p.unit, UNITS, `Product "${p.name}" unit`);
    if (!isPositiveInt(p.costKobo) || !isPositiveInt(p.priceKobo) || !isPositiveInt(p.openingQty)) problems.push(`Product "${p.name}" needs a whole-number cost, price and opening quantity above 0`);
    if (!Number.isInteger(p.reorderLevel) || p.reorderLevel < 0) problems.push(`Product "${p.name}" needs a whole-number reorder level`);
  }
  for (const c of DEMO_CUSTOMERS) mustBeIn(c.type, CUSTOMER_TYPES, `Customer "${c.name}" type`);

  if (DEMO_PLAN.salePaymentPattern.length === 0) problems.push("The sale payment pattern is empty");
  DEMO_PLAN.salePaymentPattern.forEach((m) => mustBeIn(m, PAYMENT_METHODS, "A sale payment method"));
  mustBeIn(DEMO_PLAN.purchasePayment, PURCHASE_PAYMENT_METHODS, "The purchase payment method");
  mustBeIn(DEMO_PLAN.customerPayment, CUSTOMER_PAYMENT_METHODS, "The customer debt-payment method");

  for (const e of DEMO_PLAN.expenses) {
    if (e.paymentMethod !== "") mustBeIn(e.paymentMethod, EXPENSE_PAYMENT_METHODS, `Expense "${e.description}" payment method`);
    mustBeIn(e.category, DEFAULT_EXPENSE_CATEGORIES, `Expense "${e.description}" category`);
    if (!isPositiveInt(e.amountKobo) || !isPositiveInt(e.every)) problems.push(`Expense "${e.description}" needs a whole-number amount and interval above 0`);
  }

  for (const [account, amount] of Object.entries(DEMO_PLAN.openingBalances)) {
    mustBeIn(account, accountKeys, "An opening-balance account");
    if (!isPositiveInt(amount)) problems.push(`The ${account} opening balance must be a whole number above 0`);
  }
  mustBeIn(DEMO_PLAN.cashBanked.from, accountKeys, "The transfer 'from' account");
  mustBeIn(DEMO_PLAN.cashBanked.to, accountKeys, "The transfer 'to' account");
  mustBeIn(DEMO_PLAN.ownerDeposit.account, accountKeys, "The owner deposit account");
  mustBeIn(DEMO_PLAN.ownerDeposit.purpose, MONEY_IN_PURPOSES, "The owner deposit purpose");

  const days = DEMO_PLAN.days;
  const inRange = (d) => Number.isInteger(d) && d >= 0 && d < days;
  if (!DEMO_PLAN.restockDays.every(inRange)) problems.push("A re-order day is outside the history length");
  if (!DEMO_PLAN.customerPaymentDays.every(inRange)) problems.push("A customer-payment day is outside the history length");
  if (!inRange(DEMO_PLAN.cashBanked.day) || !inRange(DEMO_PLAN.ownerDeposit.day)) problems.push("A transfer or deposit day is outside the history length");

  if (problems.length > 0) {
    throw new Error("Demo data can't be loaded because its built-in values don't match the app's rules: " + problems.join("; ") + ".");
  }
}

// Runs one generation step. If the app's own validation rejects it, the error
// says WHICH record was being created, not just "Payment method must be...".
function step(label, action) {
  try {
    return action();
  } catch (error) {
    throw new Error(`Demo data failed while recording ${label}: ${error.message}`);
  }
}

function assertSystemIsEmpty() {
  const used = COLLECTIONS.filter((name) => getAll(name).length > 0);
  if (used.length > 0) {
    throw new Error(
      `Demo data can only be loaded into an empty system (found existing ${used.join(", ")}). ` +
        'Use "Remove demo data" on the Dashboard, or Erase All Data in Settings, first.'
    );
  }
}

// ==========================================================
// GENERATION. Uses the REAL recording functions, in date order (average cost
// depends on the order of purchases). No random numbers: the same data every
// time. Runs inside runAtomically(), so nothing is saved unless ALL of it works.
// ==========================================================
function generate() {
  const today = toISODate();
  const startDate = addDays(today, -(DEMO_PLAN.days - 1));

  const supplier = step("the demo supplier", () => addSupplier({ name: "Demo Distributor Ltd" }));
  const customers = DEMO_CUSTOMERS.map((c) => step(`customer "${c.name}"`, () => addCustomer(c)));
  const items = DEMO_PRODUCTS.map((def) => ({
    def,
    product: step(`product "${def.name}"`, () =>
      addProduct({
        name: def.name, category: def.category, brand: def.brand, unit: def.unit,
        sellingPriceKobo: def.priceKobo, reorderLevel: def.reorderLevel,
      })
    ),
  }));

  // Money you "already had" when you started.
  for (const [account, amountKobo] of Object.entries(DEMO_PLAN.openingBalances)) {
    step(`the ${account} opening balance`, () => recordOpeningBalance({ date: startDate, account, amountKobo }));
  }

  // Day 0: the first stock purchase.
  step(`the first stock purchase (${startDate})`, () =>
    recordPurchase({
      date: startDate,
      supplierId: supplier.id,
      paymentMethod: DEMO_PLAN.purchasePayment,
      lines: items.map(({ def, product }) => ({ productId: product.id, quantity: def.openingQty, unitCostKobo: def.costKobo })),
    })
  );

  for (let day = 0; day < DEMO_PLAN.days; day++) {
    const date = addDays(startDate, day);
    const at = `day ${day + 1} (${date})`;

    // Re-orders: the cost rises a little each time, which exercises the average-cost rule.
    const restockNumber = DEMO_PLAN.restockDays.indexOf(day);
    if (restockNumber !== -1) {
      step(`a re-order on ${at}`, () =>
        recordPurchase({
          date,
          supplierId: supplier.id,
          paymentMethod: DEMO_PLAN.purchasePayment,
          lines: items
            .filter(({ def }) => def.restock)
            .map(({ def, product }) => ({
              productId: product.id,
              quantity: def.restockQty ?? DEMO_PLAN.restockQuantity,
              unitCostKobo: def.costKobo + 5000 * (restockNumber + 1),
            })),
        })
      );
    }

    // 2 to 4 sales a day.
    const salesToday = 2 + (day % 3);
    for (let k = 0; k < salesToday; k++) {
      const index = (day * 3 + k * 4) % items.length;
      const item = items[index];
      const wanted = 2 + (((day + k) * 3) % 9);
      // Never ask for more than exists: demo data must obey the stock rule.
      const quantity = Math.min(wanted, getAvailableQuantity(item.product.id, date));
      if (quantity <= 0) continue;

      const lines = [{ productId: item.product.id, quantity, unitPriceKobo: item.def.priceKobo }];

      // Every 4th day the first sale has a second product line.
      if (k === 0 && day % 4 === 0) {
        const other = items[(index + 1) % items.length];
        if (getAvailableQuantity(other.product.id, date) >= 1) {
          lines.push({ productId: other.product.id, quantity: 1, unitPriceKobo: other.def.priceKobo });
        }
      }

      const method = DEMO_PLAN.salePaymentPattern[(day + k) % DEMO_PLAN.salePaymentPattern.length];
      const sale = { date, paymentMethod: method, lines };
      if (method === "credit") {
        // A different customer each time credit comes round, so every customer
        // ends up owing something (and debt payments have something to pay off).
        sale.customerId = customers[Math.floor((day + k) / DEMO_PLAN.salePaymentPattern.length) % customers.length].id;
        const total = lines.reduce((sum, l) => sum + l.quantity * l.unitPriceKobo, 0);
        sale.amountPaidKobo = day % 2 === 0 ? Math.floor(total / 3) : 0; // some part-paid
      }
      step(`sale ${k + 1} on ${at}`, () => recordSale(sale));
    }

    // Running costs.
    for (const expense of DEMO_PLAN.expenses) {
      if (day % expense.every !== 0) continue;
      step(`expense "${expense.description}" on ${at}`, () =>
        recordExpense({
          date,
          category: expense.category,
          description: expense.description,
          amountKobo: expense.amountKobo,
          paymentMethod: expense.paymentMethod,
        })
      );
    }

    // A damaged-stock record and a stock-count correction.
    if (day === 20 && getAvailableQuantity(items[0].product.id, date) >= 2) {
      step(`a damaged-stock record on ${at}`, () =>
        recordStockAdjustment({ date, productId: items[0].product.id, quantityChange: -2, kind: "damage", reason: "Demo: crates broken while offloading" })
      );
    }
    if (day === 30) {
      step(`a stock-count correction on ${at}`, () =>
        recordStockAdjustment({ date, productId: items[1].product.id, quantityChange: 1, kind: "adjustment", reason: "Demo: stock count found 1 extra crate" })
      );
    }

    // Cash banked, and an owner's deposit.
    const banked = DEMO_PLAN.cashBanked;
    if (day === banked.day && getAvailableBalance(banked.from, date) >= banked.amountKobo) {
      step(`the cash transfer on ${at}`, () =>
        recordTransfer({ date, fromAccount: banked.from, toAccount: banked.to, amountKobo: banked.amountKobo, note: "Demo: cash banked" })
      );
    }
    const deposit = DEMO_PLAN.ownerDeposit;
    if (day === deposit.day) {
      step(`the owner's deposit on ${at}`, () =>
        recordMoneyIn({ date, account: deposit.account, purpose: deposit.purpose, description: "Demo: owner top-up", amountKobo: deposit.amountKobo })
      );
    }

    // Two customers pay off half of what they owe.
    if (DEMO_PLAN.customerPaymentDays.includes(day)) {
      for (const customer of customers.slice(0, 2)) {
        const balance = getCustomerBalance(customer.id, date);
        if (balance < 2) continue;
        step(`a debt payment from ${customer.name} on ${at}`, () =>
          recordCustomerPayment({
            date,
            customerId: customer.id,
            amountKobo: Math.floor(balance / 2),
            method: DEMO_PLAN.customerPayment,
            note: "Demo: part payment",
          })
        );
      }
    }
  }

  saveJSON("demoLoaded", true); // lets the dashboard show the "demo" banner
  return audit(startDate, today);
}

// Checks the finished data with the SAME code the dashboard uses, before it is
// committed. If any figure wouldn't balance, nothing is saved.
function audit(startDate, today) {
  const counts = Object.fromEntries(COLLECTIONS.map((name) => [name, getAll(name).length]));
  for (const name of ["products", "purchases", "sales", "expenses"]) {
    if (counts[name] === 0) throw new Error(`Demo data was generated but contains no ${name}.`);
  }
  const rows = getInventoryRows(startDate, today); // throws if any product's stock doesn't balance
  const negative = rows.find((row) => row.closing < 0);
  if (negative) throw new Error(`Demo data left ${negative.name} with negative stock.`);

  const overdrawn = getLedger().lines.find((line) => line.balanceKobo < 0);
  if (overdrawn) throw new Error(`Demo data overdrew the ${overdrawn.account} account on ${overdrawn.date}.`);

  if (!getDashboardData(today).hasData) throw new Error("The dashboard can't see the demo data.");
  return counts;
}

// Loads the demo data. ALL OR NOTHING: if anything fails, nothing is saved.
// Returns how many records of each kind were created.
export function loadDemoData() {
  checkDemoPlan(); // 1. the built-in values match the app's rules
  assertSystemIsEmpty(); // 2. never mixes with, or duplicates, existing records
  return runAtomically(generate); // 3. everything is saved together, or not at all
}

// Removes ALL business data (your Settings are kept).
export function removeDemoData() {
  clearBusinessData();
}
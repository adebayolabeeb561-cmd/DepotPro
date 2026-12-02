import {
  END_OF_TIME,
  CUSTOMER_PAYMENT_METHODS,
  EXPENSE_PAYMENT_METHODS,
  DEFAULT_EXPENSE_CATEGORIES,
} from "../config.js";
import { getAll, add, update } from "../data/store.js";
import { toISODate, formatNaira } from "../utils.js";
import {
  assertDate,
  assertPositiveInteger,
  assertNonEmptyText,
  assertOneOf,
} from "./validation.js";
// All money here is in KOBO (whole numbers).
// Dates are inclusive: from "2026-11-01" to "2026-11-19" includes both days.

// ----------------------------------------------------------
// SALES, COST OF GOODS AND GROSS PROFIT for a date range.
//   Revenue        = sum of sale totals (credit sales count when SOLD)
//   Cost of goods  = sum of (quantity x frozen average cost) on every line
//   Gross profit   = Revenue - Cost of goods
// "sales" can be passed in so loops don't reload the data each time.
// ----------------------------------------------------------
export function getSalesTotals(from, to, sales = getAll("sales")) {
  let revenueKobo = 0;
  let costOfGoodsKobo = 0;
  let count = 0;

  for (const sale of sales) {
    if (sale.status === "voided" || sale.date < from || sale.date > to) continue;   
    count++;
    revenueKobo += sale.totalKobo;
    for (const line of sale.lines) {
      costOfGoodsKobo += line.quantity * line.unitCostKobo;
    }
  }
  return {
    revenueKobo,
    costOfGoodsKobo,
    grossProfitKobo: revenueKobo - costOfGoodsKobo,
    count,
  };
}

export function getExpensesTotal(from, to) {
  return getAll("expenses")
    .filter((expense) => expense.status !== "voided" && expense.date >= from && expense.date <= to)
    .reduce((sum, expense) => sum + expense.amountKobo, 0);
}

// Profit and loss for a period:
//   Net profit = Gross profit - Expenses
// Value of stock written off in a period: damaged, missing and count
// corrections, at the average cost recorded on each movement.
//   stock going OUT (damage, adjustment down) = a loss (adds to the total)
//   stock found (adjustment up)               = a gain (subtracts from the total)
// Entries made before this feature have no cost recorded, so they count as 0.
export function getStockAdjustmentsTotal(from, to) {
  let lossKobo = 0;
  for (const move of getAll("stockMovements")) {
    if (move.voided || move.date < from || move.date > to) continue;
    const cost = move.unitCostKobo ?? 0;
    if (move.type === "damage" || move.type === "adjustment_out") {
      lossKobo += -move.quantityChange * cost;
    } else if (move.type === "adjustment_in") {
      lossKobo -= move.quantityChange * cost;
    }
  }
  return lossKobo;
}

// Profit and loss for a period:
//   Net profit = Gross profit - Expenses - Stock write-offs
export function getProfitAndLoss(from, to) {
  const sales = getSalesTotals(from, to);
  const expensesKobo = getExpensesTotal(from, to);
  const stockAdjustmentsKobo = getStockAdjustmentsTotal(from, to);
  return {
    revenueKobo: sales.revenueKobo,
    costOfGoodsKobo: sales.costOfGoodsKobo,
    grossProfitKobo: sales.grossProfitKobo,
    expensesKobo,
    stockAdjustmentsKobo,
    netProfitKobo: sales.grossProfitKobo - expensesKobo - stockAdjustmentsKobo,
  };
}

// ----------------------------------------------------------
// CUSTOMER DEBTS
// What a customer owes = (sale totals - amounts paid at the time of sale)
//                        - later payments they made.
// ----------------------------------------------------------
export function getCustomerBalances(asOfDate) {
  const balances = new Map(); // customerId -> kobo owed

  for (const sale of getAll("sales")) {
   if (sale.status === "voided" || sale.date > asOfDate || !sale.customerId) continue;   
    const owed = sale.totalKobo - sale.amountPaidKobo;
    balances.set(sale.customerId, (balances.get(sale.customerId) || 0) + owed);
  }
  for (const payment of getAll("payments")) {
  if (payment.status === "voided" || payment.date > asOfDate) continue; 
    balances.set(
      payment.customerId,
      (balances.get(payment.customerId) || 0) - payment.amountKobo
    );
  }
  return balances;
}

export function getCustomerBalance(customerId, asOfDate) {
  return getCustomerBalances(asOfDate).get(customerId) || 0;
}

export function getOutstandingDebts(asOfDate) {
  let totalKobo = 0;
  let customersOwing = 0;
  for (const balance of getCustomerBalances(asOfDate).values()) {
    if (balance > 0) {
      totalKobo += balance;
      customersOwing++;
    }
  }
  return { totalKobo, customersOwing };
}

// ==========================================================
// RECORDING FUNCTIONS
// ==========================================================
// Trims and collapses repeated spaces: "  Fuel   for generator " -> "Fuel for generator".
const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

// Next expense number for the year: EXP-2026-00001, 00002...
// Voided expenses keep their numbers, so a number is never reused.
function nextExpenseNumber(date) {
  const prefix = `EXP-${date.slice(0, 4)}-`;
  let highest = 0;
  for (const expense of getAll("expenses")) {
    if (expense.expenseNo && expense.expenseNo.startsWith(prefix)) {
      highest = Math.max(highest, Number(expense.expenseNo.slice(prefix.length)));
    }
  }
  return prefix + String(highest + 1).padStart(5, "0");
}

// A running cost of the business (rent, fuel, wages, electricity...).
// NOT for buying stock: stock becomes a cost only when it is sold.
// paymentMethod is optional ("" = not recorded).
export function recordExpense({ date, category, description, amountKobo, paymentMethod = "" }) {
  assertDate(date);
  if (date > toISODate()) throw new Error("Expense date cannot be in the future.");

  let cleanCategory = clean(category);
  assertNonEmptyText(cleanCategory, "Category");
  if (cleanCategory.length > 40) throw new Error("Category must be 40 characters or fewer.");
  // Reuse the spelling of an existing category ("transport" becomes "Transport").
  const known = [...DEFAULT_EXPENSE_CATEGORIES, ...getAll("expenses").map((e) => e.category)];
  cleanCategory = known.find((k) => k.toLowerCase() === cleanCategory.toLowerCase()) ?? cleanCategory;

  const cleanDescription = clean(description);
  assertNonEmptyText(cleanDescription, "Description");
  if (cleanDescription.length > 100) throw new Error("Description must be 100 characters or fewer.");

  assertPositiveInteger(amountKobo, "Amount");
  if (!Number.isSafeInteger(amountKobo)) throw new Error("This amount is too large.");

  if (paymentMethod !== "") assertOneOf(paymentMethod, EXPENSE_PAYMENT_METHODS, "Payment method");

  return add("expenses", {
    expenseNo: nextExpenseNumber(date),
    status: "active",
    date,
    category: cleanCategory,
    description: cleanDescription,
    amountKobo,
    paymentMethod,
  });
}

// Cancels a wrong expense: it is flagged (not deleted), so the history stays,
// but it no longer counts anywhere. Any expense can be voided because
// nothing else is calculated from it.
export function voidExpense(expenseId, reason) {
  assertNonEmptyText(reason, "Reason");
  if (reason.trim().length > 120) throw new Error("Reason must be 120 characters or fewer.");

  const expense = getAll("expenses").find((e) => e.id === expenseId);
  if (!expense) throw new Error("Expense not found.");
  if (expense.status === "voided") throw new Error("This expense is already voided.");

  return update("expenses", expenseId, {
    status: "voided",
    voidReason: reason.trim(),
    voidedAt: new Date().toISOString(),
  });
}

// A customer paying off (part of) a debt. Can't pay more than they owe.
// A customer paying off (part of) what they owe. The payment reduces their
// TOTAL balance (it isn't tied to one invoice).
export function recordCustomerPayment({ date, customerId, amountKobo, method, note = "" }) {
  assertDate(date);
  if (date > toISODate()) throw new Error("Payment date cannot be in the future.");
  assertOneOf(method, CUSTOMER_PAYMENT_METHODS, "Payment method");
  assertPositiveInteger(amountKobo, "Payment amount");

  if (!getAll("customers").some((c) => c.id === customerId)) {
    throw new Error("Customer not found.");
  }
  const cleanNote = String(note ?? "").trim().replace(/\s+/g, " ");
  if (cleanNote.length > 120) throw new Error("Note must be 120 characters or fewer.");

  // A customer can't pay more than they owe.
  const owed = getCustomerBalance(customerId, END_OF_TIME);
  if (amountKobo > owed) {
    throw new Error(`This payment is larger than the ${formatNaira(owed)} the customer owes.`);
  }
  return add("payments", { date, customerId, amountKobo, method, note: cleanNote, status: "active" });
}

// Cancels a wrong payment: it is flagged (not deleted), so the history stays,
// but it no longer counts and the customer's debt comes back.
export function voidCustomerPayment(paymentId, reason) {
  assertNonEmptyText(reason, "Reason");
  const payment = getAll("payments").find((p) => p.id === paymentId);
  if (!payment) throw new Error("Payment not found.");
  if (payment.status === "voided") throw new Error("This payment is already voided.");
  return update("payments", paymentId, {
    status: "voided",
    voidReason: reason.trim(),
    voidedAt: new Date().toISOString(),
  });
}
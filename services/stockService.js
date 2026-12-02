import { UNITS, PAYMENT_METHODS, PURCHASE_PAYMENT_METHODS, SETTINGS, END_OF_TIME } from "../config.js";
import { getAll, add } from "../data/store.js";

import { addDays, toISODate } from "../utils.js";
import {
  assertDate,
  assertPositiveInteger,
  assertNonNegativeInteger,
  assertNonEmptyText,
  assertOneOf,
} from "./validation.js";

// ==========================================================
// THE STOCK LEDGER
// Stock is never stored as "Pepsi: 120". Instead, every change is a line in
// the "stockMovements" list:
//     { date, productId, type, quantityChange (+ or -), unitCostKobo? }
// Quantity on hand = the SUM of a product's movements. This is what lets us
// answer "what was the opening stock on 3 November?" and trace every missing
// crate back to the entry that caused it.
//
// Movement types:
//   purchase, adjustment_in, customer_return  -> stock comes IN  (+)
//   sale                                      -> stock goes OUT  (-)
//   damage, adjustment_out                    -> stock goes OUT  (-)
// ==========================================================
export const RECEIVED_TYPES = ["purchase", "opening_stock", "adjustment_in", "customer_return"];
export const OTHER_OUT_TYPES = ["damage", "adjustment_out"];
export function getSortedMovements() {


  return getAll("stockMovements")
    .filter((move) => !move.voided)
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq);
}

// ----------------------------------------------------------
// Replays the ledger up to the END of "asOfDate" and returns a Map:
//     productId -> { quantity, avgCostKobo }
//
// AVERAGE COST rule: each time stock is purchased,
//     new average = (value of stock held + value of new stock) / total units
// Sales and damage reduce quantity but do NOT change the average.
// ----------------------------------------------------------
export function getStockPositions(asOfDate, movements = getSortedMovements()) {
  const positions = new Map();

  for (const move of movements) {
    if (move.date > asOfDate) break; // sorted by date, so we can stop early

    const position = positions.get(move.productId) || { quantity: 0, avgCostKobo: 0 };

        // Opening stock sets the starting average cost, exactly like a purchase.
    if (move.type === "purchase" || move.type === "opening_stock") {
      // If stock was negative, the "held" stock is treated as 0 for costing.
      const held = Math.max(position.quantity, 0);
      const newTotal = held + move.quantityChange; // always > 0 for a purchase
      position.avgCostKobo = Math.round(
        (held * position.avgCostKobo + move.quantityChange * move.unitCostKobo) / newTotal
      );
    }

    position.quantity += move.quantityChange;
    positions.set(move.productId, position);
  }
  return positions;
}

// Total value of the stock on hand (quantity x average cost, in kobo).
// Negative quantities are ignored: you can't own negative stock value.
function stockValueKobo(positions) {
  let total = 0;
  for (const position of positions.values()) {
    if (position.quantity > 0) total += position.quantity * position.avgCostKobo;
  }
  return total;
}

// How many units of a product can safely be sold on a date.
// We take the SMALLER of "stock on that date" and "stock right now", so
// backdating a sale can't create negative stock at any point in history.
export function getAvailableQuantity(productId, date, movements = getSortedMovements()) {
  const onDate = getStockPositions(date, movements).get(productId)?.quantity ?? 0;
  const now = getStockPositions(END_OF_TIME, movements).get(productId)?.quantity ?? 0;
  return Math.min(onDate, now);
}

// How many units of EVERY product can be sold on a date (productId -> quantity).
// Same rule as getAvailableQuantity (the smaller of "on that date" and "now"),
// but worked out for all products in one pass, for the sales screen.
export function getAvailableQuantities(date) {
  const movements = getSortedMovements();
  const onDate = getStockPositions(date, movements);
  const now = getStockPositions(END_OF_TIME, movements);

  const available = new Map();
  for (const [productId, position] of now) {
    available.set(productId, Math.min(onDate.get(productId)?.quantity ?? 0, position.quantity));
  }
  return available; // a product missing from the map has no stock
}

// ----------------------------------------------------------
// STOCK OVERVIEW FOR ONE DAY (the figures from your brief), per unit type:
//   Opening   = stock at the END of the previous day
//   Received  = purchases, customer returns and stock additions that day
//   Available = Opening + Received
//   Sold      = sales that day
//   OtherOut  = damaged, missing or corrected-down stock that day
//   Closing   = stock at the END of that day
// ----------------------------------------------------------
export function getStockSummary(date) {
  const products = getAll("products");
  const movements = getSortedMovements();
  const opening = getStockPositions(addDays(date, -1), movements);
  const closing = getStockPositions(date, movements);

  const newBucket = () => ({ opening: 0, received: 0, available: 0, sold: 0, otherOut: 0, closing: 0 });
  const byUnit = {};
  for (const unit of UNITS) byUnit[unit] = newBucket();

  // Opening and closing quantities, grouped by unit (crates / cartons).
  const unitOf = new Map();
  for (const product of products) {
    unitOf.set(product.id, product.unit);
    const bucket = (byUnit[product.unit] ??= newBucket());
    bucket.opening += opening.get(product.id)?.quantity ?? 0;
    bucket.closing += closing.get(product.id)?.quantity ?? 0;
  }

  // What moved during the selected day.
  for (const move of movements) {
    if (move.date !== date) continue;
    const bucket = byUnit[unitOf.get(move.productId)];
    if (!bucket) continue;
    if (RECEIVED_TYPES.includes(move.type)) bucket.received += move.quantityChange;
    else if (move.type === "sale") bucket.sold += -move.quantityChange;
    else if (OTHER_OUT_TYPES.includes(move.type)) bucket.otherOut += -move.quantityChange;
  }

  // SAFETY CHECK: the figures must balance. If they don't, there is a bug,
  // and showing wrong stock numbers is worse than showing an error.
  for (const [unit, bucket] of Object.entries(byUnit)) {
    bucket.available = bucket.opening + bucket.received;
    if (bucket.available - bucket.sold - bucket.otherOut !== bucket.closing) {
      throw new Error(`Stock figures for ${unit}s do not balance. Please report this.`);
    }
  }

  return {
    date,
    byUnit,
    openingValueKobo: stockValueKobo(opening),
    closingValueKobo: stockValueKobo(closing),
    closingPositions: closing,
  };
}

// Counts PRODUCTS (not units) by health, for the donut chart.
//   out of stock: quantity 0 or less
//   low stock:    quantity at or below the product's reorder level
// ONE place that decides a product's stock status, so the dashboard and the
// products page can never disagree.
//   "out": quantity 0 or less   "low": at or below the reorder level   "in": otherwise
export function getStockStatus(quantity, reorderLevel) {
  if (quantity <= 0) return "out";
  if (quantity <= reorderLevel) return "low";
  return "in";
}

// Counts PRODUCTS (not units) by status, for the donut chart.
export function getStockStatusCounts(products, closingPositions) {
  let inStock = 0;
  let lowStock = 0;
  let outOfStock = 0;
  for (const product of products) {
    const quantity = closingPositions.get(product.id)?.quantity ?? 0;
    const status = getStockStatus(quantity, product.reorderLevel);
    if (status === "out") outOfStock++;
    else if (status === "low") lowStock++;
    else inStock++;
  }
  return { inStock, lowStock, outOfStock };
}

// ==========================================================
// RECORDING FUNCTIONS: the ONLY way stock changes.
// Each one validates first, then saves.
// ==========================================================

// Stock bought from a supplier. Creates one purchase record plus one
// ledger movement per product line.
// Tidies a supplier name and reuses the spelling of an existing supplier
// ("mega foods" becomes "Mega Foods" if that supplier already exists), so one
// supplier never splits into several because of capital letters.


// Stock bought from a supplier. Creates one purchase record plus one
// ledger movement per product line.
// Next purchase number for the year of the purchase date: PUR-2026-00001...
// Voided purchases keep their numbers, so a number is never reused.
function nextPurchaseNumber(date) {
  const prefix = `PUR-${date.slice(0, 4)}-`;
  let highest = 0;
  for (const purchase of getAll("purchases")) {
    if (purchase.purchaseNo && purchase.purchaseNo.startsWith(prefix)) {
      highest = Math.max(highest, Number(purchase.purchaseNo.slice(prefix.length)));
    }
  }
  return prefix + String(highest + 1).padStart(5, "0");
}

// Stock bought from a supplier. Creates one purchase record plus one
// ledger movement per product line. The purchase is treated as PAID IN FULL
// by the chosen method (see PURCHASE_PAYMENT_METHODS in config.js).
export function recordPurchase({ date, supplierId, paymentMethod, reference = "", notes = "", lines }) {
  assertDate(date);
  if (date > toISODate()) throw new Error("Purchase date cannot be in the future.");
  assertOneOf(paymentMethod, PURCHASE_PAYMENT_METHODS, "Payment method");

  const supplier = getAll("suppliers").find((s) => s.id === supplierId);
  if (!supplier) throw new Error("Choose a supplier.");

  const cleanReference = String(reference ?? "").trim().replace(/\s+/g, " ");
  if (cleanReference.length > 40) throw new Error("Supplier invoice no. must be 40 characters or fewer.");
  const cleanNotes = String(notes ?? "").trim().replace(/\s+/g, " ");
  if (cleanNotes.length > 200) throw new Error("Notes must be 200 characters or fewer.");

  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error("A purchase needs at least one product line.");
  }

  const products = getAll("products");
  const seen = new Set();
  let totalKobo = 0;
  lines.forEach((line, index) => {
    const label = `Line ${index + 1}`;
    if (!products.some((p) => p.id === line.productId && p.isActive !== false)) {
      throw new Error(`${label}: product not found.`);
    }
    if (seen.has(line.productId)) {
      throw new Error(`${label}: this product is already on another line. Combine them into one line.`);
    }
    seen.add(line.productId);
    assertPositiveInteger(line.quantity, `${label} quantity`);
    assertPositiveInteger(line.unitCostKobo, `${label} cost per unit`);
    totalKobo += line.quantity * line.unitCostKobo;
  });
  if (!Number.isSafeInteger(totalKobo)) throw new Error("This purchase total is too large.");

  const purchase = add("purchases", {
    purchaseNo: nextPurchaseNumber(date),
    status: "active",
    date,
    supplierId: supplier.id,
    supplierName: supplier.name, // kept on the purchase so the name always displays
    paymentMethod,
    reference: cleanReference,
    notes: cleanNotes,
    lines: lines.map((line) => ({
      productId: line.productId,
      quantity: line.quantity,
      unitCostKobo: line.unitCostKobo,
    })),
    totalKobo,
  });
  for (const line of lines) {
    add("stockMovements", {
      date,
      type: "purchase",
      productId: line.productId,
      quantityChange: line.quantity,
      unitCostKobo: line.unitCostKobo,
      refId: purchase.id, // links the movement back to the purchase
    });
  }
  return purchase;
}
// Next invoice number for the year of the sale date: INV-2026-00001, 00002...
// Voided sales keep their numbers (they stay in the list), so a number is
// never reused and gaps in the sequence can always be explained.
function nextInvoiceNumber(date) {
  const prefix = `INV-${date.slice(0, 4)}-`;
  let highest = 0;
  for (const sale of getAll("sales")) {
    if (sale.invoiceNo && sale.invoiceNo.startsWith(prefix)) {
      highest = Math.max(highest, Number(sale.invoiceNo.slice(prefix.length)));
    }
  }
  return prefix + String(highest + 1).padStart(5, "0");
}

// A sale. Checks stock, FREEZES the average cost on each line (so profit for
// this sale never changes later), then saves the sale and its movements.
export function recordSale({ date, customerId = null, paymentMethod, amountPaidKobo, lines }) {
  assertDate(date);
  if (date > toISODate()) throw new Error("Sale date cannot be in the future.");
  assertOneOf(paymentMethod, PAYMENT_METHODS, "Payment method");
  if (!Array.isArray(lines) || lines.length === 0) {
    throw new Error("A sale needs at least one product line.");
  }

  const products = getAll("products");
  const customers = getAll("customers");
  if (paymentMethod === "credit" && !customerId) {
    throw new Error("A credit sale needs a customer.");
  }
    if (customerId) {
    const customer = customers.find((c) => c.id === customerId);
    if (!customer) throw new Error("Customer not found.");
    if (customer.isActive === false) {
      throw new Error(`${customer.name} is inactive. Reactivate the customer before selling to them.`);
    }
  }

  const movements = getSortedMovements();
  const positionsOnDate = getStockPositions(date, movements);
  const positionsNow = getStockPositions(END_OF_TIME, movements);

  const requested = new Map(); // total quantity wanted per product
  let totalKobo = 0;

  const saleLines = lines.map((line, index) => {
    const label = `Line ${index + 1}`;
    const product = products.find((p) => p.id === line.productId);
     if (!product || product.isActive === false) throw new Error(`${label}: product not found.`);
    assertPositiveInteger(line.quantity, `${label} quantity`);
    assertPositiveInteger(line.unitPriceKobo, `${label} price`);

    const avgCostKobo = positionsOnDate.get(product.id)?.avgCostKobo ?? 0;
    if (avgCostKobo === 0) {
      throw new Error(`No purchase cost is recorded for ${product.name} yet, so profit can't be calculated.`);
    }

    requested.set(product.id, (requested.get(product.id) || 0) + line.quantity);
    totalKobo += line.quantity * line.unitPriceKobo;
    return {
      productId: product.id,
      quantity: line.quantity,
      unitPriceKobo: line.unitPriceKobo,
      unitCostKobo: avgCostKobo, // frozen cost for this sale
    };
  });

  // Stock check (rule set in config.js).
  if (!SETTINGS.allowNegativeStock) {
    for (const [productId, quantity] of requested) {
      const product = products.find((p) => p.id === productId);
      const available = Math.min(
        positionsOnDate.get(productId)?.quantity ?? 0,
        positionsNow.get(productId)?.quantity ?? 0
      );
      if (quantity > available) {
        throw new Error(`Not enough stock for ${product.name}: ${available} available, ${quantity} requested.`);
      }
    }
  }

  // How much was paid now? Credit sales may be partly paid; others are fully paid.
  let paidKobo = totalKobo;
  if (paymentMethod === "credit") {
    paidKobo = amountPaidKobo ?? 0;
    assertNonNegativeInteger(paidKobo, "Amount paid");
    if (paidKobo >= totalKobo) {
      throw new Error("A credit sale must leave something unpaid. Use another payment method for fully paid sales.");
    }
  }

   const sale = add("sales", {
    invoiceNo: nextInvoiceNumber(date),
    status: "active",
    date,
    customerId,
    paymentMethod,
    lines: saleLines,
    totalKobo,
    amountPaidKobo: paidKobo,
  });
  for (const line of saleLines) {
    add("stockMovements", {
      date,
      type: "sale",
      productId: line.productId,
      quantityChange: -line.quantity,
      refId: sale.id,
    });
  }
  return sale;
}

// Damaged or missing stock (kind "damage"), or a stock-count correction
// (kind "adjustment", positive or negative). A REASON is required so every
// change can be explained later.
// Next adjustment number for the year: ADJ-2026-00001, 00002...
function nextAdjustmentNumber(date) {
  const prefix = `ADJ-${date.slice(0, 4)}-`;
  let highest = 0;
  for (const move of getAll("stockMovements")) {
    if (move.reference && move.reference.startsWith(prefix)) {
      highest = Math.max(highest, Number(move.reference.slice(prefix.length)));
    }
  }
  return prefix + String(highest + 1).padStart(5, "0");
}

// Damaged or missing stock (kind "damage"), or a stock-count correction
// (kind "adjustment", positive or negative). A REASON is required so every
// change can be explained later. Adjustments are never edited or deleted:
// a wrong one is corrected by recording the opposite adjustment.
//
// The movement also stores the AVERAGE COST on that day. That is how the
// value of damaged stock reaches the profit and loss report.
export function recordStockAdjustment({ date, productId, quantityChange, kind, reason }) {
  assertDate(date);
  if (date > toISODate()) throw new Error("Adjustment date cannot be in the future.");
  assertOneOf(kind, ["damage", "adjustment"], "Kind");
  assertNonEmptyText(reason, "Reason");
  if (reason.trim().length > 120) throw new Error("Reason must be 120 characters or fewer.");
  if (!Number.isInteger(quantityChange) || quantityChange === 0) {
    throw new Error("Quantity change must be a whole number and not 0.");
  }
  if (kind === "damage" && quantityChange > 0) {
    throw new Error("Damaged or missing stock must be a negative quantity.");
  }

  const product = getAll("products").find((p) => p.id === productId);
  if (!product || product.isActive === false) throw new Error("Product not found.");

  const movements = getSortedMovements();
  if (quantityChange < 0 && !SETTINGS.allowNegativeStock) {
    const available = getAvailableQuantity(productId, date, movements);
    if (-quantityChange > available) {
      throw new Error(`Only ${available} of ${product.name} available to remove.`);
    }
  }

  let type = "damage";
  if (kind === "adjustment") type = quantityChange > 0 ? "adjustment_in" : "adjustment_out";

  const avgCostKobo = getStockPositions(date, movements).get(productId)?.avgCostKobo ?? 0;

  return add("stockMovements", {
    date,
    type,
    productId,
    quantityChange,
    unitCostKobo: avgCostKobo,
    reason: reason.trim(),
    reference: nextAdjustmentNumber(date),
  });
}


// Stock a business ALREADY HAS when it starts using the system.
// It is a ledger entry of its own type (not a fake purchase), so purchase
// reports and supplier balances stay clean. It must come FIRST for a product.
export function recordOpeningStock({ date, productId, quantity, unitCostKobo }) {
  assertDate(date, "Opening stock date");
  assertPositiveInteger(quantity, "Opening stock quantity");
  assertPositiveInteger(unitCostKobo, "Opening stock cost per unit");

  const product = getAll("products").find((p) => p.id === productId);
  if (!product || product.isActive === false) throw new Error("Product not found.");
  if (getAll("stockMovements").some((m) => m.productId === productId)) {
    throw new Error("Opening stock can only be recorded before any other stock movement.");
  }

  return add("stockMovements", {
    date,
    type: "opening_stock",
    productId,
    quantityChange: quantity,
    unitCostKobo,
  });
}
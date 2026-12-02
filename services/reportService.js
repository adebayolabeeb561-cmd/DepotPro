import { getAll } from "../data/store.js";
import {
  addDays,
  addMonths,
  startOfMonth,
  daysBetween,
  percentChange,
  formatShortDate,
  formatDisplayDate,
  parseISODate,
} from "../utils.js";
import { getProfitAndLoss, getCustomerBalances } from "./financeService.js";
import { getInventoryRows } from "./inventoryService.js";

// ==========================================================
// SMALL HELPERS
// Dates are "2026-11-21" text, so plain < and > comparisons work.
// Voided records never count anywhere on this page.
// ==========================================================
const isActive = (record) => record.status !== "voided";
const inRange = (date, from, to) => date >= from && date <= to;

// Adds up one money field over the non-voided records dated between from and to.
function sumActive(records, field, from, to) {
  return records
    .filter((r) => isActive(r) && inRange(r.date, from, to))
    .reduce((total, r) => total + r[field], 0);
}

// Share of a total as a percentage with one decimal (12.5). null if no total.
const shareOf = (part, total) => (total === 0 ? null : Math.round((part / total) * 1000) / 10);

// The Monday of the week a date falls in.
function startOfWeek(iso) {
  const date = parseISODate(iso);
  const sinceMonday = (date.getDay() + 6) % 7; // Monday = 0 ... Sunday = 6
  date.setDate(date.getDate() - sinceMonday);
  return addDays(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`, 0);
}

const monthName = (iso) =>
  parseISODate(iso.slice(0, 7) + "-01").toLocaleDateString("en-GB", { month: "long", year: "numeric" });

// ==========================================================
// THE CHART: sales, purchases and expenses over the SELECTED dates
// Up to 45 days: one point per day. Up to 210 days: one per week.
// Longer: one per month. (Too many points would be unreadable.)
// ==========================================================
export function getRangeBuckets(from, to) {
  const days = daysBetween(from, to) + 1;
  const buckets = [];

  if (days <= 45) {
    for (let day = from; day <= to; day = addDays(day, 1)) {
      buckets.push({ from: day, to: day, label: formatShortDate(day) });
    }
  } else if (days <= 210) {
    for (let start = startOfWeek(from); start <= to; start = addDays(start, 7)) {
      const end = addDays(start, 6);
      const clippedTo = end > to ? to : end; // the last week may be cut short
      buckets.push({ from: start < from ? from : start, to: clippedTo, label: "w/e " + formatShortDate(clippedTo) });
    }
  } else {
    for (let start = startOfMonth(from); start <= to; start = addMonths(start, 1)) {
      const end = addDays(addMonths(start, 1), -1);
      buckets.push({
        from: start < from ? from : start,
        to: end > to ? to : end,
        label: parseISODate(start).toLocaleDateString("en-GB", { month: "short", year: "numeric" }),
      });
    }
  }
  return buckets;
}

export function getPerformanceTrend(from, to) {
  const buckets = getRangeBuckets(from, to);
  const sales = getAll("sales");
  const purchases = getAll("purchases");
  const expenses = getAll("expenses");

  return {
    labels: buckets.map((b) => b.label),
    sales: buckets.map((b) => sumActive(sales, "totalKobo", b.from, b.to)),
    purchases: buckets.map((b) => sumActive(purchases, "totalKobo", b.from, b.to)),
    expenses: buckets.map((b) => sumActive(expenses, "amountKobo", b.from, b.to)),
  };
}

// ==========================================================
// OVERVIEW FIGURES (the four cards)
// Each is compared with the SAME number of days immediately before the range.
// Net profit = gross profit - expenses - stock write-offs (see financeService).
// ==========================================================
export function getOverview(from, to) {
  const length = daysBetween(from, to) + 1;
  const prevFrom = addDays(from, -length);
  const prevTo = addDays(from, -1);

  const pnl = getProfitAndLoss(from, to);
  const prevPnl = getProfitAndLoss(prevFrom, prevTo);
  const purchases = getAll("purchases");
  const purchasesKobo = sumActive(purchases, "totalKobo", from, to);
  const prevPurchasesKobo = sumActive(purchases, "totalKobo", prevFrom, prevTo);

  return {
    length,
    pnl,
    purchasesKobo,
    changes: {
      sales: percentChange(pnl.revenueKobo, prevPnl.revenueKobo),
      purchases: percentChange(purchasesKobo, prevPurchasesKobo),
      expenses: percentChange(pnl.expensesKobo, prevPnl.expensesKobo),
      net: percentChange(pnl.netProfitKobo, prevPnl.netProfitKobo),
    },
  };
}

// Sales value per PRODUCT CATEGORY (for the donut), biggest first.
export function getSalesByCategory(from, to) {
  const categoryOf = new Map(getAll("products").map((p) => [p.id, p.category || "Uncategorised"]));
  const byCategory = new Map();
  let totalKobo = 0;

  for (const sale of getAll("sales")) {
    if (!isActive(sale) || !inRange(sale.date, from, to)) continue;
    for (const line of sale.lines) {
      const name = categoryOf.get(line.productId) ?? "Uncategorised";
      const value = line.quantity * line.unitPriceKobo;
      byCategory.set(name, (byCategory.get(name) ?? 0) + value);
      totalKobo += value;
    }
  }

  const items = [...byCategory.entries()]
    .map(([name, kobo]) => ({ name, totalKobo: kobo, percent: totalKobo === 0 ? 0 : Math.round((kobo / totalKobo) * 100) }))
    .sort((a, b) => b.totalKobo - a.totalKobo || a.name.localeCompare(b.name));
  return { totalKobo, items };
}

// The latest things that happened, newest first. "seq" is one counter shared
// by every kind of record, so sorting by it puts them in true entry order.
export function getRecentActivity(limit = 6) {
  const customerName = new Map(getAll("customers").map((c) => [c.id, c.name]));
  const items = [];

  for (const sale of getAll("sales")) {
    if (isActive(sale)) items.push({ seq: sale.seq, createdAt: sale.createdAt, kind: "sale", title: `Sale ${sale.invoiceNo || ""}`.trim(), amountKobo: sale.totalKobo });
  }
  for (const p of getAll("purchases")) {
    if (isActive(p)) items.push({ seq: p.seq, createdAt: p.createdAt, kind: "purchase", title: `Purchase ${p.purchaseNo || "from " + p.supplierName}`, amountKobo: p.totalKobo });
  }
  for (const e of getAll("expenses")) {
    if (isActive(e)) items.push({ seq: e.seq, createdAt: e.createdAt, kind: "expense", title: `Expense: ${e.description}`, amountKobo: e.amountKobo });
  }
  for (const p of getAll("payments")) {
    if (isActive(p)) items.push({ seq: p.seq, createdAt: p.createdAt, kind: "payment", title: `Payment from ${customerName.get(p.customerId) ?? "a customer"}`, amountKobo: p.amountKobo });
  }
  for (const c of getAll("customers")) {
    items.push({ seq: c.seq, createdAt: c.createdAt, kind: "customer", title: `New customer: ${c.name}`, amountKobo: null });
  }

  return items.sort((a, b) => b.seq - a.seq).slice(0, limit);
}

// ==========================================================
// THE REPORTS. Each returns the same shape, so ONE table component can show,
// export and print any of them:
//   { title, note, groupBy, columns: [{ key, label, type }], rows, totals }
// column types: "text", "int", "qty", "money" (kobo), "percent"
// ==========================================================
export const REPORT_GROUPS = {
  sales: [{ key: "day", label: "Day" }, { key: "week", label: "Week" }, { key: "month", label: "Month" }],
  purchases: [{ key: "supplier", label: "Supplier" }, { key: "product", label: "Product" }],
  expenses: [{ key: "category", label: "Category" }, { key: "month", label: "Month" }],
};

export function getSalesReport(from, to, groupBy = "day") {
  const keyOf = { day: (d) => d, week: (d) => startOfWeek(d), month: (d) => d.slice(0, 7) }[groupBy];
  if (!keyOf) throw new Error(`Unknown grouping: ${groupBy}`);
  const labelOf = {
    day: (k) => formatDisplayDate(k),
    week: (k) => "Week of " + formatDisplayDate(k),
    month: (k) => monthName(k),
  }[groupBy];

  const groups = new Map();
  for (const sale of getAll("sales")) {
    if (!isActive(sale) || !inRange(sale.date, from, to)) continue;
    const key = keyOf(sale.date);
    const group = groups.get(key) ?? { key, count: 0, revenueKobo: 0, costKobo: 0 };
    group.count++;
    group.revenueKobo += sale.totalKobo;
    for (const line of sale.lines) group.costKobo += line.quantity * line.unitCostKobo;
    groups.set(key, group);
  }

  const rows = [...groups.values()]
    .sort((a, b) => a.key.localeCompare(b.key)) // oldest first
    .map((g) => {
      const grossKobo = g.revenueKobo - g.costKobo;
      return { name: labelOf(g.key), count: g.count, revenueKobo: g.revenueKobo, costKobo: g.costKobo, grossKobo, margin: shareOf(grossKobo, g.revenueKobo) };
    });

  const totals = rows.reduce(
    (t, r) => ({ count: t.count + r.count, revenueKobo: t.revenueKobo + r.revenueKobo, costKobo: t.costKobo + r.costKobo, grossKobo: t.grossKobo + r.grossKobo }),
    { count: 0, revenueKobo: 0, costKobo: 0, grossKobo: 0 }
  );
  totals.margin = shareOf(totals.grossKobo, totals.revenueKobo);

  const groupLabel = REPORT_GROUPS.sales.find((g) => g.key === groupBy).label;
  return {
    title: "Sales Report",
    note: "Voided sales are not included. Cost of goods is the average cost frozen on each sale. Only periods with sales are listed" +
      (groupBy === "week" ? ". Weeks run Monday to Sunday, so the first and last week may be partial." : "."),
    groupBy,
    columns: [
      { key: "name", label: groupLabel, type: "text" },
      { key: "count", label: "Sales", type: "int" },
      { key: "revenueKobo", label: "Revenue", type: "money" },
      { key: "costKobo", label: "Cost of goods", type: "money" },
      { key: "grossKobo", label: "Gross profit", type: "money" },
      { key: "margin", label: "Margin", type: "percent" },
    ],
    rows,
    totals: rows.length ? totals : null,
  };
}

export function getPurchaseReport(from, to, groupBy = "supplier") {
  const purchases = getAll("purchases").filter((p) => isActive(p) && inRange(p.date, from, to));
  const grandKobo = purchases.reduce((sum, p) => sum + p.totalKobo, 0);

  if (groupBy === "supplier") {
    const bySupplier = new Map();
    for (const p of purchases) {
      const key = p.supplierName.toLowerCase(); // "Mega Foods" and "mega foods" are one supplier
      const entry = bySupplier.get(key) ?? { name: p.supplierName, count: 0, totalKobo: 0 };
      entry.count++;
      entry.totalKobo += p.totalKobo;
      bySupplier.set(key, entry);
    }
    const rows = [...bySupplier.values()]
      .sort((a, b) => b.totalKobo - a.totalKobo || a.name.localeCompare(b.name))
      .map((e) => ({ ...e, share: shareOf(e.totalKobo, grandKobo) }));
    return {
      title: "Purchase Report",
      note: "Voided purchases are not included. Purchases are stock bought; they become a cost only when the stock is sold.",
      groupBy,
      columns: [
        { key: "name", label: "Supplier", type: "text" },
        { key: "count", label: "Purchases", type: "int" },
        { key: "totalKobo", label: "Total spent", type: "money" },
        { key: "share", label: "Share", type: "percent" },
      ],
      rows,
      totals: rows.length ? { count: purchases.length, totalKobo: grandKobo, share: 100 } : null,
    };
  }

  if (groupBy === "product") {
    const productById = new Map(getAll("products").map((p) => [p.id, p]));
    const byProduct = new Map();
    for (const p of purchases) {
      for (const line of p.lines) {
        const product = productById.get(line.productId);
        const entry = byProduct.get(line.productId) ?? { name: product?.name ?? "Unknown product", unit: product?.unit ?? "unit", quantity: 0, totalKobo: 0 };
        entry.quantity += line.quantity;
        entry.totalKobo += line.quantity * line.unitCostKobo;
        byProduct.set(line.productId, entry);
      }
    }
    const rows = [...byProduct.values()]
      .sort((a, b) => b.totalKobo - a.totalKobo || a.name.localeCompare(b.name))
      .map((e) => ({ ...e, avgCostKobo: Math.round(e.totalKobo / e.quantity), share: shareOf(e.totalKobo, grandKobo) }));
    return {
      title: "Purchase Report",
      note: "Voided purchases are not included. Average cost is what you paid per unit in this period (not your stock's average cost). Quantities aren't totalled because crates and cartons can't be added.",
      groupBy,
      columns: [
        { key: "name", label: "Product", type: "text" },
        { key: "unit", label: "Unit", type: "text" },
        { key: "quantity", label: "Quantity", type: "qty" },
        { key: "totalKobo", label: "Total spent", type: "money" },
        { key: "avgCostKobo", label: "Avg cost per unit", type: "money" },
        { key: "share", label: "Share", type: "percent" },
      ],
      rows,
      totals: rows.length ? { totalKobo: grandKobo, share: 100 } : null,
    };
  }
  throw new Error(`Unknown grouping: ${groupBy}`);
}

export function getExpenseReport(from, to, groupBy = "category") {
  const expenses = getAll("expenses").filter((e) => isActive(e) && inRange(e.date, from, to));
  const grandKobo = expenses.reduce((sum, e) => sum + e.amountKobo, 0);

  const keyOf = { category: (e) => e.category, month: (e) => e.date.slice(0, 7) }[groupBy];
  if (!keyOf) throw new Error(`Unknown grouping: ${groupBy}`);

  const groups = new Map();
  for (const expense of expenses) {
    const key = keyOf(expense);
    const entry = groups.get(key) ?? { key, count: 0, totalKobo: 0 };
    entry.count++;
    entry.totalKobo += expense.amountKobo;
    groups.set(key, entry);
  }

  const sorted = [...groups.values()].sort((a, b) =>
    groupBy === "month" ? a.key.localeCompare(b.key) : b.totalKobo - a.totalKobo || a.key.localeCompare(b.key)
  );
  const rows = sorted.map((g) => ({
    name: groupBy === "month" ? monthName(g.key) : g.key,
    count: g.count,
    totalKobo: g.totalKobo,
    share: shareOf(g.totalKobo, grandKobo),
  }));

  return {
    title: "Expense Report",
    note: "Voided expenses are not included. Stock purchases are not expenses: they are in the Purchase Report.",
    groupBy,
    columns: [
      { key: "name", label: groupBy === "month" ? "Month" : "Category", type: "text" },
      { key: "count", label: "Expenses", type: "int" },
      { key: "totalKobo", label: "Total", type: "money" },
      { key: "share", label: "Share", type: "percent" },
    ],
    rows,
    totals: rows.length ? { count: expenses.length, totalKobo: grandKobo, share: 100 } : null,
  };
}

const STOCK_STATUS = { in: "In Stock", low: "Low Stock", out: "Out of Stock", archived: "Archived" };

export function getStockReport(from, to) {
  const rows = getInventoryRows(from, to).map((r) => ({
    name: r.name,
    category: r.category,
    unit: r.unit,
    opening: r.opening,
    received: r.received,
    sold: r.sold,
    otherOut: r.otherOut,
    closing: r.closing,
    status: STOCK_STATUS[r.status] ?? r.status,
    avgCostKobo: r.avgCostKobo,
    valueKobo: r.closingValueKobo,
  }));

  return {
    title: "Stock Report",
    note: "Opening + Received − Sold − Damaged/Adj. = Closing for every row. Quantities aren't totalled because crates and cartons can't be added; the value is totalled. Archived products appear only if they had stock activity.",
    groupBy: null,
    columns: [
      { key: "name", label: "Product", type: "text" },
      { key: "category", label: "Category", type: "text" },
      { key: "unit", label: "Unit", type: "text" },
      { key: "opening", label: "Opening", type: "qty" },
      { key: "received", label: "Received", type: "qty" },
      { key: "sold", label: "Sold", type: "qty" },
      { key: "otherOut", label: "Damaged / Adj.", type: "qty" },
      { key: "closing", label: "Closing", type: "qty" },
      { key: "status", label: "Status", type: "text" },
      { key: "avgCostKobo", label: "Avg cost", type: "money" },
      { key: "valueKobo", label: "Closing value", type: "money" },
    ],
    rows,
    totals: rows.length ? { valueKobo: rows.reduce((sum, r) => sum + r.valueKobo, 0) } : null,
  };
}

export function getCustomerReport(from, to) {
  const customers = getAll("customers");
  const balances = getCustomerBalances(to); // what each customer owed at the END of the range

  const stats = new Map(); // customerId -> { count, salesKobo, paidKobo }
  const walkIn = { count: 0, salesKobo: 0 };
  const entryFor = (id) => {
    if (!stats.has(id)) stats.set(id, { count: 0, salesKobo: 0, paidKobo: 0 });
    return stats.get(id);
  };

  for (const sale of getAll("sales")) {
    if (!isActive(sale) || !inRange(sale.date, from, to)) continue;
    if (!sale.customerId) {
      walkIn.count++;
      walkIn.salesKobo += sale.totalKobo;
    } else {
      const entry = entryFor(sale.customerId);
      entry.count++;
      entry.salesKobo += sale.totalKobo;
    }
  }
  for (const payment of getAll("payments")) {
    if (isActive(payment) && inRange(payment.date, from, to)) entryFor(payment.customerId).paidKobo += payment.amountKobo;
  }

  // Customers with activity in the range, or who owe something at the end of it.
  const rows = [];
  for (const customer of customers) {
    const entry = stats.get(customer.id);
    const balanceKobo = balances.get(customer.id) ?? 0;
    if (!entry && balanceKobo === 0) continue;
    rows.push({
      name: customer.name,
      count: entry?.count ?? 0,
      salesKobo: entry?.salesKobo ?? 0,
      paidKobo: entry?.paidKobo ?? 0,
      balanceKobo,
    });
  }
  rows.sort((a, b) => b.salesKobo - a.salesKobo || a.name.localeCompare(b.name));

  // Walk-ins aren't tracked per customer, but their sales are in the totals,
  // so they get one row (otherwise this report wouldn't match the Sales Report).
  if (walkIn.count > 0) {
    rows.push({ name: "Walk-in customers (not tracked)", count: walkIn.count, salesKobo: walkIn.salesKobo, paidKobo: null, balanceKobo: null });
  }

  const sumOf = (key) => rows.reduce((sum, r) => sum + (r[key] ?? 0), 0);
  return {
    title: "Customer Report",
    note: "Sales and payments are for the chosen dates. Balance owed is the all-time balance as at the end date. Debt payments are what customers paid towards what they owed.",
    groupBy: null,
    columns: [
      { key: "name", label: "Customer", type: "text" },
      { key: "count", label: "Purchases", type: "int" },
      { key: "salesKobo", label: "Sales", type: "money" },
      { key: "paidKobo", label: "Debt payments received", type: "money" },
      { key: "balanceKobo", label: "Balance owed", type: "money" },
    ],
    rows,
    totals: rows.length
      ? { count: sumOf("count"), salesKobo: sumOf("salesKobo"), paidKobo: sumOf("paidKobo"), balanceKobo: sumOf("balanceKobo") }
      : null,
  };
}

// The profit and loss summary: shown on the Overview, and used when you
// export or print from the Overview.
export function getSummaryReport(from, to) {
  const pnl = getProfitAndLoss(from, to);
  const purchasesKobo = sumActive(getAll("purchases"), "totalKobo", from, to);
  return {
    title: "Profit and Loss Summary",
    note: "Net profit = gross profit − expenses − stock write-offs. Stock bought is not subtracted: it becomes a cost only when it is sold.",
    groupBy: null,
    columns: [
      { key: "item", label: "Item", type: "text" },
      { key: "amountKobo", label: "Amount", type: "money" },
    ],
    rows: [
      { item: "Sales revenue", amountKobo: pnl.revenueKobo },
      { item: "Cost of goods sold", amountKobo: pnl.costOfGoodsKobo },
      { item: "Gross profit", amountKobo: pnl.grossProfitKobo, strong: true },
      { item: "Expenses", amountKobo: pnl.expensesKobo },
      { item: "Stock write-offs (net)", amountKobo: pnl.stockAdjustmentsKobo },
      { item: "Net profit", amountKobo: pnl.netProfitKobo, strong: true },
      { item: "Memo: stock purchased in the period (a cost only when sold)", amountKobo: purchasesKobo },
    ],
    totals: null,
  };
}

export function getReport(tab, from, to, groupBy) {
  switch (tab) {
    case "sales": return getSalesReport(from, to, groupBy);
    case "purchases": return getPurchaseReport(from, to, groupBy);
    case "stock": return getStockReport(from, to);
    case "expenses": return getExpenseReport(from, to, groupBy);
    case "customers": return getCustomerReport(from, to);
    default: throw new Error(`Unknown report: ${tab}`);
  }
}
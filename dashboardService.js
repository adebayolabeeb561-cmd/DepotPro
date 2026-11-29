import { getAll } from "../data/store.js";
import { loadJSON } from "../data/storage.js";
import {
  addDays,
  addMonths,
  startOfMonth,
  formatShortDate,
  percentChange,
} from "../utils.js";
import { getStockSummary, getStockStatusCounts } from "./stockService.js";
import { getSalesTotals, getProfitAndLoss, getOutstandingDebts } from "./financeService.js";

// Gathers EVERYTHING the dashboard shows for one selected day.
// The screen code only displays; all calculating happens in services.
export function getDashboardData(date) {
  const products = getAll("products");
  const isDemo = loadJSON("demoLoaded", false) === true;

  // No products means no business data yet: the screen shows an empty state.
  if (products.length === 0) return { date, hasData: false, isDemo };

  const previousDate = addDays(date, -1);

  // "This month" = from the 1st up to the selected day (month to date).
  const monthStart = startOfMonth(date);
  // For a FAIR comparison, we compare with the same stretch of the previous
  // month (e.g. 1-19 Nov vs 1-19 Oct), capped at that month's last day.
  const dayOfMonth = Number(date.slice(8));
  const prevMonthStart = addMonths(date, -1);
  const prevMonthEnd = addDays(monthStart, -1);
  const sameDayLastMonth = addDays(prevMonthStart, dayOfMonth - 1);
  const prevPeriodEnd = sameDayLastMonth < prevMonthEnd ? sameDayLastMonth : prevMonthEnd;

  const stock = getStockSummary(date);
  const salesDay = getSalesTotals(date, date);
  const salesPrevDay = getSalesTotals(previousDate, previousDate);
  const debts = getOutstandingDebts(date);
  const debtsPrevDay = getOutstandingDebts(previousDate);
  const monthPnl = getProfitAndLoss(monthStart, date);
  const prevMonthPnl = getProfitAndLoss(prevMonthStart, prevPeriodEnd);

  return {
    date,
    hasData: true,
    isDemo,
    stock,
    cards: {
      stockValueKobo: stock.closingValueKobo,
      stockValueChange: percentChange(stock.closingValueKobo, stock.openingValueKobo),
      salesKobo: salesDay.revenueKobo,
      salesCount: salesDay.count,
      salesChange: percentChange(salesDay.revenueKobo, salesPrevDay.revenueKobo),
      debtsKobo: debts.totalKobo,
      debtCustomers: debts.customersOwing,
      debtsChange: percentChange(debts.totalKobo, debtsPrevDay.totalKobo),
      profitKobo: monthPnl.netProfitKobo,
      profitChange: percentChange(monthPnl.netProfitKobo, prevMonthPnl.netProfitKobo),
    },
    monthPnl,
        statusCounts: getStockStatusCounts(
      products.filter((p) => p.isActive !== false),
      stock.closingPositions
    ),
    recentSales: getRecentSales(date, products),
  };
}

// The 5 most recent sales up to the selected day, newest first.
function getRecentSales(date, products) {
  const productById = new Map(products.map((p) => [p.id, p]));
  return getAll("sales")
    .filter((sale) => sale.date <= date && sale.status !== "voided")
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq)
    .slice(0, 5)
    .map((sale) => ({
      date: sale.date,
      totalKobo: sale.totalKobo,
      paymentMethod: sale.paymentMethod,
      lines: sale.lines.map((line) => ({
        name: productById.get(line.productId)?.name ?? "Unknown product",
        unit: productById.get(line.productId)?.unit ?? "unit",
        quantity: line.quantity,
      })),
    }));
}

// ----------------------------------------------------------
// SALES CHART DATA
// 7D / 30D: one point per day.  90D: one per week (13).  1Y: one per month (12).
// Each point covers a date range ("bucket") and shows sales and GROSS profit.
// ----------------------------------------------------------
const RANGES = {
  "7D": { type: "day", count: 7 },
  "30D": { type: "day", count: 30 },
  "90D": { type: "week", count: 13 },
  "1Y": { type: "month", count: 12 },
};

// Builds the list of date ranges ("buckets"), oldest first, that a chart plots.
// Exported so other pages (Purchases) draw their charts the same way.
export function buildBuckets(range, endDate) {
  const setting = RANGES[range];
  if (!setting) throw new Error(`Unknown range: ${range}`);

  const buckets = [];
  for (let i = setting.count - 1; i >= 0; i--) {
    if (setting.type === "day") {
      const day = addDays(endDate, -i);
      buckets.push({ from: day, to: day, label: formatShortDate(day) });
    } else if (setting.type === "week") {
      const to = addDays(endDate, -i * 7);
      buckets.push({ from: addDays(to, -6), to, label: "w/e " + formatShortDate(to) });
    } else {
      const first = addMonths(endDate, -i);
      const last = addDays(addMonths(first, 1), -1);
      const label = new Date(first + "T00:00:00").toLocaleDateString("en-GB", { month: "short" });
      buckets.push({ from: first, to: last > endDate ? endDate : last, label });
    }
  }
  return buckets;
}



export function getSalesTrend(range, endDate) {
  const setting = RANGES[range];
  if (!setting) throw new Error(`Unknown range: ${range}`);

  // Build the list of buckets, oldest first.
  const buckets = [];
  for (let i = setting.count - 1; i >= 0; i--) {
    if (setting.type === "day") {
      const day = addDays(endDate, -i);
      buckets.push({ from: day, to: day, label: formatShortDate(day) });
    } else if (setting.type === "week") {
      const to = addDays(endDate, -i * 7);
      buckets.push({ from: addDays(to, -6), to, label: "w/e " + formatShortDate(to) });
    } else {
      const first = addMonths(endDate, -i);
      const last = addDays(addMonths(first, 1), -1);
      const label = new Date(first + "T00:00:00").toLocaleDateString("en-GB", { month: "short" });
      buckets.push({ from: first, to: last > endDate ? endDate : last, label });
    }
  }

  const allSales = getAll("sales"); // load once, reuse for every bucket
  const totals = buckets.map((bucket) => getSalesTotals(bucket.from, bucket.to, allSales));

  return {
    labels: buckets.map((b) => b.label),
    sales: totals.map((t) => t.revenueKobo),
    grossProfit: totals.map((t) => t.grossProfitKobo),
  };
}
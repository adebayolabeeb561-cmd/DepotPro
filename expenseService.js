import { DEFAULT_EXPENSE_CATEGORIES } from "../config.js";
import { getAll } from "../data/store.js";
import { addDays, addMonths, startOfMonth, daysBetween, percentChange } from "../utils.js";
import { buildBuckets } from "./dashboardService.js";

// All expenses, newest first. Expenses saved by earlier versions lack some
// fields; they get safe defaults.
export function getExpenseList() {
  return getAll("expenses")
    .map((expense) => ({
      ...expense,
      expenseNo: expense.expenseNo ?? "",
      paymentMethod: expense.paymentMethod ?? "", // "" = not recorded
      voided: expense.status === "voided",
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq);
}

// Categories for the form: the default list first, then any other category
// already used in your data (A to Z).
export function getExpenseCategories(list) {
  const defaults = new Set(DEFAULT_EXPENSE_CATEGORIES.map((c) => c.toLowerCase()));
  const extras = [...new Set(list.map((e) => e.category))]
    .filter((c) => !defaults.has(c.toLowerCase()))
    .sort((a, b) => a.localeCompare(b));
  return [...DEFAULT_EXPENSE_CATEGORIES, ...extras];
}

// Total, count and average of non-voided expenses between two dates (inclusive).
function sumExpenses(list, from, to) {
  let totalKobo = 0;
  let count = 0;
  for (const expense of list) {
    if (expense.voided || expense.date < from || expense.date > to) continue;
    totalKobo += expense.amountKobo;
    count++;
  }
  return { totalKobo, count, averageKobo: count === 0 ? 0 : Math.round(totalKobo / count) };
}

// Figures for the four cards.
//   range  = the chosen dates, compared with the SAME number of days before them
//   today  = today, compared with yesterday
//   month  = this month so far, compared with the same days last month
export function getExpenseSummary(list, from, to, today) {
  const length = daysBetween(from, to) + 1;
  const range = sumExpenses(list, from, to);
  const previous = sumExpenses(list, addDays(from, -length), addDays(from, -1));
  const todayTotals = sumExpenses(list, today, today);
  const yesterday = sumExpenses(list, addDays(today, -1), addDays(today, -1));

  // "Same stretch of last month", capped at that month's last day (so on 31 Mar
  // we compare with 1-28 Feb, not a made-up 31 Feb).
  const monthStart = startOfMonth(today);
  const dayOfMonth = Number(today.slice(8));
  const prevMonthStart = addMonths(today, -1);
  const prevMonthEnd = addDays(monthStart, -1);
  const sameDayLastMonth = addDays(prevMonthStart, dayOfMonth - 1);
  const prevPeriodEnd = sameDayLastMonth < prevMonthEnd ? sameDayLastMonth : prevMonthEnd;
  const month = sumExpenses(list, monthStart, today);
  const prevMonth = sumExpenses(list, prevMonthStart, prevPeriodEnd);

  return {
    range: {
      ...range,
      totalChange: percentChange(range.totalKobo, previous.totalKobo),
      averageChange: percentChange(range.averageKobo, previous.averageKobo),
    },
    today: { ...todayTotals, change: percentChange(todayTotals.totalKobo, yesterday.totalKobo) },
    month: { ...month, change: percentChange(month.totalKobo, prevMonth.totalKobo) },
    monthLabel: new Date(today + "T00:00:00").toLocaleDateString("en-GB", { month: "long", year: "numeric" }),
  };
}

// Spending per category in the range, biggest first, with each share.
// (Shares are rounded, so they may add up to 99% or 101%.)
export function getExpenseBreakdown(list, from, to) {
  const expenses = list.filter((e) => !e.voided && e.date >= from && e.date <= to);
  const totalKobo = expenses.reduce((sum, e) => sum + e.amountKobo, 0);

  const byCategory = new Map();
  for (const expense of expenses) {
    byCategory.set(expense.category, (byCategory.get(expense.category) ?? 0) + expense.amountKobo);
  }

  const items = [...byCategory.entries()]
    .map(([name, kobo]) => ({
      name,
      totalKobo: kobo,
      percent: totalKobo === 0 ? 0 : Math.round((kobo / totalKobo) * 100),
    }))
    .sort((a, b) => b.totalKobo - a.totalKobo || a.name.localeCompare(b.name));

  return { totalKobo, items };
}

// Expense totals per chart point (voided expenses never count).
export function getExpensesTrend(range, endDate) {
  const buckets = buildBuckets(range, endDate);
  const active = getAll("expenses").filter((e) => e.status !== "voided");
  const totals = buckets.map((bucket) =>
    active
      .filter((e) => e.date >= bucket.from && e.date <= bucket.to)
      .reduce((sum, e) => sum + e.amountKobo, 0)
  );
  return { labels: buckets.map((b) => b.label), totals };
}

export function filterExpenses(list, { search = "", from = "", to = "", showVoided = false }) {
  const needle = search.trim().toLowerCase();
  return list.filter((expense) => {
    if (expense.voided && !showVoided) return false;
    if (from && expense.date < from) return false;
    if (to && expense.date > to) return false;
    if (needle && !`${expense.description} ${expense.category} ${expense.expenseNo}`.toLowerCase().includes(needle)) {
      return false;
    }
    return true;
  });
}
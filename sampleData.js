// HONESTY RULE: this is SAMPLE data, not real business data.
// It lives in ONE file so it is easy to find and remove.
//
// WHY a function instead of a plain object: later, when we build the
// backend, we only replace the inside of getDashboardSummary() so it
// fetches real numbers. Nothing else in the dashboard has to change.
//
// MONEY RULE: all amounts are stored in KOBO (whole numbers), never in
// decimal naira. JavaScript decimals can drift (0.1 + 0.2 = 0.30000000000000004),
// which would corrupt financial reports. 100 kobo = ₦1.
// The underscores in numbers (75_000_000) are only for readability.
export function getDashboardSummary() {
  return {
    isSample: true, // the dashboard shows a warning banner while this is true
    userName: "Sample User",

    stock: {
      valueKobo: 385_000_000, // ₦3,850,000 worth of stock
      crates: 1450,
      cartons: 900,
      changePercent: 5, // compared with the previous period
    },
    todaysSales: {
      totalKobo: 75_000_000, // ₦750,000
      transactions: 23,
      changePercent: 12,
    },
    debts: {
      totalKobo: 18_000_000, // ₦180,000
      customers: 5,
      changePercent: -8, // negative = debts went DOWN
    },
    monthlyProfit: {
      totalKobo: 42_000_000, // ₦420,000
      changePercent: 15,
    },
  };
}

// SAMPLE sales and profit trend for the chart. NOT real records.
// Same idea as getDashboardSummary(): when the backend exists, only the
// inside of this function changes.
//
// WHY no Math.random(): random numbers would make the chart look different
// every time you click a button. We use sin/cos waves instead, so the sample
// is wavy like real sales but identical each time.
//
// All amounts are in KOBO, as always.
export function getSalesTrend(range) {
  // "points" = how many dots on the chart.
  // 7D and 30D: one dot per day.
  // 90D: one dot per week (13 dots), 1Y: one dot per month (12 dots).
  // Too many dots on long ranges would make the chart unreadable.
  // "multiplier" = how many days one dot represents (a week's sales are
  // roughly 7 times a day's sales).
  const settings = {
    "7D": { points: 7, stepDays: 1, monthly: false, multiplier: 1 },
    "30D": { points: 30, stepDays: 1, monthly: false, multiplier: 1 },
    "90D": { points: 13, stepDays: 7, monthly: false, multiplier: 7 },
    "1Y": { points: 12, stepDays: 0, monthly: true, multiplier: 30 },
  }[range];

  if (!settings) {
    throw new Error(`Unknown range: ${range}`); // fail loudly, not silently
  }

  const baseDailySalesKobo = 70_000_000; // about ₦700,000 a day
  const today = new Date();

  const labels = [];
  const sales = [];
  const profit = [];

  // Loop from the oldest dot up to today.
  for (let step = settings.points - 1; step >= 0; step--) {
    const index = settings.points - 1 - step; // 0 for the oldest dot

    // ----- the label under the dot -----
    const date = new Date(today);
    if (settings.monthly) {
      date.setDate(1); // go to the 1st first, so months with fewer days don't overflow
      date.setMonth(today.getMonth() - step);
      labels.push(date.toLocaleDateString("en-GB", { month: "short" })); // "Nov"
    } else {
      date.setDate(today.getDate() - step * settings.stepDays);
      labels.push(date.toLocaleDateString("en-GB", { day: "numeric", month: "short" })); // "17 Nov"
    }

    // ----- the values -----
    // A gentle wave so the line goes up and down like real sales.
    const wave = 1 + 0.25 * Math.sin(index * 0.9) + 0.1 * Math.cos(index * 2.3);
    const salesKobo = Math.round(baseDailySalesKobo * settings.multiplier * wave);

    // Profit is a share of sales (roughly 32%), also varying slightly.
    const profitShare = 0.32 + 0.04 * Math.sin(index * 1.7);
    const profitKobo = Math.round(salesKobo * profitShare);

    sales.push(salesKobo);
    profit.push(profitKobo);
  }

  return { labels, sales, profit };
}

// SAMPLE stock health: how many PRODUCTS are in each state.
// We count products (not units) because crates and cartons can't be added together.
export function getStockStatus() {
  return {
    inStock: 62,
    lowStock: 5, // later: a product is "low" when quantity <= its reorder level
    outOfStock: 3,
  };
}

// SAMPLE recent sales, newest first. NOT real records.
// "daysAgo" is turned into a real date when displayed, so the table always
// looks current. "unit" is singular; the table adds the "s" when needed.
// "payment" must be one of: cash, card, transfer, credit.
export function getRecentSales() {
  return [
    { daysAgo: 0, product: "Pepsi 50cl", quantity: 10, unit: "crate", amountKobo: 1_500_000, payment: "cash" },
    { daysAgo: 0, product: "Malta Guinness", quantity: 5, unit: "carton", amountKobo: 1_250_000, payment: "card" },
    { daysAgo: 1, product: "7UP 50cl", quantity: 20, unit: "crate", amountKobo: 3_000_000, payment: "transfer" },
    { daysAgo: 1, product: "Indomie", quantity: 15, unit: "carton", amountKobo: 2_250_000, payment: "cash" },
    { daysAgo: 2, product: "Coca-Cola 50cl", quantity: 10, unit: "crate", amountKobo: 1_500_000, payment: "credit" },
  ];
}

// SAMPLE monthly financial figures, in KOBO.
// We store only the three BASE numbers. Gross profit and net profit are
// CALCULATED from them in the component, never typed in by hand, so they
// can never disagree with each other.
export function getFinancialSummary() {
  return {
    periodLabel: "This month",
    revenueKobo: 300_000_000, // ₦3,000,000 of sales
    costOfGoodsKobo: 180_000_000, // ₦1,800,000 paid for the goods that were sold
    expensesKobo: 78_000_000, // ₦780,000 (rent, transport, salaries...)
  };
}
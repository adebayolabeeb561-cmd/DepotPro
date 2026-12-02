import { getAll } from "../data/store.js";
import { getSaleList, getTopProducts } from "../services/salesService.js";
import {
  getOverview,
  getPerformanceTrend,
  getSalesByCategory,
  getRecentActivity,
  getReport,
  getSummaryReport,
  REPORT_GROUPS,
} from "../services/reportService.js";
import { createStatCard } from "../components/statCard.js";
import { createTopProductsCard } from "../components/topProducts.js";
import { createRecentActivityCard } from "../components/recentActivity.js";
import { createPerformanceCard, initPerformanceChart, destroyPerformanceChart } from "../components/performanceChart.js";
import { createBreakdownCard, initBreakdownChart, destroyBreakdownChart } from "../components/breakdownChart.js";
import { createReportTable, reportToCsv, printReportTable } from "../components/reportTable.js";
import {
  formatNaira,
  formatDisplayDate,
  escapeHtml,
  toISODate,
  addDays,
  addMonths,
  startOfMonth,
  downloadTextFile,
} from "../utils.js";

const TABS = [
  { key: "overview", label: "Overview", icon: "bar-chart-3" },
  { key: "sales", label: "Sales Report", icon: "shopping-cart" },
  { key: "purchases", label: "Purchase Report", icon: "truck" },
  { key: "stock", label: "Stock Report", icon: "package" },
  { key: "expenses", label: "Expense Report", icon: "wallet" },
  { key: "customers", label: "Customer Report", icon: "users" },
];

// ==========================================================
// STATE: lives outside the functions so it survives redraws
// ==========================================================
const range = { from: "", to: "" }; // the dates every figure on the page covers
const state = {
  tab: "overview",
  groupBy: { sales: "day", purchases: "supplier", expenses: "category" },
};
let current = {}; // data for the screen on show (loaded in renderReportsPage)

// ==========================================================
// HTML BUILDERS
// ==========================================================
function presets(today) {
  return [
    { key: "today", label: "Today", from: today, to: today },
    { key: "7d", label: "Last 7 days", from: addDays(today, -6), to: today },
    { key: "month", label: "This month", from: startOfMonth(today), to: today },
    { key: "lastmonth", label: "Last month", from: addMonths(today, -1), to: addDays(startOfMonth(today), -1) },
    { key: "year", label: "This year", from: today.slice(0, 4) + "-01-01", to: today },
  ];
}

const rangeLabel = () =>
  range.from === range.to
    ? formatDisplayDate(range.from)
    : `${formatDisplayDate(range.from)} – ${formatDisplayDate(range.to)}`;

function headerHtml(today) {
  const buttons = presets(today)
    .map((p) => {
      const active = range.from === p.from && range.to === p.to;
      return `<button class="range-btn ${active ? "active" : ""}" data-action="preset" data-preset="${p.key}">${p.label}</button>`;
    })
    .join("");

  return `
    <div class="page-header">
      <div class="page-heading">
        <div class="page-icon"><i data-lucide="bar-chart-3"></i></div>
        <div>
          <h1 class="page-title">Reports</h1>
          <p class="page-subtitle">Get insights and make data-driven decisions</p>
        </div>
      </div>
      <div class="header-tools">
        <div class="range-buttons">${buttons}</div>
        <label class="date-picker"><span>From</span><input type="date" id="range-from" value="${range.from}" max="${today}" /></label>
        <label class="date-picker"><span>To</span><input type="date" id="range-to" value="${range.to}" max="${today}" /></label>
        <button class="btn btn-secondary" data-action="export">Export CSV</button>
        <button class="btn btn-primary" data-action="print">Print / PDF</button>
      </div>
    </div>
    <p class="page-subtitle">Showing ${escapeHtml(rangeLabel())}</p>
    <div id="reports-message" hidden></div>`;
}

function tabsHtml() {
  const tabs = TABS.map(
    (tab) =>
      `<button class="tab ${state.tab === tab.key ? "active" : ""}" data-action="tab" data-tab="${tab.key}">${tab.label}</button>`
  ).join("");
  // A report builder is a feature of its own: shown, but not pretending to work.
  return `${tabs}<button class="tab" disabled title="Coming in a later phase">Custom Report · Soon</button>`;
}

function overviewHtml() {
  const o = current.overview;
  const compare = `vs previous ${o.length === 1 ? "day" : o.length + " days"}`;

  const cards = [
    createStatCard({ title: "Total Sales", value: formatNaira(o.pnl.revenueKobo), subtitle: compare, icon: "shopping-cart", color: "blue", changePercent: o.changes.sales }),
    createStatCard({ title: "Total Purchases", value: formatNaira(o.purchasesKobo), subtitle: `Stock bought · ${compare}`, icon: "truck", color: "green", changePercent: o.changes.purchases }),
    createStatCard({ title: "Total Expenses", value: formatNaira(o.pnl.expensesKobo), subtitle: compare, icon: "wallet", color: "purple", changePercent: o.changes.expenses, higherIsBetter: false }),
    createStatCard({ title: "Net Profit", value: formatNaira(o.pnl.netProfitKobo), subtitle: `Gross profit ${formatNaira(o.pnl.grossProfitKobo)} · ${compare}`, icon: "trending-up", color: "amber", changePercent: o.changes.net }),
  ];

  // Quick actions open the matching report tab (reports are live).
  const quick = [
    { tab: "sales", label: "Sales Report", icon: "bar-chart-3", color: "blue" },
    { tab: "purchases", label: "Purchase Report", icon: "truck", color: "green" },
    { tab: "expenses", label: "Expense Report", icon: "wallet", color: "purple" },
    { tab: "stock", label: "Stock Report", icon: "package", color: "amber" },
  ]
    .map(
      (q) => `<button class="quick-btn quick-btn--${q.color}" data-action="goto-tab" data-tab="${q.tab}"><i data-lucide="${q.icon}"></i><span>${q.label}</span></button>`
    )
    .join("");

  return `
    <section class="stat-grid">${cards.join("")}</section>

    <div class="dashboard-grid dashboard-grid--top">
      ${createPerformanceCard()}
      ${createBreakdownCard({ title: "Sales Breakdown", icon: "pie-chart", canvasId: "sales-breakdown", centerLabel: "Total Sales", breakdown: current.categories, emptyText: "No sales in this period." })}
    </div>

    <div class="dashboard-grid dashboard-grid--bottom">
      ${createTopProductsCard(current.top)}
      ${createRecentActivityCard(current.activity)}
      <section class="panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="zap"></i> Open a Report</h2></div>
        <div class="quick-grid">${quick}</div>
      </section>
    </div>

    <section class="panel">
      <div class="panel-header"><h2 class="panel-title"><i data-lucide="file-text"></i> Profit and Loss</h2></div>
      <p class="field-hint report-note">${escapeHtml(current.summary.note)}</p>
      ${createReportTable(current.summary)}
    </section>`;
}

function reportHtml() {
  const report = current.report;
  const groups = REPORT_GROUPS[state.tab];
  const select = groups
    ? `<label class="date-picker"><span>Group by</span>
         <select id="group-by">${groups
           .map((g) => `<option value="${g.key}" ${g.key === state.groupBy[state.tab] ? "selected" : ""}>${g.label}</option>`)
           .join("")}</select>
       </label>`
    : "";

  return `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="file-text"></i> ${escapeHtml(report.title)}</h2>
        ${select}
      </div>
      <p class="field-hint report-note">${escapeHtml(report.note)}</p>
      ${createReportTable(report)}
    </section>`;
}

function emptyHtml() {
  return `
    <section class="panel empty-panel">
      <h2>No business data yet</h2>
      <p>
        Reports are calculated from your recorded products, sales, purchases and expenses.
        <a class="link" href="#/products">Add products</a> and record some activity, or load demo
        records from the <a class="link" href="#/">Dashboard</a>.
      </p>
    </section>`;
}

// ==========================================================
// REDRAWING
// ==========================================================
function showMessage(root, text, isError) {
  const box = root.querySelector("#reports-message");
  box.textContent = text;
  box.className = isError ? "error-banner" : "success-banner";
  box.hidden = false;
}

export function renderReportsPage(container) {
  destroyPerformanceChart();
  destroyBreakdownChart();

  const today = toISODate();
  if (!range.from) Object.assign(range, { from: startOfMonth(today), to: today });

  const hasData = getAll("products").length > 0;
  try {
    current = {};
    if (hasData && state.tab === "overview") {
      current.overview = getOverview(range.from, range.to);
      current.trend = getPerformanceTrend(range.from, range.to);
      current.categories = getSalesByCategory(range.from, range.to);
      current.top = getTopProducts(getSaleList(), range.from, range.to, 5);
      current.activity = getRecentActivity(6);
      current.summary = getSummaryReport(range.from, range.to);
      current.exportReport = current.summary; // the Overview exports its profit and loss summary
    } else if (hasData) {
      current.report = getReport(state.tab, range.from, range.to, state.groupBy[state.tab]);
      current.exportReport = current.report;
    }
  } catch (error) {
    container.innerHTML = `
      <h1 class="page-title">Reports</h1>
      <div class="error-banner">Could not build the report: ${escapeHtml(error.message)}</div>`;
    return;
  }

  let body = emptyHtml();
  if (hasData) body = state.tab === "overview" ? overviewHtml() : reportHtml();

  container.innerHTML = `
    <div id="reports-root">
      ${headerHtml(today)}
      <div class="tabs report-tabs">${tabsHtml()}</div>
      ${body}
    </div>`;

  const root = container.querySelector("#reports-root");
  wireEvents(container, root);

  if (hasData && state.tab === "overview") {
    initPerformanceChart(current.trend);
    initBreakdownChart({ canvasId: "sales-breakdown", breakdown: current.categories });
  }
  lucide.createIcons();
}

// ==========================================================
// EVENTS
// ONE listener per event type on the page root. It checks data-action or the
// element's id to see what happened. The root is replaced on every redraw,
// so listeners never pile up.
// ==========================================================
function applyRange(container, root) {
  const from = root.querySelector("#range-from").value;
  const to = root.querySelector("#range-to").value;
  if (!from || !to || from > to) {
    showMessage(root, "Choose a start date that is on or before the end date.", true);
    root.querySelector("#range-from").value = range.from; // put the old dates back
    root.querySelector("#range-to").value = range.to;
    return;
  }
  Object.assign(range, { from, to });
  renderReportsPage(container);
}

function exportCsv(root) {
  const report = current.exportReport;
  if (!report || report.rows.length === 0) {
    return showMessage(root, "There is no data to export for this period.", true);
  }
  downloadTextFile(
    `depotpro-${state.tab}-report-${range.from}-to-${range.to}.csv`,
    reportToCsv(report),
    "text/csv;charset=utf-8"
  );
}

function printReport(root) {
  const report = current.exportReport;
  if (!report || report.rows.length === 0) {
    return showMessage(root, "There is no data to print for this period.", true);
  }
  printReportTable(report, `Period: ${rangeLabel()}`);
}

function wireEvents(container, root) {
  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || target.disabled) return;

    switch (target.dataset.action) {
      case "tab":
      case "goto-tab":
        state.tab = target.dataset.tab;
        renderReportsPage(container);
        break;
      case "preset": {
        const preset = presets(toISODate()).find((p) => p.key === target.dataset.preset);
        Object.assign(range, { from: preset.from, to: preset.to });
        renderReportsPage(container);
        break;
      }
      case "export":
        exportCsv(root);
        break;
      case "print":
        printReport(root);
        break;
    }
  });

  root.addEventListener("change", (event) => {
    switch (event.target.id) {
      case "range-from":
      case "range-to":
        applyRange(container, root);
        break;
      case "group-by":
        state.groupBy[state.tab] = event.target.value;
        renderReportsPage(container);
        break;
    }
  });
}
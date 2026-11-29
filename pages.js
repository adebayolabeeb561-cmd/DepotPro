import { getDashboardData } from "./services/dashboardService.js";
import { loadDemoData, removeDemoData } from "./data/demoData.js";
import { UNITS } from "./config.js";
import { createStatCard } from "./components/statCard.js";
import { createStockOverview } from "./components/stockOverview.js";
import { createSalesChartCard, initSalesChart, destroySalesChart } from "./components/salesChart.js";
import { createStockDonutCard, initStockDonut, destroyStockDonut } from "./components/stockDonut.js";
import { createRecentSalesTable } from "./components/recentSalesTable.js";
import { createFinancialSummary } from "./components/financialSummary.js";
import { createQuickActions } from "./components/quickActions.js";
import { renderProductsPage } from "./pages/productsPage.js";
import { renderPurchasesPage } from "./pages/purchasesPage.js";
import { renderSalesPage } from "./pages/salesPage.js";
import { renderCustomersPage } from "./pages/customersPage.js";
import { renderStockPage } from "./pages/stockPage.js";
import { destroyPaymentChart } from "./components/paymentMethodChart.js";
import { destroyPurchasesChart } from "./components/purchasesChart.js";
import { renderExpensesPage } from "./pages/expensesPage.js";
import { destroyTrendChart } from "./components/trendChart.js";
import { renderReportsPage } from "./pages/reportsPage.js";
import { destroyPerformanceChart } from "./components/performanceChart.js";
import { renderAccountsPage } from "./pages/accountsPage.js";
import { destroyBreakdownChart } from "./components/breakdownChart.js";
import { renderSettingsPage } from "./pages/settingsPage.js";
import { getBackupStatus } from "./services/settingsService.js";
import { destroyExpenseCategoryChart } from "./components/expenseCategoryChart.js";
import {
  formatNaira,
  formatNumber,
  formatQuantity,
  formatDisplayDate,
  getGreeting,
  escapeHtml,
  toISODate,
} from "./utils.js";

// The day the dashboard is showing. Starts as today; the date picker changes it.
let selectedDate = toISODate();

function simplePage(title, message) {
  return `
    <h1 class="page-title">${escapeHtml(title)}</h1>
    <p class="page-subtitle">${escapeHtml(message)}</p>
  `;
}

// Title row. The date picker only appears when there is data to look at.
// max=today stops you picking a future day (nothing can have happened yet).
function headerHtml(date, today, showPicker) {
  const picker = showPicker
    ? `<label class="date-picker">
         <span>Viewing</span>
         <input type="date" id="dashboard-date" value="${date}" max="${today}" />
       </label>`
    : "";
  return `
    <div class="page-header">
      <div>
        <h1 class="page-title">${getGreeting()}</h1>
        <p class="page-subtitle">Here's what's happening with your business.</p>
      </div>
      ${picker}
    </div>
    <div class="error-banner" id="dashboard-message" hidden></div>
  `;
}

function emptyHtml(today) {
  return `
    ${headerHtml(today, today, false)}
    <section class="panel empty-panel">
      <h2>No business data yet</h2>
      <p>
        Every figure on this dashboard is calculated from recorded products,
        purchases, sales and expenses. The pages for recording them are not
        built yet. To see the dashboard working, you can load demo records:
        invented products and 45 days of invented transactions, created through
        the same functions the real pages will use.
      </p>
      <button class="btn btn-primary" id="load-demo">Load demo data</button>
    </section>
  `;
}
// An amber reminder when your data isn't backed up. Demo data isn't worth
// backing up, so it doesn't nag then.
function backupReminderHtml(data) {
  if (data.isDemo) return "";
  const status = getBackupStatus();
  if (!status.due) return "";
  const when = status.lastBackupAt
    ? `Your last backup was ${status.daysSince} ${status.daysSince === 1 ? "day" : "days"} ago.`
    : "You have never downloaded a backup.";
  return `<div class="sample-banner">${when} Your data is stored only in this browser.
    <a class="link" href="#/settings">Download a backup</a>.</div>`;
}

function dashboardHtml(data, today) {
  const c = data.cards;
  const isToday = data.date === today;

  // e.g. "1,450 crates · 900 cartons" (units are never added together)
  const stockSubtitle = UNITS.map((unit) =>
    formatQuantity(data.stock.byUnit[unit]?.closing ?? 0, unit)
  ).join(" · ");

  const cards = [
    createStatCard({
      title: "Stock Value",
      value: formatNaira(c.stockValueKobo),
      subtitle: stockSubtitle,
      icon: "package",
      color: "blue",
      changePercent: c.stockValueChange,
    }),
    createStatCard({
      title: isToday ? "Today's Sales" : `Sales on ${formatDisplayDate(data.date)}`,
      value: formatNaira(c.salesKobo),
      subtitle: `${formatNumber(c.salesCount)} transactions`,
      icon: "shopping-cart",
      color: "green",
      changePercent: c.salesChange,
    }),
    createStatCard({
      title: "Outstanding Debts",
      value: formatNaira(c.debtsKobo),
      subtitle: `${formatNumber(c.debtCustomers)} customers`,
      icon: "wallet",
      color: "purple",
      changePercent: c.debtsChange,
      higherIsBetter: false,
    }),
    createStatCard({
      title: "Net Profit (Month to Date)",
      value: formatNaira(c.profitKobo),
      subtitle: "After cost of goods, expenses and write-offs",
      icon: "trending-up",
      color: "amber",
      changePercent: c.profitChange,
    }),
  ];

  const demoBanner = data.isDemo
    ? `<div class="sample-banner demo-banner">
         <span>Demo records are loaded: invented data, for design preview only.</span>
         <button class="btn btn-small" id="remove-demo">Remove demo data</button>
       </div>`
    : "";

  return `
    ${headerHtml(data.date, today, true)}
    ${demoBanner}
    ${backupReminderHtml(data)}

    <section class="stat-grid">${cards.join("")}</section>

    ${createStockOverview(data.stock)}

    <div class="dashboard-grid dashboard-grid--top">
      ${createSalesChartCard()}
      ${createStockDonutCard(data.statusCounts)}
    </div>

    <div class="dashboard-grid dashboard-grid--bottom">
      ${createRecentSalesTable(data.recentSales)}
      ${createFinancialSummary(data.monthPnl, "Month to date")}
      ${createQuickActions()}
    </div>
  `;
}

function renderDashboard(container) {
 

  const today = toISODate();
  let data;
  try {
    data = getDashboardData(selectedDate);
    
  } catch (error) {
    // Show the real problem instead of a blank page or wrong numbers.
    container.innerHTML = `
      <h1 class="page-title">Dashboard</h1>
      <div class="error-banner">Could not load the dashboard: ${escapeHtml(error.message)}</div>`;
    return;
  }

  container.innerHTML = data.hasData ? dashboardHtml(data, today) : emptyHtml(today);

  if (data.hasData) {
    initSalesChart(data.date); // the <canvas> elements exist now
    initStockDonut(data.statusCounts);
  }
  wireDashboardEvents(container);
  //lucide.createIcons(); // turn the new <i data-lucide> tags into icons
}
function showMessage(container, text) {
  const box = container.querySelector("#dashboard-message");
  if (!box) return;
  box.textContent = text;
  box.hidden = false;
}

// Connects the date picker and demo buttons. Runs after every redraw,
// because redrawing replaces the elements (and their listeners).
function wireDashboardEvents(container) {
  const dateInput = container.querySelector("#dashboard-date");
  if (dateInput) {
    dateInput.addEventListener("change", () => {
      // An empty box (user cleared it) falls back to today.
      selectedDate = dateInput.value || toISODate();
      renderDashboard(container);
    });
  }

  const loadButton = container.querySelector("#load-demo");
  if (loadButton) {
    loadButton.addEventListener("click", () => {
      try {
        loadButton.disabled = true;
         loadDemoData();
        renderDashboard(container);
      } catch (error) {
        loadButton.disabled = false;
        showMessage(container, error.message);
      }
    });
  }

  const removeButton = container.querySelector("#remove-demo");
  if (removeButton) {
    removeButton.addEventListener("click", () => {
      if (confirm("Remove ALL demo records? This clears all business data saved in this browser. Your Settings are kept.")) {
        removeDemoData();
        selectedDate = toISODate();
        renderDashboard(container);
      }
    });
  }
}

  



export function renderPage(container, path, item) {
 

  if (path === "/") {
    renderDashboard(container);
    return;
  }
  if (path === "/products") {
    renderProductsPage(container);
    return;
  }
  if (path === "/purchases") {
    renderPurchasesPage(container);
    return;
  }
    if (path === "/sales") {
    renderSalesPage(container);
    return;
}

if (path === "/customers") {
    renderCustomersPage(container);
    return;
  }

if (path === "/stock") {
    renderStockPage(container);
    return;
  }
  if (path === "/expenses") {
    renderExpensesPage(container);
    return;
  }
  if (path === "/reports") {
    renderReportsPage(container);
    return;
  }
  if (path === "/accounts") {
    renderAccountsPage(container);
    return;
  }
  if (path === "/settings") {
    renderSettingsPage(container);
    return;
  }
  if (!item) {
    container.innerHTML = simplePage("Page not found", "That page does not exist.");
    return;
  }
   destroySalesChart();
  destroyStockDonut();
  destroyPaymentChart();
  destroyPurchasesChart();
  destroyTrendChart();
  destroyExpenseCategoryChart();
  destroyPerformanceChart();
  destroyBreakdownChart();
   destroySalesChart();
  destroyStockDonut();
  container.innerHTML = simplePage(item.label, "This page has not been built yet.");
}
import { EXPENSES_PAGE_SIZE, EXPENSE_PAYMENT_METHODS, PAYMENT_LABELS } from "../config.js";
import { paginate } from "../services/productService.js";
import { recordExpense, voidExpense } from "../services/financeService.js";
import {
  getExpenseList,
  getExpenseCategories,
  getExpenseSummary,
  getExpenseBreakdown,
  getExpensesTrend,
  filterExpenses,
} from "../services/expenseService.js";
import { createStatCard } from "../components/statCard.js";
import { createTrendChartCard, initTrendChart, destroyTrendChart } from "../components/trendChart.js";
import {
  createExpenseCategoryCard,
  initExpenseCategoryChart,
  destroyExpenseCategoryChart,
} from "../components/expenseCategoryChart.js";
import { openExpenseDetails, openExpenseVoidForm } from "../components/expenseModals.js";
import {
  formatNaira,
  formatNumber,
  formatDisplayDate,
  formatTime,
  escapeHtml,
  toISODate,
  addDays,
  startOfMonth,
  parseNairaToKobo,
  koboToNairaText,
  toCSV,
  downloadTextFile,
} from "../utils.js";

const CHART_RANGE = "7D"; // the range the chart opens on (as in your mockup)

// ==========================================================
// STATE: lives outside the functions so it survives redraws
// ==========================================================
const range = { from: "", to: "" }; // dates the cards, charts and table cover
const tableState = { search: "", showVoided: false, page: 1 };

// What has been typed into the Add Expense form. Kept as TEXT so half-typed
// values like "5." aren't "corrected", and so a redraw doesn't wipe the form.
const form = { description: "", category: "", amountText: "", method: "", date: "" };

let current = {}; // data for the screen on show (loaded in renderExpensesPage)
let pendingMessage = null; // shown once after the NEXT full redraw
let pendingFocus = false; // put the cursor back in the form after a save

// ==========================================================
// HTML BUILDERS
// ==========================================================

// The same category always gets the same colour: the name is turned into a
// number from 0 to 4, which picks one of the cat-0 ... cat-4 styles.
function categoryClass(name) {
  let sum = 0;
  for (const ch of name) sum += ch.codePointAt(0);
  return `cat-${sum % 5}`;
}

const rangeLabel = () =>
  range.from === range.to
    ? formatDisplayDate(range.from)
    : `${formatDisplayDate(range.from)} – ${formatDisplayDate(range.to)}`;

function presetButtonsHtml() {
  const today = toISODate();
  const presets = [
    { key: "today", label: "Today", from: today },
    { key: "7d", label: "Last 7 days", from: addDays(today, -6) },
    { key: "month", label: "This month", from: startOfMonth(today) },
  ];
  return presets
    .map((preset) => {
      const active = range.from === preset.from && range.to === today;
      return `<button class="range-btn ${active ? "active" : ""}" data-action="preset" data-preset="${preset.key}">${preset.label}</button>`;
    })
    .join("");
}

function formHtml() {
  const today = toISODate();
  const categoryOptions = current.categories
    .map((c) => `<option value="${escapeHtml(c)}" ${c === form.category ? "selected" : ""}>${escapeHtml(c)}</option>`)
    .join("");
  const methodOptions = EXPENSE_PAYMENT_METHODS.map(
    (m) => `<option value="${m}" ${m === form.method ? "selected" : ""}>${PAYMENT_LABELS[m]}</option>`
  ).join("");

  return `
    <section class="panel expense-form">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="plus"></i> Add Expense</h2>
      </div>
      <form id="expense-form" novalidate>
        <div class="error-banner" id="expense-error" hidden></div>
        <p class="field-hint form-note">Running costs only (rent, fuel, wages...). Don't record stock purchases here: use Purchases.</p>

        <div class="field">
          <label for="exp-description">Description *</label>
          <input id="exp-description" maxlength="100" value="${escapeHtml(form.description)}" placeholder="e.g. Fuel, Electricity bill..." />
        </div>
        <div class="field">
          <label for="exp-category">Category *</label>
          <select id="exp-category"><option value="">Select category…</option>${categoryOptions}</select>
        </div>
        <div class="field">
          <label for="exp-amount">Amount (₦) *</label>
          <input id="exp-amount" inputmode="decimal" value="${escapeHtml(form.amountText)}" placeholder="Enter amount" />
        </div>
        <div class="field">
          <label for="exp-method">Payment method (optional)</label>
          <select id="exp-method"><option value="">Select method…</option>${methodOptions}</select>
        </div>
        <div class="field">
          <label for="exp-date">Date</label>
          <input id="exp-date" type="date" value="${form.date || today}" max="${today}" />
        </div>
        <button type="submit" class="btn btn-primary btn-block">Save Expense</button>
      </form>
    </section>`;
}

function pageHtml() {
  const today = toISODate();
  const s = current.summary;

  // Higher spending is BAD news, so a rising arrow is red (higherIsBetter: false).
  const cards = [
    createStatCard({ title: "Total Expenses", value: formatNaira(s.range.totalKobo), subtitle: `This period · ${formatNumber(s.range.count)} ${s.range.count === 1 ? "expense" : "expenses"}`, icon: "wallet", color: "blue", changePercent: s.range.totalChange, higherIsBetter: false }),
    createStatCard({ title: "Today's Expenses", value: formatNaira(s.today.totalKobo), subtitle: "Today", icon: "calendar", color: "green", changePercent: s.today.change, higherIsBetter: false }),
    createStatCard({ title: "This Month", value: formatNaira(s.month.totalKobo), subtitle: `${s.monthLabel} so far`, icon: "tag", color: "purple", changePercent: s.month.change, higherIsBetter: false }),
    createStatCard({ title: "Average Expense", value: formatNaira(s.range.averageKobo), subtitle: "Per transaction", icon: "bar-chart-3", color: "amber", changePercent: s.range.averageChange, higherIsBetter: false }),
  ];

  return `
    <div id="expenses-root">
      <div class="page-header">
        <div class="page-heading">
          <div class="page-icon"><i data-lucide="wallet"></i></div>
          <div>
            <h1 class="page-title">Expenses</h1>
            <p class="page-subtitle">Track and manage your business expenses</p>
          </div>
        </div>
        <div class="header-tools">
          <div class="range-buttons">${presetButtonsHtml()}</div>
          <label class="date-picker"><span>From</span><input type="date" id="range-from" value="${range.from}" max="${today}" /></label>
          <label class="date-picker"><span>To</span><input type="date" id="range-to" value="${range.to}" max="${today}" /></label>
        </div>
      </div>
      <p class="page-subtitle">Showing ${escapeHtml(rangeLabel())}</p>

      <div id="expenses-message" hidden></div>

      <section class="stat-grid">${cards.join("")}</section>

      <div class="customers-layout">
        <div class="expenses-left">
          <div class="expense-top">
            ${createTrendChartCard({ title: "Expense Overview", icon: "bar-chart-3", canvasId: "expenses-chart", buttonsId: "expenses-range-buttons", ariaLabel: "Line chart of expenses over time", defaultRange: CHART_RANGE })}
            ${createExpenseCategoryCard(current.breakdown)}
          </div>

          <section class="panel">
            <div class="panel-header">
              <h2 class="panel-title"><i data-lucide="file-text"></i> Recent Expenses</h2>
              <button class="btn btn-secondary" data-action="export">Export</button>
            </div>
            <div class="filter-bar">
              <div class="search-field">
                <i data-lucide="search"></i>
                <input id="expense-search" type="search" placeholder="Search description or category..." value="${escapeHtml(tableState.search)}" />
              </div>
              <label class="check-label"><input type="checkbox" id="expense-voided" ${tableState.showVoided ? "checked" : ""} /> Show voided</label>
              <button class="btn btn-secondary" data-action="reset">Reset</button>
            </div>
            <div id="expenses-table"></div>
            <div class="table-footer" id="expenses-footer"></div>
          </section>
        </div>

        ${formHtml()}
      </div>
    </div>`;
}

// ----- expenses table -----
function rowHtml(expense) {
  // Show the entry time only when the expense was recorded on its own date.
  const sameDay = toISODate(new Date(expense.createdAt)) === expense.date;
  const when =
    formatDisplayDate(expense.date) +
    (sameDay ? `<div class="muted">${escapeHtml(formatTime(expense.createdAt))}</div>` : "");

  const method = expense.paymentMethod
    ? `<span class="badge pay-${expense.paymentMethod}">${escapeHtml(PAYMENT_LABELS[expense.paymentMethod] ?? expense.paymentMethod)}</span>`
    : '<span class="muted">—</span>';
  const voidedTag = expense.voided ? ' <span class="status status--out">Voided</span>' : "";

  return `
    <tr class="${expense.voided ? "row-voided" : ""}">
      <td>${when}</td>
      <td class="strike desc-cell">${escapeHtml(expense.description)}</td>
      <td><span class="badge ${categoryClass(expense.category)}">${escapeHtml(expense.category)}</span></td>
      <td class="num strike">${formatNaira(expense.amountKobo)}</td>
      <td>${method}${voidedTag}</td>
      <td><button class="btn-view" data-action="view" data-id="${expense.id}">View</button></td>
    </tr>`;
}

function tableHtml(pageData) {
  if (current.list.length === 0) {
    return `<div class="empty-state empty-state--big"><p>No expenses yet. Use the Add Expense form to record the first one.</p></div>`;
  }
  if (pageData.total === 0) {
    return `
      <div class="empty-state empty-state--big">
        <p>No expenses match your filters for ${escapeHtml(rangeLabel())}.</p>
        <button class="btn btn-secondary" data-action="reset">Reset filters</button>
      </div>`;
  }
  return `
    <div class="table-scroll">
      <table class="data-table expenses-table">
        <thead>
          <tr><th>Date</th><th>Description</th><th>Category</th><th class="num">Amount</th><th>Payment</th><th>Action</th></tr>
        </thead>
        <tbody>${pageData.items.map(rowHtml).join("")}</tbody>
      </table>
    </div>`;
}

function footerHtml(pageData) {
  const label =
    pageData.total === 0
      ? "No expenses to show"
      : `Showing ${pageData.from} – ${pageData.to} of ${formatNumber(pageData.total)} expenses`;

  let pager = "";
  if (pageData.totalPages > 1) {
    const first = Math.max(1, pageData.page - 2);
    const last = Math.min(pageData.totalPages, pageData.page + 2);
    const numbers = [];
    for (let n = first; n <= last; n++) {
      numbers.push(`<button class="page-btn ${n === pageData.page ? "active" : ""}" data-action="page" data-page="${n}">${n}</button>`);
    }
    pager = `
      <div class="pagination">
        <button class="page-btn" data-action="page" data-page="${pageData.page - 1}" ${pageData.page === 1 ? "disabled" : ""} aria-label="Previous page">‹</button>
        ${numbers.join("")}
        <button class="page-btn" data-action="page" data-page="${pageData.page + 1}" ${pageData.page === pageData.totalPages ? "disabled" : ""} aria-label="Next page">›</button>
      </div>`;
  }
  return `<span class="muted">${label}</span>${pager}`;
}

// ==========================================================
// REDRAWING
// ==========================================================

// Redraws only the table and footer, so typing in the search box never loses focus.
function refreshTable(root) {
  const filtered = filterExpenses(current.list, { ...tableState, from: range.from, to: range.to });
  const pageData = paginate(filtered, tableState.page, EXPENSES_PAGE_SIZE);
  tableState.page = pageData.page;
  root.querySelector("#expenses-table").innerHTML = tableHtml(pageData);
  root.querySelector("#expenses-footer").innerHTML = footerHtml(pageData);
}

function showMessage(root, text, isError) {
  const box = root.querySelector("#expenses-message");
  box.textContent = text;
  box.className = isError ? "error-banner" : "success-banner";
  box.hidden = false;
}

export function renderExpensesPage(container) {
  destroyTrendChart();
  destroyExpenseCategoryChart();

  const today = toISODate();
  if (!range.from) Object.assign(range, { from: startOfMonth(today), to: today });

  try {
    const list = getExpenseList();
    current = {
      list,
      categories: getExpenseCategories(list),
      summary: getExpenseSummary(list, range.from, range.to, today),
      breakdown: getExpenseBreakdown(list, range.from, range.to),
    };
  } catch (error) {
    container.innerHTML = `
      <h1 class="page-title">Expenses</h1>
      <div class="error-banner">Could not load expenses: ${escapeHtml(error.message)}</div>`;
    return;
  }

  container.innerHTML = pageHtml();
  const root = container.querySelector("#expenses-root");
  wireEvents(container, root);
  refreshTable(root);
  initTrendChart({
    canvasId: "expenses-chart",
    buttonsId: "expenses-range-buttons",
    endDate: today,
    getTrend: (chartRange) => getExpensesTrend(chartRange, today),
    label: "Expenses",
    defaultRange: CHART_RANGE,
  });
  initExpenseCategoryChart(current.breakdown);
  lucide.createIcons();

  if (pendingMessage) {
    showMessage(root, pendingMessage.text, pendingMessage.error);
    pendingMessage = null;
  }
  if (pendingFocus) {
    root.querySelector("#exp-description")?.focus(); // ready for the next expense
    pendingFocus = false;
  }
}

// ==========================================================
// ACTIONS
// ==========================================================

// Turns the typed text into the clean values the service expects. Money is
// converted to kobo HERE, at the edge, so the rest of the app only sees whole numbers.
function buildInput() {
  const amountKobo = parseNairaToKobo(form.amountText);
  if (amountKobo === null || amountKobo === 0) {
    throw new Error("Amount must be above 0, like 5000 or 5000.50.");
  }
  return {
    date: form.date || toISODate(),
    category: form.category,
    description: form.description,
    amountKobo,
    paymentMethod: form.method,
  };
}

function saveExpense(container, root) {
  const errorBox = root.querySelector("#expense-error");
  errorBox.hidden = true;
  try {
    const input = buildInput();
    const expense = recordExpense(input); // throws a clear message if anything is wrong

    // An expense dated outside the period on screen wouldn't appear in the
    // table, which could look like a failed save. Say so.
    const outside = input.date < range.from || input.date > range.to;
    pendingMessage = {
      text:
        `Expense ${expense.expenseNo} recorded: ${formatNaira(expense.amountKobo)}.` +
        (outside ? " It falls outside the dates shown, so it isn't in the table below." : ""),
      error: false,
    };
    pendingFocus = true;
    Object.assign(form, { description: "", category: "", amountText: "", method: "", date: "" });
    renderExpensesPage(container);
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
  }
}

function showDetails(container, expenseId) {
  const expense = current.list.find((e) => e.id === expenseId);
  if (!expense) return;
  openExpenseDetails(expense, {
    onVoid: () =>
      openExpenseVoidForm(expense, (reason) => {
        voidExpense(expense.id, reason); // throws if not allowed: the form shows why
        pendingMessage = { text: `Expense ${expense.expenseNo || ""} voided. It no longer counts in your figures.`, error: false };
        renderExpensesPage(container);
      }),
  });
}

function exportCsv(root) {
  const expenses = filterExpenses(current.list, { ...tableState, from: range.from, to: range.to });
  if (expenses.length === 0) return showMessage(root, "There are no expenses to export.", true);

  const table = [["Expense no.", "Date", "Description", "Category", "Payment method", "Status", "Amount (NGN)"]];
  for (const expense of expenses) {
    table.push([
      expense.expenseNo,
      expense.date,
      expense.description,
      expense.category,
      PAYMENT_LABELS[expense.paymentMethod] ?? "",
      expense.voided ? "Voided" : "Recorded",
      koboToNairaText(expense.amountKobo, true),
    ]);
  }
  downloadTextFile(`depotpro-expenses-${toISODate()}.csv`, toCSV(table), "text/csv;charset=utf-8");
}

// ==========================================================
// EVENTS
// ONE listener per event type on the page root. It checks data-action or the
// element's id to see what happened. The root is replaced on every full
// redraw, so listeners never pile up.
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
  tableState.page = 1;
  renderExpensesPage(container);
}

function wireEvents(container, root) {
  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || target.disabled) return;
    const today = toISODate();

    switch (target.dataset.action) {
      case "view":
        showDetails(container, target.dataset.id);
        break;
      case "export":
        exportCsv(root);
        break;
      case "page":
        tableState.page = Number(target.dataset.page);
        refreshTable(root);
        break;
      case "preset": {
        const from = { today, "7d": addDays(today, -6), month: startOfMonth(today) }[target.dataset.preset];
        Object.assign(range, { from, to: today });
        tableState.page = 1;
        renderExpensesPage(container);
        break;
      }
      case "reset":
        Object.assign(tableState, { search: "", showVoided: false, page: 1 });
        root.querySelector("#expense-search").value = "";
        root.querySelector("#expense-voided").checked = false;
        refreshTable(root);
        break;
    }
  });

  // Pressing Enter in any form field (or clicking Save) lands here.
  root.addEventListener("submit", (event) => {
    if (event.target.id !== "expense-form") return;
    event.preventDefault(); // stop the browser reloading the page
    saveExpense(container, root);
  });

  root.addEventListener("input", (event) => {
    switch (event.target.id) {
      case "exp-description":
        form.description = event.target.value;
        break;
      case "exp-amount":
        form.amountText = event.target.value;
        break;
      case "expense-search":
        tableState.search = event.target.value;
        tableState.page = 1;
        refreshTable(root);
        break;
    }
  });

  root.addEventListener("change", (event) => {
    const element = event.target;
    switch (element.id) {
      case "exp-category":
        form.category = element.value;
        break;
      case "exp-method":
        form.method = element.value;
        break;
      case "exp-date": {
        const today = toISODate();
        form.date = element.value && element.value <= today ? element.value : today;
        element.value = form.date;
        break;
      }
      case "range-from":
      case "range-to":
        applyRange(container, root);
        break;
      case "expense-voided":
        tableState.showVoided = element.checked;
        tableState.page = 1;
        refreshTable(root);
        break;
    }
  });
}
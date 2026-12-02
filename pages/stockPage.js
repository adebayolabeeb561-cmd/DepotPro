import { UNITS, STOCK_PAGE_SIZE, HISTORY_PAGE_SIZE } from "../config.js";
import { getProductList, paginate } from "../services/productService.js";
import { recordStockAdjustment } from "../services/stockService.js";
import {
  getInventoryRows,
  getInventorySummary,
  filterInventoryRows,
  getStockAlerts,
  getMovementList,
  filterMovements,
} from "../services/inventoryService.js";
import { createStatCard } from "../components/statCard.js";
import { createStockDonutCard, initStockDonut, destroyStockDonut } from "../components/stockDonut.js";
import { openAdjustmentForm } from "../components/stockModals.js";
import { openProductDetails } from "../components/productModals.js";
import { ICON_VIEW, ICON_EDIT } from "../components/icons.js";
import {
  formatNaira,
  formatNumber,
  formatQuantity,
  formatDisplayDate,
  formatTime,
  escapeHtml,
  toISODate,
  addDays,
  startOfMonth,
  percentChange,
  koboToNairaText,
  toCSV,
  downloadTextFile,
} from "../utils.js";

const STATUS_LABELS = { in: "In Stock", low: "Low Stock", out: "Out of Stock" };
const MOVEMENT_TYPES = [
  { value: "received", label: "Received" },
  { value: "sold", label: "Sold" },
  { value: "adjustment", label: "Adjustments" },
];

// ==========================================================
// STATE: lives outside the functions so it survives redraws
// ==========================================================
const range = { from: "", to: "" }; // the period the figures cover
const state = { tab: "all", search: "", category: "", type: "", page: 1 };

let current = {}; // data for the screen on show (loaded in renderStockPage)
let pendingMessage = null; // shown once after the NEXT full redraw

// ==========================================================
// HTML BUILDERS
// ==========================================================
const unitsLine = (byUnit, key) =>
  UNITS.map((unit) => formatQuantity(byUnit[unit]?.[key] ?? 0, unit)).join(" · ");

// A summary card showing ONE LINE PER UNIT (crates and cartons are never added).
// It uses the same CSS classes as the other stat cards.
function unitCardHtml({ title, icon, color, key, subtitle }) {
  const lines = UNITS.map(
    (unit) =>
      `<div class="stat-value stat-value--lines">${escapeHtml(formatQuantity(current.summary.byUnit[unit]?.[key] ?? 0, unit))}</div>`
  ).join("");
  return `
    <article class="stat-card stat-card--${color}">
      <div class="stat-icon"><i data-lucide="${icon}"></i></div>
      <div class="stat-body">
        <div class="stat-title">${escapeHtml(title)}</div>
        ${lines}
        <div class="stat-subtitle">${escapeHtml(subtitle)}</div>
      </div>
    </article>`;
}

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

const rangeLabel = () =>
  range.from === range.to
    ? formatDisplayDate(range.from)
    : `${formatDisplayDate(range.from)} – ${formatDisplayDate(range.to)}`;

function alertsHtml() {
  const alerts = current.alerts;
  const header = `<div class="panel-header">
      <h2 class="panel-title"><i data-lucide="bell"></i> Stock Alerts</h2>
      ${alerts.length > 5 ? `<button class="panel-link" data-action="goto-alerts">View all (${alerts.length})</button>` : ""}
    </div>`;

  if (alerts.length === 0) {
    return `<section class="panel">${header}<p class="empty-state">No alerts. Every product is above its low-stock level.</p></section>`;
  }

  const items = alerts
    .slice(0, 5)
    .map(
      (alert) => `
      <div class="alert-item">
        <span class="alert-dot alert-dot--${alert.status}"></span>
        <div>
          <strong>${escapeHtml(alert.name)}</strong>
          ${alert.status === "out" ? "is out of stock" : "is running low"}
          <div class="muted">${
            alert.status === "out"
              ? "Reorder as soon as possible"
              : `Only ${escapeHtml(formatQuantity(alert.quantity, alert.unit))} left (low at ${formatNumber(alert.reorderLevel)} or less)`
          }</div>
        </div>
      </div>`
    )
    .join("");

  return `<section class="panel">${header}<div class="alert-list">${items}</div><p class="muted alert-note">Based on stock right now.</p></section>`;
}

function tabsHtml() {
  const counts = current.summary.counts;
  const tabs = [
    { key: "all", label: `All Products (${formatNumber(current.rows.length)})` },
    { key: "low", label: `Low Stock (${formatNumber(counts.low)})` },
    { key: "out", label: `Out of Stock (${formatNumber(counts.out)})` },
    { key: "history", label: "Stock History" },
  ];
  return tabs
    .map(
      (tab) =>
        `<button class="tab ${state.tab === tab.key ? "active" : ""}" data-action="tab" data-tab="${tab.key}">${tab.label}</button>`
    )
    .join("");
}

function pageHtml() {
  const today = toISODate();
  const s = current.summary;
  const period = range.from === range.to ? "the day" : "the period";

  const cards = [
    createStatCard({
      title: "Stock Value",
      value: formatNaira(s.closingValueKobo),
      subtitle: `${unitsLine(s.byUnit, "closing")} at the end`,
      icon: "package",
      color: "blue",
      changePercent: percentChange(s.closingValueKobo, s.openingValueKobo),
    }),
    unitCardHtml({ title: "Opening Stock", icon: "archive", color: "green", key: "opening", subtitle: `At start of ${period}` }),
    unitCardHtml({ title: "Stock Received", icon: "truck", color: "purple", key: "received", subtitle: "Purchases and additions" }),
    unitCardHtml({ title: "Stock Sold", icon: "shopping-cart", color: "amber", key: "sold", subtitle: "Sales made" }),
    unitCardHtml({ title: "Closing Stock", icon: "check-circle", color: "blue", key: "closing", subtitle: `At end of ${period}` }),
  ];

  const categories = [...new Set(current.rows.map((r) => r.category))].sort();
  const categoryOptions = categories
    .map((c) => `<option value="${escapeHtml(c)}" ${c === state.category ? "selected" : ""}>${escapeHtml(c)}</option>`)
    .join("");
  const typeOptions = MOVEMENT_TYPES.map(
    (t) => `<option value="${t.value}" ${t.value === state.type ? "selected" : ""}>${t.label}</option>`
  ).join("");

  const counts = current.summary.counts;
  const donutCounts = { inStock: counts.in, lowStock: counts.low, outOfStock: counts.out };

  return `
    <div id="stock-root">
      <div class="page-header">
        <div class="page-heading">
          <div class="page-icon"><i data-lucide="package"></i></div>
          <div>
            <h1 class="page-title">Stock Management</h1>
            <p class="page-subtitle">Track and manage your inventory with ease</p>
          </div>
        </div>
        <div class="header-tools">
          <div class="range-buttons">${presetButtonsHtml()}</div>
          <label class="date-picker"><span>From</span><input type="date" id="range-from" value="${range.from}" max="${today}" /></label>
          <label class="date-picker"><span>To</span><input type="date" id="range-to" value="${range.to}" max="${today}" /></label>
        </div>
      </div>
      <p class="page-subtitle">Showing ${escapeHtml(rangeLabel())}</p>

      <div id="stock-message" hidden></div>

      <section class="stat-grid">${cards.join("")}</section>

      <div class="customers-layout">
        <section class="panel">
          <div class="tabs" id="stock-tabs"></div>
          <div class="filter-bar">
            <div class="search-field">
              <i data-lucide="search"></i>
              <input id="stock-search" type="search" placeholder="Search products..." value="${escapeHtml(state.search)}" />
            </div>
            <select id="filter-category" aria-label="Filter by category">
              <option value="">All Categories</option>${categoryOptions}
            </select>
            <select id="filter-type" aria-label="Filter by type" hidden>
              <option value="">All Types</option>${typeOptions}
            </select>
            <button class="btn btn-secondary" data-action="reset">Reset</button>
            <button class="btn btn-secondary" data-action="export">Export</button>
            <button class="btn btn-primary" data-action="adjust"><i data-lucide="plus"></i> Adjust Stock</button>
          </div>
          <div id="stock-table"></div>
          <div class="table-footer" id="stock-footer"></div>
        </section>

        <div class="sales-right">
          ${alertsHtml()}
          ${createStockDonutCard(donutCounts)}
        </div>
      </div>

      <section class="panel">
        <div class="panel-header">
          <h2 class="panel-title"><i data-lucide="clock"></i> Recent Stock Activities</h2>
          <button class="panel-link" data-action="goto-history">View all</button>
        </div>
        ${movementsTableHtml(current.movements.slice(0, 6), "No stock movements yet.")}
      </section>
    </div>`;
}

// ----- stock table (the three product tabs) -----
function rowHtml(row, number) {
  const name = escapeHtml(row.name);
  // Zeros are dimmed so the eye goes to the numbers that matter.
  const num = (n) => (n === 0 ? '<span class="muted">0</span>' : formatNumber(n));
  const status =
    row.status === "archived"
      ? '<span class="status status--off">Archived</span>'
      : `<span class="status status--${row.status}">${STATUS_LABELS[row.status]}</span>`;

  return `
    <tr>
      <td>${number}</td>
      <td>
        <div class="product-cell">
          <span class="product-avatar">${escapeHtml([...row.name][0]?.toUpperCase() ?? "?")}</span>
          <div>
            <div class="product-name">${name}</div>
            <div class="muted">${escapeHtml(row.unit)}s</div>
          </div>
        </div>
      </td>
      <td>${escapeHtml(row.category)}</td>
      <td class="num">${num(row.opening)}</td>
      <td class="num">${num(row.received)}</td>
      <td class="num">${num(row.sold)}</td>
      <td class="num">${num(row.otherOut)}</td>
      <td class="num"><strong>${formatNumber(row.closing)}</strong></td>
      <td>${status}</td>
      <td>
        <div class="row-actions">
          <button class="icon-btn icon-btn--view" data-action="view" data-id="${row.id}" aria-label="View ${name}" title="View stock details">${ICON_VIEW}</button>
          <button class="icon-btn icon-btn--edit" data-action="adjust" data-id="${row.id}" aria-label="Adjust ${name}" title="Adjust stock" ${row.isActive ? "" : "disabled"}>${ICON_EDIT}</button>
        </div>
      </td>
    </tr>`;
}

function inventoryTableHtml(pageData) {
  if (current.rows.length === 0) {
    return `<div class="empty-state empty-state--big"><p>No products yet. <a class="link" href="#/products">Add products</a> to start tracking stock.</p></div>`;
  }
  if (pageData.total === 0) {
    return `
      <div class="empty-state empty-state--big">
        <p>No products match your filters.</p>
        <button class="btn btn-secondary" data-action="reset">Reset filters</button>
      </div>`;
  }
  return `
    <div class="table-scroll">
      <table class="data-table stock-table">
        <thead>
          <tr>
            <th>#</th><th>Product</th><th>Category</th>
            <th class="num">Opening</th><th class="num">Received</th><th class="num">Sold</th>
            <th class="num" title="Damaged, missing or corrected-down stock">Damaged / Adj.</th>
            <th class="num">Closing</th><th>Status</th><th>Actions</th>
          </tr>
        </thead>
        <tbody>${pageData.items.map((r, i) => rowHtml(r, pageData.startIndex + i + 1)).join("")}</tbody>
      </table>
    </div>`;
}

// ----- movements table (Stock History tab AND Recent Stock Activities) -----
function movementsTableHtml(moves, emptyText) {
  if (moves.length === 0) return `<p class="empty-state">${escapeHtml(emptyText)}</p>`;

  const rows = moves
    .map((move) => {
      const sign = move.quantityChange > 0 ? "+" : "−";
      // Show the entry time only when it was recorded on its own date.
      const sameDay = toISODate(new Date(move.createdAt)) === move.date;
      const when = formatDisplayDate(move.date) + (sameDay ? `<div class="muted">${escapeHtml(formatTime(move.createdAt))}</div>` : "");
      return `
        <tr>
          <td>${when}</td>
          <td><span class="badge mv-${move.group}">${escapeHtml(move.label)}</span></td>
          <td>${escapeHtml(move.productName)}</td>
          <td class="num">${sign}${escapeHtml(formatQuantity(Math.abs(move.quantityChange), move.unit))}</td>
          <td>${move.reference ? escapeHtml(move.reference) : '<span class="muted">—</span>'}</td>
          <td class="muted">${escapeHtml(move.note)}</td>
        </tr>`;
    })
    .join("");

  return `
    <div class="table-scroll">
      <table class="data-table">
        <thead><tr><th>Date</th><th>Type</th><th>Product</th><th class="num">Quantity</th><th>Reference</th><th>Note</th></tr></thead>
        <tbody>${rows}</tbody>
      </table>
    </div>`;
}

function footerHtml(pageData, noun) {
  const label =
    pageData.total === 0
      ? `No ${noun} to show`
      : `Showing ${pageData.from} – ${pageData.to} of ${formatNumber(pageData.total)} ${noun}`;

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

// Redraws the parts that depend on tab, filters and paging. The search box
// and dropdowns are left alone, so typing never loses focus.
function refreshView(root) {
  const isHistory = state.tab === "history";
  root.querySelector("#filter-category").hidden = isHistory;
  root.querySelector("#filter-type").hidden = !isHistory;
  root.querySelector("#stock-search").placeholder = isHistory
    ? "Search product, reference or note..."
    : "Search products...";

  let pageData;
  if (isHistory) {
    const filtered = filterMovements(current.movements, { ...state, from: range.from, to: range.to });
    pageData = paginate(filtered, state.page, HISTORY_PAGE_SIZE);
    const empty = current.movements.length === 0
      ? "No stock movements yet."
      : "No movements match your filters for this period.";
    root.querySelector("#stock-table").innerHTML = movementsTableHtml(pageData.items, empty);
    root.querySelector("#stock-footer").innerHTML = footerHtml(pageData, "movements");
  } else {
    const filtered = filterInventoryRows(current.rows, state);
    pageData = paginate(filtered, state.page, STOCK_PAGE_SIZE);
    root.querySelector("#stock-table").innerHTML = inventoryTableHtml(pageData);
    root.querySelector("#stock-footer").innerHTML = footerHtml(pageData, "products");
  }
  state.page = pageData.page;

  root.querySelector("#stock-tabs").innerHTML = tabsHtml();
  lucide.createIcons();
}

function showMessage(root, text, isError) {
  const box = root.querySelector("#stock-message");
  box.textContent = text;
  box.className = isError ? "error-banner" : "success-banner";
  box.hidden = false;
}

export function renderStockPage(container) {
  destroyStockDonut();

  const today = toISODate();
  if (!range.from) Object.assign(range, { from: today, to: today });

  try {
    const rows = getInventoryRows(range.from, range.to);
    const products = getProductList();
    current = {
      rows,
      summary: getInventorySummary(rows),
      alerts: getStockAlerts(),
      movements: getMovementList(),
      products,
      productById: new Map(products.map((p) => [p.id, p])),
    };
  } catch (error) {
    container.innerHTML = `
      <h1 class="page-title">Stock Management</h1>
      <div class="error-banner">Could not load stock figures: ${escapeHtml(error.message)}</div>`;
    return;
  }

  container.innerHTML = pageHtml();
  const root = container.querySelector("#stock-root");
  wireEvents(container, root);
  refreshView(root);

  const counts = current.summary.counts;
  initStockDonut({ inStock: counts.in, lowStock: counts.low, outOfStock: counts.out });

  if (pendingMessage) {
    showMessage(root, pendingMessage.text, pendingMessage.error);
    pendingMessage = null;
  }
}

// ==========================================================
// ACTIONS
// ==========================================================
function openAdjust(container, root, productId = "") {
  if (current.products.length === 0) {
    showMessage(root, "Add at least one product on the Products page before adjusting stock.", true);
    return;
  }
  openAdjustmentForm({
    products: current.products,
    productId,
    onSave: (input) => {
      const move = recordStockAdjustment(input); // throws a clear message if anything is wrong
      pendingMessage = { text: `Adjustment ${move.reference} recorded.`, error: false };
      renderStockPage(container);
    },
  });
}

function exportCsv(root) {
  if (state.tab === "history") {
    const moves = filterMovements(current.movements, { ...state, from: range.from, to: range.to });
    if (moves.length === 0) return showMessage(root, "There are no movements to export.", true);
    const table = [
      ["Date", "Type", "Product", "Unit", "Quantity change", "Reference", "Note"],
      ...moves.map((m) => [m.date, m.label, m.productName, m.unit, m.quantityChange, m.reference, m.note]),
    ];
    downloadTextFile(`depotpro-stock-history-${toISODate()}.csv`, toCSV(table), "text/csv;charset=utf-8");
    return;
  }

  const rows = filterInventoryRows(current.rows, state);
  if (rows.length === 0) return showMessage(root, "There are no products to export.", true);
  const label = (r) => (r.status === "archived" ? "Archived" : STATUS_LABELS[r.status]);
  const table = [
    ["Product", "Category", "Unit", "Opening", "Received", "Sold", "Damaged / adjusted out", "Closing", "Low-stock level", "Status", "Average cost (NGN)", "Closing value (NGN)"],
    ...rows.map((r) => [
      r.name, r.category, r.unit, r.opening, r.received, r.sold, r.otherOut, r.closing, r.reorderLevel,
      label(r),
      r.avgCostKobo === null ? "" : koboToNairaText(r.avgCostKobo, true),
      koboToNairaText(r.closingValueKobo, true),
    ]),
  ];
  downloadTextFile(`depotpro-stock-${range.from}-to-${range.to}.csv`, toCSV(table), "text/csv;charset=utf-8");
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
  state.page = 1;
  renderStockPage(container);
}

function wireEvents(container, root) {
  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || target.disabled) return;
    const today = toISODate();

    switch (target.dataset.action) {
      case "adjust":
        openAdjust(container, root, target.dataset.id ?? "");
        break;
      case "view": {
        const product = current.productById.get(target.dataset.id);
        if (product) openProductDetails(product);
        else showMessage(root, "This product is archived. Its movements are in the Stock History tab.", true);
        break;
      }
      case "tab":
        state.tab = target.dataset.tab;
        state.page = 1; // a new view always starts from page 1
        refreshView(root);
        break;
      case "goto-alerts":
        state.tab = current.summary.counts.low > 0 ? "low" : "out";
        state.page = 1;
        refreshView(root);
        root.querySelector("#stock-tabs").scrollIntoView({ behavior: "smooth", block: "start" });
        break;
      case "goto-history":
        state.tab = "history";
        state.page = 1;
        refreshView(root);
        root.querySelector("#stock-tabs").scrollIntoView({ behavior: "smooth", block: "start" });
        break;
      case "page":
        state.page = Number(target.dataset.page);
        refreshView(root);
        break;
      case "preset": {
        const from = { today, "7d": addDays(today, -6), month: startOfMonth(today) }[target.dataset.preset];
        Object.assign(range, { from, to: today });
        state.page = 1;
        renderStockPage(container);
        break;
      }
      case "export":
        exportCsv(root);
        break;
      case "reset":
        Object.assign(state, { tab: "all", search: "", category: "", type: "", page: 1 });
        root.querySelector("#stock-search").value = "";
        root.querySelector("#filter-category").value = "";
        root.querySelector("#filter-type").value = "";
        refreshView(root);
        break;
    }
  });

  // Typing in the search box filters straight away.
  root.addEventListener("input", (event) => {
    if (event.target.id !== "stock-search") return;
    state.search = event.target.value;
    state.page = 1;
    refreshView(root);
  });

  root.addEventListener("change", (event) => {
    switch (event.target.id) {
      case "filter-category":
        state.category = event.target.value;
        state.page = 1;
        refreshView(root);
        break;
      case "filter-type":
        state.type = event.target.value;
        state.page = 1;
        refreshView(root);
        break;
      case "range-from":
      case "range-to":
        applyRange(container, root);
        break;
    }
  });
}
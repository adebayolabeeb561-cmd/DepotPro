import { ACCOUNTS_PAGE_SIZE, ACCOUNT_LABELS } from "../config.js";
import { paginate } from "../services/productService.js";
import {
  getAccountsOverview,
  filterLedger,
  getRecentLines,
  recordOpeningBalance,
  recordMoneyIn,
  recordMoneyOut,
  recordTransfer,
  voidAccountEntry,
} from "../services/accountService.js";
import { createStatCard } from "../components/statCard.js";
import {
  openOpeningForm,
  openMoneyForm,
  openTransferForm,
  openEntryDetails,
  openEntryVoidForm,
} from "../components/accountModals.js";
import {
  formatNaira,
  formatNumber,
  formatDisplayDate,
  formatTime,
  timeAgo,
  escapeHtml,
  toISODate,
  addDays,
  addMonths,
  startOfMonth,
  percentChange,
  koboToNairaText,
  toCSV,
  downloadTextFile,
} from "../utils.js";

// ==========================================================
// STATE: lives outside the functions so it survives redraws
// ==========================================================
const range = { from: "", to: "" }; // the period the figures cover
const tableState = { search: "", account: "", direction: "", page: 1 };

let current = {}; // data for the screen on show (loaded in renderAccountsPage)
let pendingMessage = null; // shown once after the NEXT full redraw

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

// A small trend marker for the summary panel (text arrows: nothing to load).
function trendHtml(change, higherIsBetter = true) {
  if (typeof change !== "number" || change === 0) return "";
  const up = change > 0;
  const good = up === higherIsBetter;
  return `<span class="stat-trend ${good ? "trend-good" : "trend-bad"}">${up ? "▲" : "▼"} ${Math.abs(change)}%</span>`;
}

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
        <div class="page-icon"><i data-lucide="wallet"></i></div>
        <div>
          <h1 class="page-title">Accounts</h1>
          <p class="page-subtitle">Manage your financial accounts and track transactions</p>
        </div>
      </div>
      <div class="header-tools">
        <div class="range-buttons">${buttons}</div>
        <label class="date-picker"><span>From</span><input type="date" id="range-from" value="${range.from}" max="${today}" /></label>
        <label class="date-picker"><span>To</span><input type="date" id="range-to" value="${range.to}" max="${today}" /></label>
      </div>
    </div>
    <p class="page-subtitle">Balances as at ${escapeHtml(formatDisplayDate(range.to))} · trends compare with ${escapeHtml(formatDisplayDate(addDays(range.from, -1)))}</p>
    <div id="accounts-message" hidden></div>`;
}

// Amber notes about things that make the balances less trustworthy.
function warningsHtml() {
  const o = current.overview;
  const notes = [];

  const missing = Object.keys(ACCOUNT_LABELS).filter((key) => !o.hasOpening[key]);
  if (missing.length) {
    notes.push(
      `No opening balance is set for ${missing.map((k) => ACCOUNT_LABELS[k]).join(" and ")}. ` +
        "Balances show only the money recorded in DepotPro, not money you already had. Use Opening Balance below."
    );
  }
  for (const [key, label] of Object.entries(ACCOUNT_LABELS)) {
    if (o.atEnd[key] < 0) {
      notes.push(
        `${label} is negative (${formatNaira(o.atEnd[key])}). This usually means an opening balance is missing or a payment method was recorded wrongly.`
      );
    }
  }
  if (o.assumedCount > 0) {
    notes.push(
      `${formatNumber(o.assumedCount)} ${o.assumedCount === 1 ? "entry has" : "entries have"} no payment method recorded ` +
        "(part payments on credit sales, and older records) and are counted as Cash."
    );
  }
  return notes.map((note) => `<div class="sample-banner">${escapeHtml(note)}</div>`).join("");
}

// ----- transaction table -----
function rowHtml(line) {
  const isIn = line.direction === "in";
  // Show the entry time only when it was recorded on its own date.
  const sameDay = toISODate(new Date(line.createdAt)) === line.date;
  const when =
    formatDisplayDate(line.date) +
    (sameDay ? `<div class="muted">${escapeHtml(formatTime(line.createdAt))}</div>` : "");
  const flag = line.assumed ? `<div class="muted">payment method not recorded: counted as Cash</div>` : "";

  return `
    <tr>
      <td>${when}</td>
      <td class="desc-cell">${escapeHtml(line.description)}${flag}</td>
      <td>
        <span class="badge ${isIn ? "dir-in" : "dir-out"}">${isIn ? "Money in" : "Money out"}</span>
        <div class="muted">${escapeHtml(line.kind)}</div>
      </td>
      <td>${escapeHtml(ACCOUNT_LABELS[line.account])}</td>
      <td class="num"><span class="${isIn ? "amt-in" : "amt-out"}">${isIn ? "+" : "−"}${formatNaira(line.amountKobo)}</span></td>
      <td class="num"><span class="${line.balanceKobo < 0 ? "owes" : ""}">${formatNaira(line.balanceKobo)}</span></td>
      <td><button class="btn-view" data-action="view" data-key="${escapeHtml(line.key)}">View</button></td>
    </tr>`;
}

function tableHtml(pageData) {
  if (current.overview.lines.length === 0) {
    return `<div class="empty-state empty-state--big"><p>No money movements yet. Record sales, purchases or expenses, or set your opening balances below.</p></div>`;
  }
  if (pageData.total === 0) {
    return `
      <div class="empty-state empty-state--big">
        <p>No transactions match your filters for ${escapeHtml(rangeLabel())}.</p>
        <button class="btn btn-secondary" data-action="reset">Reset filters</button>
      </div>`;
  }
  return `
    <div class="table-scroll">
      <table class="data-table accounts-table">
        <thead>
          <tr><th>Date</th><th>Description</th><th>Type</th><th>Account</th><th class="num">Amount</th><th class="num">Balance</th><th>Action</th></tr>
        </thead>
        <tbody>${pageData.items.map(rowHtml).join("")}</tbody>
      </table>
    </div>`;
}

function footerHtml(pageData) {
  const label =
    pageData.total === 0
      ? "No transactions to show"
      : `Showing ${pageData.from} – ${pageData.to} of ${formatNumber(pageData.total)} transactions`;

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

// ----- right-hand Account Summary -----
function summaryPanelHtml() {
  const o = current.overview;
  const item = (icon, color, label, valueHtml, trend) => `
    <div class="sum-item">
      <span class="activity-icon act--${color}"><i data-lucide="${icon}"></i></span>
      <div class="sum-text"><div class="muted">${label}</div><strong>${valueHtml}</strong></div>
      ${trend}
    </div>`;

  return `
    <section class="panel customer-panel">
      <div class="panel-header"><h2 class="panel-title"><i data-lucide="pie-chart"></i> Account Summary</h2></div>
      ${item("wallet", "green", "Cash account", formatNaira(o.atEnd.cash), trendHtml(percentChange(o.atEnd.cash, o.before.cash)))}
      ${item("landmark", "purple", "Bank account", formatNaira(o.atEnd.bank), trendHtml(percentChange(o.atEnd.bank, o.before.bank)))}
      ${item("users", "amber", "Accounts receivable", formatNaira(o.receivableKobo), trendHtml(percentChange(o.receivableKobo, o.receivableBeforeKobo), false))}
      ${item("truck", "blue", "Accounts payable", '<span class="muted">Not tracked</span>', "")}
      <p class="muted alert-note">
        Accounts payable isn't tracked: every purchase is treated as paid in full when recorded.
        Receivable is what customers owe you (it is not part of your Cash or Bank balance).
      </p>
    </section>`;
}

function quickActionsHtml() {
  const buttons = [
    { action: "money-in", label: "Money In", icon: "download", color: "blue" },
    { action: "money-out", label: "Money Out", icon: "upload", color: "purple" },
    { action: "transfer", label: "Transfer Funds", icon: "repeat", color: "green" },
    { action: "opening", label: "Opening Balance", icon: "landmark", color: "teal" },
  ]
    .map(
      (b) => `<button class="quick-btn quick-btn--${b.color}" data-action="${b.action}"><i data-lucide="${b.icon}"></i><span>${b.label}</span></button>`
    )
    .join("");
  // These two open pages that already do the job.
  const links = `
    <a class="quick-btn quick-btn--amber" href="#/expenses"><i data-lucide="wallet"></i><span>Record Expense</span></a>
    <a class="quick-btn quick-btn--indigo" href="#/reports"><i data-lucide="bar-chart-3"></i><span>View Reports</span></a>`;

  return `
    <section class="panel">
      <div class="panel-header"><h2 class="panel-title"><i data-lucide="zap"></i> Quick Actions</h2></div>
      <div class="quick-grid">${buttons}${links}</div>
    </section>`;
}

function recentActivityHtml() {
  const lines = getRecentLines(current.overview.lines, 5);
  const header = `<div class="panel-header"><h2 class="panel-title"><i data-lucide="clock"></i> Recent Account Activity</h2></div>`;
  if (lines.length === 0) return `<section class="panel">${header}<p class="empty-state">Nothing recorded yet.</p></section>`;

  const rows = lines
    .map((line) => {
      const isIn = line.direction === "in";
      return `
        <div class="activity-item">
          <span class="alert-dot alert-dot--${isIn ? "in" : "out"}"></span>
          <div class="activity-text">
            <div class="activity-title">${escapeHtml(line.description)}</div>
            <div class="muted">${escapeHtml(ACCOUNT_LABELS[line.account])} · ${escapeHtml(timeAgo(line.createdAt))}</div>
          </div>
          <div class="activity-amount ${isIn ? "amt-in" : "amt-out"}">${isIn ? "+" : "−"}${formatNaira(line.amountKobo)}</div>
        </div>`;
    })
    .join("");
  return `<section class="panel">${header}<div class="activity-list">${rows}</div></section>`;
}

function pageHtml() {
  const today = toISODate();
  const o = current.overview;

  // The two money cards go GREEN-for-up as usual; receivable is the opposite
  // (more money owed to you is not "better" the way more cash is).
  const cards = [
    createStatCard({ title: "Total Balance", value: formatNaira(o.totalKobo), subtitle: "Cash + Bank", icon: "trending-up", color: "blue", changePercent: percentChange(o.totalKobo, o.totalBeforeKobo) }),
    createStatCard({ title: "Cash Balance", value: formatNaira(o.atEnd.cash), subtitle: "Cash on hand", icon: "wallet", color: "green", changePercent: percentChange(o.atEnd.cash, o.before.cash) }),
    createStatCard({ title: "Bank Balance", value: formatNaira(o.atEnd.bank), subtitle: "Card and transfer receipts", icon: "landmark", color: "purple", changePercent: percentChange(o.atEnd.bank, o.before.bank) }),
    createStatCard({ title: "Outstanding Credit", value: formatNaira(o.receivableKobo), subtitle: "From customers", icon: "users", color: "amber", changePercent: percentChange(o.receivableKobo, o.receivableBeforeKobo), higherIsBetter: false }),
  ];

  const accountOptions = Object.entries(ACCOUNT_LABELS)
    .map(([key, label]) => `<option value="${key}" ${tableState.account === key ? "selected" : ""}>${label}</option>`)
    .join("");

  return `
    <div id="accounts-root">
      ${headerHtml(today)}
      ${warningsHtml()}

      <section class="stat-grid">${cards.join("")}</section>

      <div class="info-strip">
        <span>Money in during this period: <strong class="amt-in">+${formatNaira(o.inKobo)}</strong></span>
        <span>Money out: <strong class="amt-out">−${formatNaira(o.outKobo)}</strong></span>
        <span>Transfers between accounts and opening balances aren't counted as money in or out.</span>
      </div>

      <div class="customers-layout">
        <section class="panel">
          <div class="panel-header">
            <h2 class="panel-title"><i data-lucide="file-text"></i> Transaction History</h2>
            <button class="btn btn-secondary" data-action="export">Export</button>
          </div>
          <div class="filter-bar">
            <div class="search-field">
              <i data-lucide="search"></i>
              <input id="ledger-search" type="search" placeholder="Search description or reference..." value="${escapeHtml(tableState.search)}" />
            </div>
            <select id="filter-account" aria-label="Filter by account">
              <option value="">All Accounts</option>${accountOptions}
            </select>
            <select id="filter-direction" aria-label="Filter by direction">
              <option value="">Money in and out</option>
              <option value="in" ${tableState.direction === "in" ? "selected" : ""}>Money in</option>
              <option value="out" ${tableState.direction === "out" ? "selected" : ""}>Money out</option>
            </select>
            <button class="btn btn-secondary" data-action="reset">Reset</button>
          </div>
          <div id="accounts-table"></div>
          <div class="table-footer" id="accounts-footer"></div>
        </section>

        ${summaryPanelHtml()}
      </div>

      <div class="two-col">
        ${quickActionsHtml()}
        ${recentActivityHtml()}
      </div>
    </div>`;
}

// ==========================================================
// REDRAWING
// ==========================================================

// Redraws only the table and footer, so typing in the search box never loses focus.
function refreshTable(root) {
  const filtered = filterLedger(current.overview.lines, { ...tableState, from: range.from, to: range.to });
  const pageData = paginate(filtered, tableState.page, ACCOUNTS_PAGE_SIZE);
  tableState.page = pageData.page;
  root.querySelector("#accounts-table").innerHTML = tableHtml(pageData);
  root.querySelector("#accounts-footer").innerHTML = footerHtml(pageData);
}

function showMessage(root, text, isError) {
  const box = root.querySelector("#accounts-message");
  box.textContent = text;
  box.className = isError ? "error-banner" : "success-banner";
  box.hidden = false;
}

export function renderAccountsPage(container) {
  const today = toISODate();
  if (!range.from) Object.assign(range, { from: startOfMonth(today), to: today });

  try {
    current = { overview: getAccountsOverview(range.from, range.to) };
  } catch (error) {
    container.innerHTML = `
      <h1 class="page-title">Accounts</h1>
      <div class="error-banner">Could not load accounts: ${escapeHtml(error.message)}</div>`;
    return;
  }

  container.innerHTML = pageHtml();
  const root = container.querySelector("#accounts-root");
  wireEvents(container, root);
  refreshTable(root);
  lucide.createIcons();

  if (pendingMessage) {
    showMessage(root, pendingMessage.text, pendingMessage.error);
    pendingMessage = null;
  }
}

// ==========================================================
// ACTIONS
// Each form's onSave may THROW: the form then shows the message and stays open.
// ==========================================================
function done(container, text) {
  pendingMessage = { text, error: false };
  renderAccountsPage(container);
}

function openOpening(container) {
  openOpeningForm({
    defaultDate: current.overview.firstMovementDate, // a sensible date: the first transaction
    onSave: (input) => {
      const entry = recordOpeningBalance(input);
      done(container, `Opening balance ${entry.entryNo} saved: ${formatNaira(entry.amountKobo)} in ${ACCOUNT_LABELS[entry.account]}.`);
    },
  });
}

function openMoney(container, direction) {
  openMoneyForm({
    direction,
    onSave: (input) => {
      const entry = direction === "in" ? recordMoneyIn(input) : recordMoneyOut(input);
      done(container, `${entry.entryNo} recorded: ${formatNaira(entry.amountKobo)}.`);
    },
  });
}

function openTransfer(container) {
  openTransferForm({
    balances: current.overview.atEnd,
    onSave: (input) => {
      const entry = recordTransfer(input);
      done(container, `Transfer ${entry.entryNo} recorded: ${formatNaira(entry.amountKobo)} from ${ACCOUNT_LABELS[entry.fromAccount]} to ${ACCOUNT_LABELS[entry.toAccount]}.`);
    },
  });
}

function showDetails(container, key) {
  const line = current.overview.lines.find((l) => l.key === key);
  if (!line) return;
  openEntryDetails(line, {
    onVoid: () =>
      openEntryVoidForm(line, (reason) => {
        voidAccountEntry(line.manualId, reason); // throws if not allowed: the form shows why
        done(container, `${line.reference || "Entry"} voided.`);
      }),
  });
}

function exportCsv(root) {
  const lines = filterLedger(current.overview.lines, { ...tableState, from: range.from, to: range.to });
  if (lines.length === 0) return showMessage(root, "There are no transactions to export.", true);

  const table = [["Date", "Reference", "Description", "Type", "Account", "Money in (NGN)", "Money out (NGN)", "Balance after (NGN)"]];
  for (const line of lines) {
    table.push([
      line.date,
      line.reference,
      line.description,
      line.kind,
      ACCOUNT_LABELS[line.account],
      line.direction === "in" ? koboToNairaText(line.amountKobo, true) : "",
      line.direction === "out" ? koboToNairaText(line.amountKobo, true) : "",
      koboToNairaText(line.balanceKobo, true),
    ]);
  }
  downloadTextFile(`depotpro-accounts-${range.from}-to-${range.to}.csv`, toCSV(table), "text/csv;charset=utf-8");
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
  renderAccountsPage(container);
}

function wireEvents(container, root) {
  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || target.disabled) return;

    switch (target.dataset.action) {
      case "money-in":
        openMoney(container, "in");
        break;
      case "money-out":
        openMoney(container, "out");
        break;
      case "transfer":
        openTransfer(container);
        break;
      case "opening":
        openOpening(container);
        break;
      case "view":
        showDetails(container, target.dataset.key);
        break;
      case "page":
        tableState.page = Number(target.dataset.page);
        refreshTable(root);
        break;
      case "preset": {
        const preset = presets(toISODate()).find((p) => p.key === target.dataset.preset);
        Object.assign(range, { from: preset.from, to: preset.to });
        tableState.page = 1;
        renderAccountsPage(container);
        break;
      }
      case "export":
        exportCsv(root);
        break;
      case "reset":
        Object.assign(tableState, { search: "", account: "", direction: "", page: 1 });
        root.querySelector("#ledger-search").value = "";
        root.querySelector("#filter-account").value = "";
        root.querySelector("#filter-direction").value = "";
        refreshTable(root);
        break;
    }
  });

  // Typing in the search box filters straight away.
  root.addEventListener("input", (event) => {
    if (event.target.id !== "ledger-search") return;
    tableState.search = event.target.value;
    tableState.page = 1;
    refreshTable(root);
  });

  root.addEventListener("change", (event) => {
    switch (event.target.id) {
      case "filter-account":
        tableState.account = event.target.value;
        tableState.page = 1;
        refreshTable(root);
        break;
      case "filter-direction":
        tableState.direction = event.target.value;
        tableState.page = 1;
        refreshTable(root);
        break;
      case "range-from":
      case "range-to":
        applyRange(container, root);
        break;
    }
  });
}
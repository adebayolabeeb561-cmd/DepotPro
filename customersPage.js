import { CUSTOMERS_PAGE_SIZE, CUSTOMER_TYPE_LABELS } from "../config.js";
import { paginate } from "../services/productService.js";
import {
  getCustomerList,
  getCustomerSummary,
  getWalkInTotals,
  getTabCounts,
  filterCustomers,
  getCustomerProfile,
  addCustomer,
  updateCustomer,
  setCustomerActive,
  deleteCustomer,
} from "../services/customerService.js";
import { recordCustomerPayment, voidCustomerPayment } from "../services/financeService.js";
import { createStatCard } from "../components/statCard.js";
import { ICON_VIEW, ICON_EDIT, ICON_DELETE, ICON_RESTORE } from "../components/icons.js";
import {
  openCustomerEditor,
  openPaymentForm,
  openCustomerProfile,
  openPaymentVoidForm,
} from "../components/customerModals.js";
import { formatNaira, formatNumber, formatDisplayDate, escapeHtml } from "../utils.js";

const TABS = [
  { key: "all", label: "All Customers" },
  { key: "active", label: "Active" },
  { key: "inactive", label: "Inactive" },
  { key: "vip", label: "VIP Customers" },
  { key: "owing", label: "Owing" },
];

// What the person has chosen to see. Kept outside the functions so it
// survives redraws.
const tableState = { search: "", tab: "all", type: "", page: 1 };
let selectedId = null; // the customer shown in the Customer Details panel

let current = { list: [], summary: null, walkIn: null };
let pendingMessage = null; // shown once after the NEXT full redraw

// "Mama Stores" -> "MS". Skips symbols, so "(Demo)" can't produce "(".
function initials(name) {
  return (
    name
      .split(/\s+/)
      .map((word) => [...word].find((ch) => /\p{L}|\p{N}/u.test(ch)))
      .filter(Boolean)
      .slice(0, 2)
      .join("")
      .toUpperCase() || "?"
  );
}

// ==========================================================
// HTML BUILDERS
// ==========================================================
function tabsHtml() {
  const counts = getTabCounts(current.list);
  return TABS.map(
    (tab) => `
      <button class="tab ${tableState.tab === tab.key ? "active" : ""}" data-action="tab" data-tab="${tab.key}">
        ${tab.label} (${formatNumber(counts[tab.key])})
      </button>`
  ).join("");
}

function typeBadge(customer) {
  return `<span class="badge type-${customer.type}">${escapeHtml(CUSTOMER_TYPE_LABELS[customer.type] ?? customer.type)}</span>`;
}

function statusBadge(customer) {
  return customer.isActive
    ? '<span class="status status--in">Active</span>'
    : '<span class="status status--off">Inactive</span>';
}

function rowHtml(customer, number) {
  const name = escapeHtml(customer.name);

  // The third button depends on the situation: inactive customers can be
  // reactivated, active ones can be deleted (never used) or made inactive.
  const third = customer.isActive
    ? `<button class="icon-btn icon-btn--delete" data-action="delete" data-id="${customer.id}" aria-label="Delete or deactivate ${name}" title="Delete or make inactive">${ICON_DELETE}</button>`
    : `<button class="icon-btn icon-btn--view" data-action="reactivate" data-id="${customer.id}" aria-label="Reactivate ${name}" title="Reactivate">${ICON_RESTORE}</button>`;

  return `
    <tr data-id="${customer.id}" class="${customer.id === selectedId ? "row-selected" : ""}">
      <td>${number}</td>
      <td>
        <div class="product-cell">
          <span class="avatar-circle avatar-circle--sm">${escapeHtml(initials(customer.name))}</span>
          <span class="product-name">${name}</span>
        </div>
      </td>
      <td>${customer.phone ? escapeHtml(customer.phone) : '<span class="muted">N/A</span>'}</td>
      <td>${typeBadge(customer)}</td>
      <td class="num">${formatNaira(customer.totalKobo)}</td>
      <td class="num">${customer.balanceKobo > 0 ? `<span class="owes">${formatNaira(customer.balanceKobo)}</span>` : '<span class="muted">—</span>'}</td>
      <td>${customer.lastSaleDate ? formatDisplayDate(customer.lastSaleDate) : '<span class="muted">—</span>'}</td>
      <td>${statusBadge(customer)}</td>
      <td>
        <div class="row-actions">
          <button class="icon-btn icon-btn--view" data-action="view" data-id="${customer.id}" aria-label="View ${name}" title="View profile">${ICON_VIEW}</button>
          <button class="icon-btn icon-btn--edit" data-action="edit" data-id="${customer.id}" aria-label="Edit ${name}" title="Edit">${ICON_EDIT}</button>
          ${third}
        </div>
      </td>
    </tr>`;
}

function tableHtml(pageData) {
  if (current.list.length === 0) {
    return `
      <div class="empty-state empty-state--big">
        <p>No customers yet. Add your first customer to start tracking what they buy and owe.</p>
        <button class="btn btn-primary" data-action="add">Add Customer</button>
      </div>`;
  }
  if (pageData.total === 0) {
    return `
      <div class="empty-state empty-state--big">
        <p>No customers match your filters.</p>
        <button class="btn btn-secondary" data-action="reset">Reset filters</button>
      </div>`;
  }
  return `
    <div class="table-scroll">
      <table class="data-table customers-table">
        <thead>
          <tr>
            <th>#</th><th>Customer</th><th>Phone</th><th>Type</th>
            <th class="num">Total Purchases</th><th class="num">Owes</th>
            <th>Last Purchase</th><th>Status</th><th>Actions</th>
          </tr>
        </thead>
        <tbody>${pageData.items.map((c, i) => rowHtml(c, pageData.startIndex + i + 1)).join("")}</tbody>
      </table>
    </div>`;
}

function footerHtml(pageData) {
  const label =
    pageData.total === 0
      ? "No customers to show"
      : `Showing ${pageData.from} – ${pageData.to} of ${formatNumber(pageData.total)} customers`;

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

// The right-hand "Customer Details" panel.
function detailsHtml(customer) {
  if (!customer) {
    return `
      <section class="panel customer-panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="user"></i> Customer Details</h2></div>
        <p class="empty-state">Select a customer to see their details.</p>
      </section>`;
  }

  const row = (label, value) => `<div class="kv"><span>${label}</span><strong>${value}</strong></div>`;
  const canPay = customer.isActive && customer.balanceKobo > 0;

  return `
    <section class="panel customer-panel">
      <div class="panel-header"><h2 class="panel-title"><i data-lucide="user"></i> Customer Details</h2></div>
      <div class="profile-head">
        <div class="avatar-circle avatar-circle--lg">${escapeHtml(initials(customer.name))}</div>
        <h3>${escapeHtml(customer.name)}</h3>
        <div>${typeBadge(customer)} ${statusBadge(customer)}</div>
      </div>
      ${row("Phone", customer.phone ? escapeHtml(customer.phone) : "N/A")}
      ${row("Customer since", formatDisplayDate(customer.sinceDate))}
      ${row("Total purchases", formatNaira(customer.totalKobo))}
      ${row("Last purchase", customer.lastSaleDate ? formatDisplayDate(customer.lastSaleDate) : "—")}
      ${row("Balance owed", customer.balanceKobo > 0 ? `<span class="owes">${formatNaira(customer.balanceKobo)}</span>` : "₦0")}
      <div class="notes-block">
        <span class="muted">Notes</span>
        <p>${customer.notes ? escapeHtml(customer.notes) : '<span class="muted">No notes.</span>'}</p>
      </div>
      <div class="panel-actions">
        ${canPay ? `<button class="btn btn-primary" data-action="panel-pay">Record Payment</button>` : ""}
        <button class="btn ${canPay ? "btn-secondary" : "btn-primary"}" data-action="panel-view">View Profile</button>
        <button class="btn btn-secondary" data-action="panel-edit">Edit Customer</button>
      </div>
    </section>`;
}

function pageHtml() {
  const s = current.summary;
  const w = current.walkIn;

  const cards = [
    createStatCard({ title: "Total Customers", value: formatNumber(s.registered), subtitle: `Active customers: ${formatNumber(s.active)}`, icon: "users", color: "blue" }),
    createStatCard({ title: "Total Purchases", value: formatNaira(s.totalKobo), subtitle: "From registered customers", icon: "shopping-cart", color: "green" }),
    createStatCard({
      title: "Top Customer",
      value: s.top ? s.top.name : "None yet",
      subtitle: s.top ? `${formatNumber(s.top.saleCount)} purchases` : "No purchases recorded",
      icon: "star",
      color: "purple",
    }),
    createStatCard({ title: "Average Purchase", value: formatNaira(s.averageKobo), subtitle: "Per buying customer", icon: "bar-chart-3", color: "amber" }),
  ];

  const typeOptions = ["regular", "vip"]
    .map((type) => `<option value="${type}" ${tableState.type === type ? "selected" : ""}>${CUSTOMER_TYPE_LABELS[type]}</option>`)
    .join("");

  return `
    <div id="customers-root">
      <div class="page-header">
        <div class="page-heading">
          <div class="page-icon"><i data-lucide="users"></i></div>
          <div>
            <h1 class="page-title">Customers</h1>
            <p class="page-subtitle">Manage your customers and track their purchases</p>
          </div>
        </div>
      </div>

      <div id="customers-message" hidden></div>

      <section class="stat-grid">${cards.join("")}</section>

      <div class="info-strip">
        <span>Outstanding debts: <strong>${formatNaira(s.owingKobo)}</strong> from ${formatNumber(s.owingCount)} ${s.owingCount === 1 ? "customer" : "customers"}</span>
        <span>Walk-in sales (no customer chosen, not tracked per customer): ${formatNumber(w.count)} ${w.count === 1 ? "sale" : "sales"} · ${formatNaira(w.totalKobo)}</span>
      </div>

      <div class="customers-layout">
        <section class="panel">
          <div class="tabs" id="customers-tabs"></div>

          <div class="filter-bar">
            <div class="search-field">
              <i data-lucide="search"></i>
              <input id="customer-search" type="search" placeholder="Search name or phone..." value="${escapeHtml(tableState.search)}" />
            </div>
            <select id="filter-type" aria-label="Filter by type">
              <option value="">All Types</option>${typeOptions}
            </select>
            <button class="btn btn-secondary" data-action="reset">Reset</button>
            <button class="btn btn-primary" data-action="add"><i data-lucide="plus"></i> Add Customer</button>
          </div>

          <div id="customers-table"></div>
          <div class="table-footer" id="customers-footer"></div>
        </section>

        <div id="customer-details"></div>
      </div>
    </div>`;
}

// ==========================================================
// REDRAWING
// ==========================================================

// Redraws the parts that depend on filters, paging and selection. The search
// box and dropdown are left alone, so typing never loses focus.
function refreshView(root) {
  const filtered = filterCustomers(current.list, tableState);
  const pageData = paginate(filtered, tableState.page, CUSTOMERS_PAGE_SIZE);
  tableState.page = pageData.page;

  // Keep the selected customer if they still exist; otherwise pick the first.
  if (!current.list.some((c) => c.id === selectedId)) {
    selectedId = filtered[0]?.id ?? current.list[0]?.id ?? null;
  }

  root.querySelector("#customers-tabs").innerHTML = tabsHtml();
  root.querySelector("#customers-table").innerHTML = tableHtml(pageData);
  root.querySelector("#customers-footer").innerHTML = footerHtml(pageData);
  root.querySelector("#customer-details").innerHTML = detailsHtml(current.list.find((c) => c.id === selectedId));
  lucide.createIcons();
}

function showMessage(root, text, isError) {
  const box = root.querySelector("#customers-message");
  box.textContent = text;
  box.className = isError ? "error-banner" : "success-banner";
  box.hidden = false;
}

export function renderCustomersPage(container) {
  try {
    const list = getCustomerList();
    current = { list, summary: getCustomerSummary(list), walkIn: getWalkInTotals() };
  } catch (error) {
    container.innerHTML = `
      <h1 class="page-title">Customers</h1>
      <div class="error-banner">Could not load customers: ${escapeHtml(error.message)}</div>`;
    return;
  }

  container.innerHTML = pageHtml();
  const root = container.querySelector("#customers-root");
  wireEvents(container, root);
  refreshView(root);

  if (pendingMessage) {
    showMessage(root, pendingMessage.text, pendingMessage.error);
    pendingMessage = null;
  }
}

// ==========================================================
// ACTIONS
// ==========================================================
function openEditor(container, customer = null) {
  openCustomerEditor({
    customer,
    onSave: (input) => {
      // If this throws, the form shows the message and stays open.
      if (customer) {
        updateCustomer(customer.id, input);
        selectedId = customer.id;
      } else {
        selectedId = addCustomer(input).id;
      }
      pendingMessage = { text: customer ? "Customer updated." : "Customer added.", error: false };
      renderCustomersPage(container);
    },
  });
}

function openPayment(container, customer) {
  openPaymentForm({
    customer,
    onSave: (input) => {
      recordCustomerPayment({ customerId: customer.id, ...input }); // throws if it can't be recorded
      selectedId = customer.id;
      pendingMessage = { text: `Payment of ${formatNaira(input.amountKobo)} recorded for ${customer.name}.`, error: false };
      renderCustomersPage(container);
    },
  });
}

function openProfile(container, root, customerId) {
  const customer = current.list.find((c) => c.id === customerId);
  if (!customer) return;
  selectedId = customerId;

  openCustomerProfile(customer, getCustomerProfile(customerId), {
    onEdit: () => openEditor(container, customer),
    onPay: () => openPayment(container, customer),
    onToggleActive: () => toggleActive(container, root, customer),
    onVoidPayment: (payment) =>
      openPaymentVoidForm(payment, customer.name, (reason) => {
        voidCustomerPayment(payment.id, reason); // throws if not allowed: the form shows why
        pendingMessage = { text: "Payment voided. The amount was added back to the customer's balance.", error: false };
        renderCustomersPage(container);
      }),
  });
}

function toggleActive(container, root, customer) {
  const makeActive = !customer.isActive;
  const question = makeActive
    ? `Reactivate "${customer.name}"? They will appear in the Sales dropdown again.`
    : `Make "${customer.name}" inactive? They will no longer appear in the Sales dropdown, but their history is kept.`;
  if (!confirm(question)) return;
  try {
    setCustomerActive(customer.id, makeActive); // throws if the customer still owes money
    pendingMessage = { text: `${customer.name} is now ${makeActive ? "active" : "inactive"}.`, error: false };
    renderCustomersPage(container);
  } catch (error) {
    showMessage(root, error.message, true);
  }
}

function handleDelete(container, root, customer) {
  try {
    if (customer.hasHistory) {
      if (!confirm(`"${customer.name}" has sales or payment history, so they can't be deleted.\n\nMake them inactive instead? Their history stays in your reports.`)) return;
      setCustomerActive(customer.id, false); // throws if they still owe money
      pendingMessage = { text: `${customer.name} is now inactive.`, error: false };
    } else {
      if (!confirm(`Delete "${customer.name}"? This cannot be undone.`)) return;
      deleteCustomer(customer.id);
      pendingMessage = { text: `"${customer.name}" was deleted.`, error: false };
    }
    renderCustomersPage(container);
  } catch (error) {
    showMessage(root, error.message, true);
  }
}

// ==========================================================
// EVENTS
// ONE click listener on the page root catches every click and checks
// data-action to see what it was. The root is replaced on each full redraw,
// so listeners never pile up.
// ==========================================================
function wireEvents(container, root) {
  const find = (id) => current.list.find((c) => c.id === id);
  const selected = () => find(selectedId);

  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");

    // A click on a table row (not on one of its buttons) selects that customer.
    if (!target) {
      const row = event.target.closest("tr[data-id]");
      if (row) {
        selectedId = row.dataset.id;
        refreshView(root);
      }
      return;
    }
    if (target.disabled) return;

    switch (target.dataset.action) {
      case "add":
        openEditor(container);
        break;
      case "view":
        openProfile(container, root, target.dataset.id);
        break;
      case "edit":
        openEditor(container, find(target.dataset.id));
        break;
      case "delete":
        handleDelete(container, root, find(target.dataset.id));
        break;
      case "reactivate":
        toggleActive(container, root, find(target.dataset.id));
        break;
      case "panel-view":
        openProfile(container, root, selectedId);
        break;
      case "panel-edit":
        if (selected()) openEditor(container, selected());
        break;
      case "panel-pay":
        if (selected()) openPayment(container, selected());
        break;
      case "tab":
        tableState.tab = target.dataset.tab;
        tableState.page = 1; // a new filter always starts from page 1
        refreshView(root);
        break;
      case "page":
        tableState.page = Number(target.dataset.page);
        refreshView(root);
        break;
      case "reset":
        Object.assign(tableState, { search: "", tab: "all", type: "", page: 1 });
        root.querySelector("#customer-search").value = "";
        root.querySelector("#filter-type").value = "";
        refreshView(root);
        break;
    }
  });

  // Typing in the search box filters straight away.
  root.querySelector("#customer-search").addEventListener("input", (event) => {
    tableState.search = event.target.value;
    tableState.page = 1;
    refreshView(root);
  });
  root.querySelector("#filter-type").addEventListener("change", (event) => {
    tableState.type = event.target.value;
    tableState.page = 1;
    refreshView(root);
  });
}
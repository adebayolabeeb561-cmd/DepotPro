import { PURCHASE_PAYMENT_METHODS, PAYMENT_LABELS, PURCHASES_PAGE_SIZE } from "../config.js";
import { getProductList, paginate } from "../services/productService.js";
import { recordPurchase } from "../services/stockService.js";
import { getSuppliers, addSupplier, syncSuppliersFromPurchases } from "../services/supplierService.js";
import {
  getPurchaseList,
  getPurchaseSummary,
  getTopSuppliers,
  getLastPurchaseCosts,
  filterPurchases,
  voidPurchase,
} from "../services/purchaseService.js";
import { createStatCard } from "../components/statCard.js";
import { createPurchasesChartCard, initPurchasesChart, destroyPurchasesChart } from "../components/purchasesChart.js";
import { createTopSuppliersCard } from "../components/topSuppliers.js";
import { openSupplierForm, openPurchaseDetails, openPurchaseVoidForm } from "../components/purchaseModals.js";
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
  parseNairaToKobo,
  toCSV,
  downloadTextFile,
  koboToNairaText,
} from "../utils.js";

// ==========================================================
// STATE: lives outside the functions so it survives redraws
// ==========================================================
const range = { from: "", to: "" }; // dates the cards, top suppliers and table cover
const tableState = { search: "", showVoided: false, page: 1 };

// The purchase being built. Quantity and cost are kept as the TEXT the person
// typed, so half-typed values like "48." aren't "corrected" while typing.
const cart = { supplierId: "", date: "", paymentMethod: "cash", reference: "", notes: "", lines: [] };

let current = {}; // data for the screen on show (loaded in renderPurchasesPage)
let pendingMessage = null; // shown once after the NEXT full redraw
let pendingDetailsId = null; // purchase to show after the NEXT redraw

const parseQty = (text) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : 0);
const parseCost = (text) => parseNairaToKobo(text) ?? 0;

// ==========================================================
// HTML BUILDERS
// ==========================================================
function supplierOptionsHtml() {
  const options = current.suppliers
    .map(
      (supplier) =>
        `<option value="${supplier.id}" ${supplier.id === cart.supplierId ? "selected" : ""}>${escapeHtml(supplier.name)}</option>`
    )
    .join("");
  return `<option value="">Select supplier…</option>${options}`;
}

function newPurchaseHtml() {
  const today = toISODate();
  const noProducts = current.products.length === 0;
  const paymentOptions = PURCHASE_PAYMENT_METHODS.map(
    (method) =>
      `<option value="${method}" ${method === cart.paymentMethod ? "selected" : ""}>${PAYMENT_LABELS[method]}</option>`
  ).join("");

  return `
    <section class="panel sale-form">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="shopping-cart"></i> New Purchase</h2>
      </div>
      <div class="error-banner" id="purchase-error" hidden></div>
      ${noProducts ? `<p class="empty-state">There are no products yet. <a class="link" href="#/products">Add products</a> first.</p>` : ""}

      <div class="sale-top">
        <div class="field">
          <label for="cart-supplier">Supplier *</label>
          <div class="select-row">
            <select id="cart-supplier">${supplierOptionsHtml()}</select>
            <button type="button" class="btn btn-secondary" data-action="new-supplier">+ New</button>
          </div>
        </div>
        <div class="field">
          <label for="cart-date">Purchase date *</label>
          <input id="cart-date" type="date" value="${cart.date}" max="${today}" />
        </div>
      </div>

      <div class="field search-wrap">
        <label for="product-search">Add product</label>
        <input id="product-search" type="search" autocomplete="off"
               placeholder="Type a product name, then press Enter or click it..." ${noProducts ? "disabled" : ""} />
        <div class="search-results" id="search-results" hidden></div>
      </div>

      <div class="cart">
        <div class="cart-head">
          <span>Product</span><span>Cost (₦)</span><span>Qty</span><span class="num">Total</span><span></span>
        </div>
        <div id="cart-lines"></div>
        <p class="cart-empty" id="cart-empty">No products added yet. Search above to start a purchase.</p>
      </div>

      <div class="sale-top">
        <div class="field">
          <label for="cart-reference">Supplier invoice no. (optional)</label>
          <input id="cart-reference" maxlength="40" value="${escapeHtml(cart.reference)}" placeholder="e.g. INV-2041" />
        </div>
        <div class="field">
          <label for="cart-notes">Notes (optional)</label>
          <input id="cart-notes" maxlength="200" value="${escapeHtml(cart.notes)}" placeholder="Enter any notes..." />
        </div>
      </div>

      <div class="sale-footer">
        <div class="field">
          <label for="cart-payment">Payment method</label>
          <select id="cart-payment">${paymentOptions}</select>
        </div>
        <div class="total-box">
          <span>Total amount</span>
          <strong id="cart-total">₦0</strong>
        </div>
      </div>

      <button type="button" class="btn btn-primary btn-block" data-action="complete-purchase" disabled>Record Purchase</button>
      <button type="button" class="link-btn" data-action="clear-cart">Reset</button>
    </section>`;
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

function pageHtml() {
  const today = toISODate();
  const s = current.summary;

  const cards = [
    createStatCard({ title: "Total Purchases", value: formatNaira(s.range.totalKobo), subtitle: `${formatNumber(s.range.count)} purchases`, icon: "shopping-cart", color: "blue", changePercent: s.range.totalChange }),
    createStatCard({ title: "Today's Purchases", value: formatNaira(s.today.totalKobo), subtitle: `${formatNumber(s.today.count)} purchases`, icon: "truck", color: "green", changePercent: s.today.change }),
    createStatCard({ title: "Total Suppliers", value: formatNumber(current.suppliers.length), subtitle: "Registered suppliers", icon: "users", color: "purple" }),
    createStatCard({ title: "Average Purchase", value: formatNaira(s.range.averageKobo), subtitle: "Per transaction", icon: "package", color: "amber", changePercent: s.range.averageChange }),
  ];

  return `
    <div id="purchases-root">
      <div class="page-header">
        <div class="page-heading">
          <div class="page-icon"><i data-lucide="package"></i></div>
          <div>
            <h1 class="page-title">Purchases Management</h1>
            <p class="page-subtitle">Record and manage your purchases and suppliers</p>
          </div>
        </div>
        <div class="header-tools">
          <div class="range-buttons">${presetButtonsHtml()}</div>
          <label class="date-picker"><span>From</span><input type="date" id="range-from" value="${range.from}" max="${today}" /></label>
          <label class="date-picker"><span>To</span><input type="date" id="range-to" value="${range.to}" max="${today}" /></label>
        </div>
      </div>
      <p class="page-subtitle">Showing ${escapeHtml(rangeLabel())}</p>

      <div id="purchases-message" hidden></div>

      <section class="stat-grid">${cards.join("")}</section>

      <div class="sales-layout">
        ${newPurchaseHtml()}
        <div class="sales-right">
          ${createPurchasesChartCard()}
          ${createTopSuppliersCard(current.topSuppliers)}
        </div>
      </div>

      <section class="panel">
        <div class="panel-header">
          <h2 class="panel-title"><i data-lucide="file-text"></i> Recent Purchases</h2>
          <button class="btn btn-secondary" data-action="export">Export Purchases</button>
        </div>
        <div class="filter-bar">
          <div class="search-field">
            <i data-lucide="search"></i>
            <input id="purchase-search" type="search" placeholder="Search number, supplier or product..." value="${escapeHtml(tableState.search)}" />
          </div>
          <label class="check-label"><input type="checkbox" id="purchase-voided" ${tableState.showVoided ? "checked" : ""} /> Show voided</label>
          <button class="btn btn-secondary" data-action="reset">Reset</button>
        </div>
        <div id="purchases-table"></div>
        <div class="table-footer" id="purchases-footer"></div>
      </section>
    </div>`;
}

// ----- purchases table -----
function rowHtml(purchase) {
  const first = purchase.lines[0];
  const extra = purchase.lines.length - 1;
  const products =
    `${escapeHtml(first.productName)} × ${escapeHtml(formatQuantity(first.quantity, first.unit))}` +
    (extra > 0 ? ` <span class="muted">+${extra} more</span>` : "");

  // Show the entry time only when the purchase was recorded on its own date.
  const sameDay = toISODate(new Date(purchase.createdAt)) === purchase.date;
  const when = `${formatDisplayDate(purchase.date)}${sameDay ? `<div class="muted">${escapeHtml(formatTime(purchase.createdAt))}</div>` : ""}`;

  const payment = purchase.paymentMethod
    ? `<span class="badge pay-${purchase.paymentMethod}">${escapeHtml(PAYMENT_LABELS[purchase.paymentMethod] ?? purchase.paymentMethod)}</span>`
    : '<span class="muted">—</span>';
  const voidedTag = purchase.voided ? ' <span class="status status--out">Voided</span>' : "";

  return `
    <tr class="${purchase.voided ? "row-voided" : ""}">
      <td>${when}</td>
      <td>${purchase.purchaseNo ? escapeHtml(purchase.purchaseNo) : '<span class="muted">—</span>'}</td>
      <td>${escapeHtml(purchase.supplierName)}</td>
      <td>${products}</td>
      <td class="num">${formatNaira(purchase.totalKobo)}</td>
      <td>${payment}${voidedTag}</td>
      <td><button class="btn-view" data-action="view" data-id="${purchase.id}">View</button></td>
    </tr>`;
}

function tableHtml(pageData) {
  if (current.list.length === 0) {
    return `<div class="empty-state empty-state--big"><p>No purchases yet. Use the New Purchase panel to record the first one.</p></div>`;
  }
  if (pageData.total === 0) {
    return `
      <div class="empty-state empty-state--big">
        <p>No purchases match your filters for ${escapeHtml(rangeLabel())}.</p>
        <button class="btn btn-secondary" data-action="reset">Reset filters</button>
      </div>`;
  }
  return `
    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr><th>Date</th><th>Purchase No.</th><th>Supplier</th><th>Products</th><th class="num">Total</th><th>Payment</th><th>Action</th></tr>
        </thead>
        <tbody>${pageData.items.map(rowHtml).join("")}</tbody>
      </table>
    </div>`;
}

function footerHtml(pageData) {
  const label =
    pageData.total === 0
      ? "No purchases to show"
      : `Showing ${pageData.from} – ${pageData.to} of ${formatNumber(pageData.total)} purchases`;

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
// THE CART (the purchase being built)
// ==========================================================

// Pairs every cart line with its product and the numbers parsed from the text.
function cartDetails() {
  return cart.lines.map((line) => {
    const product = current.productById.get(line.productId);
    const quantity = parseQty(line.quantityText);
    const costKobo = parseCost(line.costText);
    return { line, product, quantity, costKobo, totalKobo: quantity * costKobo };
  });
}

function cartLineHtml({ line, product }) {
  const name = escapeHtml(product.name);

  // Hints only: the cost is NEVER filled in for you.
  const hints = [];
  const last = current.lastCosts.get(product.id);
  if (last) hints.push(`Last cost ${formatNaira(last)}`);
  if (product.avgCostKobo) hints.push(`average ${formatNaira(product.avgCostKobo)}`);
  hints.push(`selling ${formatNaira(product.sellingPriceKobo)}`);

  return `
    <div class="cart-line" data-id="${product.id}">
      <div class="cart-name">
        <strong>${name}</strong>
        <span class="field-hint">${escapeHtml(hints.join(" · "))}</span>
      </div>
      <input class="cart-cost" inputmode="decimal" value="${escapeHtml(line.costText)}" placeholder="0" aria-label="Cost per ${escapeHtml(product.unit)} in naira" />
      <div class="stepper">
        <button type="button" data-action="qty-dec" aria-label="Decrease quantity">−</button>
        <input class="cart-qty" inputmode="numeric" value="${escapeHtml(line.quantityText)}" aria-label="Quantity" />
        <button type="button" data-action="qty-inc" aria-label="Increase quantity">+</button>
      </div>
      <div class="cart-total">₦0</div>
      <button type="button" class="line-x" data-action="line-remove" aria-label="Remove ${name}">✕</button>
      <div class="cart-warn field-hint"></div>
    </div>`;
}

// Rebuilds the product rows (when a row is added or removed).
function renderCartLines(root) {
  root.querySelector("#cart-lines").innerHTML = cartDetails().map(cartLineHtml).join("");
  updateCartTotals(root);
}

// Updates ONLY the numbers and warnings (not the inputs), so typing never loses focus.
function updateCartTotals(root) {
  const details = cartDetails();
  let total = 0;

  root.querySelectorAll(".cart-line").forEach((element) => {
    const detail = details.find((d) => d.product.id === element.dataset.id);
    if (!detail) return;

    element.querySelector(".cart-total").textContent = formatNaira(detail.totalKobo);
    total += detail.totalKobo;

    // Warn (but don't block) when the cost is at or above the selling price.
    const losing = detail.costKobo > 0 && detail.costKobo >= detail.product.sellingPriceKobo;
    element.querySelector(".cart-warn").textContent = losing
      ? "Cost is at or above the selling price: every sale would make no profit or a loss."
      : "";
  });

  root.querySelector("#cart-total").textContent = formatNaira(total);
  root.querySelector("#cart-empty").hidden = cart.lines.length > 0;
  root.querySelector('[data-action="complete-purchase"]').disabled = cart.lines.length === 0;
}

// ----- product search -----
function renderSearchResults(root) {
  const query = root.querySelector("#product-search").value.trim().toLowerCase();
  const box = root.querySelector("#search-results");
  if (!query) {
    box.hidden = true;
    box.innerHTML = "";
    return;
  }

  const matches = current.products
    .filter((p) => `${p.name} ${p.category} ${p.brand}`.toLowerCase().includes(query))
    .slice(0, 8);

  box.innerHTML = matches.length
    ? matches
        .map(
          (product) => `
            <button type="button" class="result-btn" data-action="pick-product" data-id="${product.id}">
              <span>${escapeHtml(product.name)}</span>
              <span class="muted">${escapeHtml(formatQuantity(product.quantity, product.unit))} in stock · ${formatNaira(product.sellingPriceKobo)}</span>
            </button>`
        )
        .join("")
    : `<div class="search-empty">No product matches "${escapeHtml(query)}".</div>`;
  box.hidden = false;
}

function addToCart(root, productId) {
  const product = current.productById.get(productId);
  if (!product) return;

  const existing = cart.lines.find((line) => line.productId === productId);
  if (existing) {
    existing.quantityText = String(parseQty(existing.quantityText) + 1); // same product: +1
  } else {
    cart.lines.push({ productId, quantityText: "1", costText: "" });
  }

  const search = root.querySelector("#product-search");
  search.value = "";
  renderSearchResults(root);
  renderCartLines(root);

  // A NEW line needs its cost typed next; an existing one goes back to searching.
  const costBox = existing ? null : root.querySelector(`.cart-line[data-id="${productId}"] .cart-cost`);
  (costBox ?? search).focus();
}

// ----- recording the purchase -----
// Turns the typed text into the clean values the service expects. Money is
// converted to kobo HERE, at the edge, so the rest of the app only sees whole numbers.
function buildPurchaseInput() {
  if (cart.lines.length === 0) throw new Error("Add at least one product to the purchase.");

  const lines = cart.lines.map((line) => {
    const name = current.productById.get(line.productId).name;
    const quantityText = line.quantityText.trim();
    if (!/^\d+$/.test(quantityText) || Number(quantityText) === 0) {
      throw new Error(`${name}: quantity must be a whole number above 0.`);
    }
    const unitCostKobo = parseNairaToKobo(line.costText);
    if (unitCostKobo === null || unitCostKobo === 0) {
      throw new Error(`${name}: cost must be an amount above 0, like 4800 or 4800.50.`);
    }
    return { productId: line.productId, quantity: Number(quantityText), unitCostKobo };
  });

  return {
    date: cart.date,
    supplierId: cart.supplierId,
    paymentMethod: cart.paymentMethod,
    reference: cart.reference,
    notes: cart.notes,
    lines,
  };
}

function resetCart() {
  Object.assign(cart, { supplierId: "", date: "", paymentMethod: "cash", reference: "", notes: "", lines: [] });
}

function completePurchase(container, root) {
  const errorBox = root.querySelector("#purchase-error");
  errorBox.hidden = true;
  try {
    const purchase = recordPurchase(buildPurchaseInput()); // throws a clear message if anything is wrong
    resetCart();
    pendingMessage = { text: `Purchase ${purchase.purchaseNo} recorded: ${formatNaira(purchase.totalKobo)}.`, error: false };
    pendingDetailsId = purchase.id;
    renderPurchasesPage(container);
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
    errorBox.scrollIntoView({ block: "nearest" });
  }
}

// ==========================================================
// DETAILS AND EXPORT
// ==========================================================
function showDetails(container, purchaseId, heading) {
  const purchase = current.list.find((p) => p.id === purchaseId);
  if (!purchase) return;
  openPurchaseDetails(purchase, {
    heading,
    onVoid: () =>
      openPurchaseVoidForm(purchase, (reason) => {
        voidPurchase(purchase.id, reason); // throws if not allowed: the form shows why
        pendingMessage = { text: `Purchase ${purchase.purchaseNo || ""} voided. Stock and average costs were updated.`, error: false };
        renderPurchasesPage(container);
      }),
  });
}

function exportCsv(root) {
  const purchases = filterPurchases(current.list, { ...tableState, from: range.from, to: range.to });
  if (purchases.length === 0) return showMessage(root, "There are no purchases to export.", true);

  // One row per product line. The purchase total is left out on purpose:
  // repeating it on every line would double-count when someone adds up the column.
  const table = [["Purchase no.", "Date", "Supplier", "Status", "Payment", "Supplier invoice", "Product", "Unit", "Quantity", "Cost per unit (NGN)", "Line total (NGN)"]];
  for (const purchase of purchases) {
    for (const line of purchase.lines) {
      table.push([
        purchase.purchaseNo,
        purchase.date,
        purchase.supplierName,
        purchase.voided ? "Voided" : "Recorded",
        PAYMENT_LABELS[purchase.paymentMethod] ?? "",
        purchase.reference,
        line.productName,
        line.unit,
        line.quantity,
        koboToNairaText(line.unitCostKobo, true),
        koboToNairaText(line.lineTotalKobo, true),
      ]);
    }
  }
  downloadTextFile(`depotpro-purchases-${toISODate()}.csv`, toCSV(table), "text/csv;charset=utf-8");
}

// ==========================================================
// REDRAWING
// ==========================================================
function refreshTable(root) {
  const filtered = filterPurchases(current.list, { ...tableState, from: range.from, to: range.to });
  const pageData = paginate(filtered, tableState.page, PURCHASES_PAGE_SIZE);
  tableState.page = pageData.page;
  root.querySelector("#purchases-table").innerHTML = tableHtml(pageData);
  root.querySelector("#purchases-footer").innerHTML = footerHtml(pageData);
}

function showMessage(root, text, isError) {
  const box = root.querySelector("#purchases-message");
  box.textContent = text;
  box.className = isError ? "error-banner" : "success-banner";
  box.hidden = false;
}

export function renderPurchasesPage(container) {
  destroyPurchasesChart();

  const today = toISODate();
  if (!range.from) Object.assign(range, { from: startOfMonth(today), to: today });
  if (!cart.date) cart.date = today;

  try {
    syncSuppliersFromPurchases(); // older purchases only stored a supplier NAME
    const list = getPurchaseList();
    const products = getProductList();
    current = {
      list,
      products,
      productById: new Map(products.map((p) => [p.id, p])),
      suppliers: getSuppliers(),
      lastCosts: getLastPurchaseCosts(),
      summary: getPurchaseSummary(list, range.from, range.to, today),
      topSuppliers: getTopSuppliers(list, range.from, range.to, 5),
    };
  } catch (error) {
    container.innerHTML = `
      <h1 class="page-title">Purchases</h1>
      <div class="error-banner">Could not load purchases: ${escapeHtml(error.message)}</div>`;
    return;
  }

  // Forget cart items whose product (or supplier) no longer exists.
  cart.lines = cart.lines.filter((line) => current.productById.has(line.productId));
  if (cart.supplierId && !current.suppliers.some((s) => s.id === cart.supplierId)) cart.supplierId = "";

  container.innerHTML = pageHtml();
  const root = container.querySelector("#purchases-root");
  wireEvents(container, root);
  renderCartLines(root);
  refreshTable(root);
  initPurchasesChart(today);
  lucide.createIcons();

  if (pendingMessage) {
    showMessage(root, pendingMessage.text, pendingMessage.error);
    pendingMessage = null;
  }
  if (pendingDetailsId) {
    showDetails(container, pendingDetailsId, "Purchase recorded");
    pendingDetailsId = null;
  }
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
  renderPurchasesPage(container);
}

function wireEvents(container, root) {
  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || target.disabled) return;
    const today = toISODate();
    const lineElement = target.closest(".cart-line");
    const line = lineElement && cart.lines.find((l) => l.productId === lineElement.dataset.id);

    switch (target.dataset.action) {
      case "pick-product":
        addToCart(root, target.dataset.id);
        break;
      case "qty-inc":
      case "qty-dec": {
        if (!line) break;
        const step = target.dataset.action === "qty-inc" ? 1 : -1;
        line.quantityText = String(Math.max(1, parseQty(line.quantityText) + step));
        lineElement.querySelector(".cart-qty").value = line.quantityText;
        updateCartTotals(root);
        break;
      }
      case "line-remove":
        cart.lines = cart.lines.filter((l) => l.productId !== lineElement.dataset.id);
        renderCartLines(root);
        break;
      case "clear-cart":
        resetCart();
        renderPurchasesPage(container);
        break;
      case "new-supplier":
        openSupplierForm({
          onSave: (input) => {
            const supplier = addSupplier(input); // throws on duplicates: the form shows why
            current.suppliers = getSuppliers();
            cart.supplierId = supplier.id;
            root.querySelector("#cart-supplier").innerHTML = supplierOptionsHtml();
          },
        });
        break;
      case "complete-purchase":
        completePurchase(container, root);
        break;
      case "preset": {
        const from = { today, "7d": addDays(today, -6), month: startOfMonth(today) }[target.dataset.preset];
        Object.assign(range, { from, to: today });
        tableState.page = 1;
        renderPurchasesPage(container);
        break;
      }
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
      case "reset":
        Object.assign(tableState, { search: "", showVoided: false, page: 1 });
        root.querySelector("#purchase-search").value = "";
        root.querySelector("#purchase-voided").checked = false;
        refreshTable(root);
        break;
    }
  });

  root.addEventListener("input", (event) => {
    const element = event.target;
    if (element.id === "product-search") return renderSearchResults(root);
    if (element.id === "cart-reference") return void (cart.reference = element.value);
    if (element.id === "cart-notes") return void (cart.notes = element.value);
    if (element.id === "purchase-search") {
      tableState.search = element.value;
      tableState.page = 1;
      return refreshTable(root);
    }
    // Quantity or cost typed into a cart row.
    const lineElement = element.closest(".cart-line");
    const line = lineElement && cart.lines.find((l) => l.productId === lineElement.dataset.id);
    if (!line) return;
    if (element.classList.contains("cart-qty")) line.quantityText = element.value;
    if (element.classList.contains("cart-cost")) line.costText = element.value;
    updateCartTotals(root);
  });

  root.addEventListener("change", (event) => {
    const element = event.target;
    switch (element.id) {
      case "cart-supplier":
        cart.supplierId = element.value;
        break;
      case "cart-payment":
        cart.paymentMethod = element.value;
        break;
      case "cart-date": {
        const today = toISODate();
        cart.date = element.value && element.value <= today ? element.value : today;
        element.value = cart.date;
        break;
      }
      case "range-from":
      case "range-to":
        applyRange(container, root);
        break;
      case "purchase-voided":
        tableState.showVoided = element.checked;
        tableState.page = 1;
        refreshTable(root);
        break;
    }
  });

  // Enter in the search box adds the first match. Escape clears the box.
  root.addEventListener("keydown", (event) => {
    if (event.target.id !== "product-search") return;
    if (event.key === "Enter") {
      event.preventDefault();
      const first = root.querySelector("#search-results .result-btn");
      if (first) addToCart(root, first.dataset.id);
    } else if (event.key === "Escape") {
      event.target.value = "";
      renderSearchResults(root);
    }
  });
}
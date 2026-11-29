import { PAYMENT_METHODS, PAYMENT_LABELS, SALES_PAGE_SIZE, SETTINGS } from "../config.js";
import { getProductList, paginate } from "../services/productService.js";
import { recordSale, getAvailableQuantities } from "../services/stockService.js";
import { getCustomers, addCustomer } from "../services/customerService.js";
import {
  getSaleList,
  getSalesSummary,
  getPaymentBreakdown,
  getTopProducts,
  filterSales,
  voidSale,
} from "../services/salesService.js";
import { createStatCard } from "../components/statCard.js";
import { createSalesChartCard, initSalesChart, destroySalesChart } from "../components/salesChart.js";
import { createPaymentMethodCard, initPaymentChart, destroyPaymentChart } from "../components/paymentMethodChart.js";
import { createTopProductsCard } from "../components/topProducts.js";
import { openCustomerForm, openSaleDetails, openSaleVoidForm } from "../components/saleModals.js";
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
  koboToNairaText,
  toCSV,
  downloadTextFile,
} from "../utils.js";

// ==========================================================
// STATE: lives outside the functions so it survives redraws
// ==========================================================
const range = { from: "", to: "" }; // dates the analytics and table cover
const tableState = { search: "", showVoided: false, page: 1 };

// The sale being built. Quantity and price are kept as the TEXT the person
// typed, so half-typed values like "5." don't get "corrected" under their fingers.
const cart = { customerId: "", date: "", paymentMethod: "cash", paidText: "", lines: [] };

let current = {}; // data for the screen on show (loaded in renderSalesPage)
let pendingMessage = null; // shown once after the NEXT full redraw
let pendingReceiptId = null; // sale to show as a receipt after the NEXT redraw

const parseQty = (text) => (/^\d+$/.test(text.trim()) ? Number(text.trim()) : 0);
const parsePrice = (text) => parseNairaToKobo(text) ?? 0;

// ==========================================================
// HTML BUILDERS
// ==========================================================
function customerOptionsHtml() {
  const options = current.customers
    .map(
      (customer) =>
        `<option value="${customer.id}" ${customer.id === cart.customerId ? "selected" : ""}>${escapeHtml(customer.name)}</option>`
    )
    .join("");
  return `<option value="">Walk-in Customer</option>${options}`;
}

function newSaleHtml() {
  const today = toISODate();
  const noProducts = current.products.length === 0;
  const paymentOptions = PAYMENT_METHODS.map(
    (method) =>
      `<option value="${method}" ${method === cart.paymentMethod ? "selected" : ""}>${PAYMENT_LABELS[method]}${method === "credit" ? " (pays later)" : ""}</option>`
  ).join("");

  return `
    <section class="panel sale-form">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="shopping-cart"></i> New Sale</h2>
      </div>
      <div class="error-banner" id="sale-error" hidden></div>
      ${noProducts ? `<p class="empty-state">There are no products yet. <a class="link" href="#/products">Add products</a> first.</p>` : ""}

      <div class="sale-top">
        <div class="field">
          <label for="cart-customer">Customer (optional)</label>
          <div class="select-row">
            <select id="cart-customer">${customerOptionsHtml()}</select>
            <button type="button" class="btn btn-secondary" data-action="new-customer">+ New</button>
          </div>
        </div>
        <div class="field">
          <label for="cart-date">Sale date</label>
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
          <span>Product</span><span>Price (₦)</span><span>Qty</span><span class="num">Total</span><span></span>
        </div>
        <div id="cart-lines"></div>
        <p class="cart-empty" id="cart-empty">No products added yet. Search above to start a sale.</p>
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

      <div class="credit-box" id="credit-box" hidden>
        <div class="field">
          <label for="paid-now">Paid now (₦, optional)</label>
          <input id="paid-now" inputmode="decimal" placeholder="0" value="${escapeHtml(cart.paidText)}" />
        </div>
        <p class="field-hint" id="credit-info"></p>
      </div>

      <button type="button" class="btn btn-primary btn-block" data-action="complete-sale" disabled>Complete Sale</button>
      <button type="button" class="link-btn" data-action="clear-cart">Clear sale</button>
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
    createStatCard({ title: "Total Sales", value: formatNaira(s.range.revenueKobo), subtitle: `${formatNumber(s.range.count)} transactions`, icon: "shopping-cart", color: "blue", changePercent: s.range.revenueChange }),
    createStatCard({ title: "Today's Sales", value: formatNaira(s.today.revenueKobo), subtitle: `${formatNumber(s.today.count)} transactions`, icon: "trending-up", color: "green", changePercent: s.today.change }),
    createStatCard({ title: "Total Customers", value: formatNumber(current.customers.length), subtitle: "Registered customers", icon: "users", color: "purple" }),
    createStatCard({ title: "Average Sale", value: formatNaira(s.range.averageKobo), subtitle: "Per transaction", icon: "bar-chart-3", color: "amber", changePercent: s.range.averageChange }),
  ];

  return `
    <div id="sales-root">
      <div class="page-header">
        <div class="page-heading">
          <div class="page-icon"><i data-lucide="shopping-cart"></i></div>
          <div>
            <h1 class="page-title">Sales Management</h1>
            <p class="page-subtitle">Record sales and track your business performance</p>
          </div>
        </div>
        <div class="header-tools">
          <div class="range-buttons">${presetButtonsHtml()}</div>
          <label class="date-picker"><span>From</span><input type="date" id="range-from" value="${range.from}" max="${today}" /></label>
          <label class="date-picker"><span>To</span><input type="date" id="range-to" value="${range.to}" max="${today}" /></label>
        </div>
      </div>
      <p class="page-subtitle">Showing ${escapeHtml(rangeLabel())}</p>

      <div id="sales-message" hidden></div>

      <section class="stat-grid">${cards.join("")}</section>

      <div class="sales-layout">
        ${newSaleHtml()}
        <div class="sales-right">
          ${createSalesChartCard("Sales Analytics")}
          <div class="two-col">
            ${createPaymentMethodCard(current.payments)}
            ${createTopProductsCard(current.top)}
          </div>
        </div>
      </div>

      <section class="panel">
        <div class="panel-header">
          <h2 class="panel-title"><i data-lucide="file-text"></i> Recent Sales</h2>
          <button class="btn btn-secondary" data-action="export">Export Sales</button>
        </div>
        <div class="filter-bar">
          <div class="search-field">
            <i data-lucide="search"></i>
            <input id="sale-search" type="search" placeholder="Search invoice, customer or product..." value="${escapeHtml(tableState.search)}" />
          </div>
          <label class="check-label"><input type="checkbox" id="sale-voided" ${tableState.showVoided ? "checked" : ""} /> Show voided</label>
          <button class="btn btn-secondary" data-action="reset">Reset</button>
        </div>
        <div id="sales-table"></div>
        <div class="table-footer" id="sales-footer"></div>
      </section>
    </div>`;
}

// ----- sales table -----
function rowHtml(sale) {
  const status = sale.voided ? '<span class="status status--out">Voided</span>' : "";
  const owes =
    !sale.voided && sale.balanceKobo > 0
      ? `<div class="muted">Owed at sale: ${formatNaira(sale.balanceKobo)}</div>`
      : "";
  const first = sale.lines[0];
  const extra = sale.lines.length - 1;
  const products =
    `${escapeHtml(first.productName)} × ${escapeHtml(formatQuantity(first.quantity, first.unit))}` +
    (extra > 0 ? ` <span class="muted">+${extra} more</span>` : "");

  // Show the entry time only when the sale was recorded on its own date.
  const sameDay = toISODate(new Date(sale.createdAt)) === sale.date;
  const when = `${formatDisplayDate(sale.date)}${sameDay ? `<div class="muted">${escapeHtml(formatTime(sale.createdAt))}</div>` : ""}`;

  return `
    <tr class="${sale.voided ? "row-voided" : ""}">
      <td>${when}</td>
      <td>${sale.invoiceNo ? escapeHtml(sale.invoiceNo) : '<span class="muted">—</span>'}</td>
      <td>${escapeHtml(sale.customerName)}</td>
      <td>${products}</td>
      <td class="num">${formatNaira(sale.totalKobo)}</td>
      <td>
        <span class="badge pay-${sale.paymentMethod}">${escapeHtml(PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod)}</span>
        ${status}${owes}
      </td>
      <td><button class="btn-view" data-action="view" data-id="${sale.id}">View</button></td>
    </tr>`;
}

function tableHtml(pageData) {
  if (current.list.length === 0) {
    return `<div class="empty-state empty-state--big"><p>No sales yet. Use the New Sale panel to record the first one.</p></div>`;
  }
  if (pageData.total === 0) {
    return `
      <div class="empty-state empty-state--big">
        <p>No sales match your filters for ${escapeHtml(rangeLabel())}.</p>
        <button class="btn btn-secondary" data-action="reset">Reset filters</button>
      </div>`;
  }
  return `
    <div class="table-scroll">
      <table class="data-table">
        <thead>
          <tr><th>Date</th><th>Invoice No.</th><th>Customer</th><th>Products</th><th class="num">Total</th><th>Payment</th><th>Action</th></tr>
        </thead>
        <tbody>${pageData.items.map(rowHtml).join("")}</tbody>
      </table>
    </div>`;
}

function footerHtml(pageData) {
  const label =
    pageData.total === 0
      ? "No sales to show"
      : `Showing ${pageData.from} – ${pageData.to} of ${formatNumber(pageData.total)} sales`;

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
// THE CART
// ==========================================================

// Pairs every cart line with its product, parsed numbers and available stock.
function cartDetails() {
  return cart.lines.map((line) => {
    const product = current.productById.get(line.productId);
    const quantity = parseQty(line.quantityText);
    const priceKobo = parsePrice(line.priceText);
    return {
      line,
      product,
      quantity,
      priceKobo,
      totalKobo: quantity * priceKobo,
      available: current.available.get(line.productId) ?? 0,
    };
  });
}

function cartLineHtml({ line, product, available }) {
  const name = escapeHtml(product.name);
  return `
    <div class="cart-line" data-id="${product.id}">
      <div class="cart-name">
        <strong>${name}</strong>
        <span class="field-hint">${escapeHtml(formatQuantity(available, product.unit))} available</span>
      </div>
      <input class="cart-price" inputmode="decimal" value="${escapeHtml(line.priceText)}" aria-label="Price per ${escapeHtml(product.unit)} in naira" />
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

// Rebuilds the product rows (when a row is added/removed or stock changes).
function renderCartLines(root) {
  root.querySelector("#cart-lines").innerHTML = cartDetails().map(cartLineHtml).join("");
  updateCartTotals(root);
}

// Updates ONLY the numbers and warnings (not the inputs), so typing never
// loses focus.
function updateCartTotals(root) {
  const details = cartDetails();
  let total = 0;

  root.querySelectorAll(".cart-line").forEach((element) => {
    const detail = details.find((d) => d.product.id === element.dataset.id);
    if (!detail) return;

    element.querySelector(".cart-total").textContent = formatNaira(detail.totalKobo);
    total += detail.totalKobo;

    const warnings = [];
    let isError = false;
    if (!SETTINGS.allowNegativeStock && detail.quantity > detail.available) {
      warnings.push(`Only ${formatQuantity(detail.available, detail.product.unit)} available.`);
      isError = true;
    }
    // Selling below cost is allowed, but never silently.
    if (detail.priceKobo > 0 && detail.product.avgCostKobo && detail.priceKobo < detail.product.avgCostKobo) {
      warnings.push(`Below average cost (${formatNaira(detail.product.avgCostKobo)}): this line loses money.`);
    }
    const warnElement = element.querySelector(".cart-warn");
    warnElement.textContent = warnings.join(" ");
    warnElement.classList.toggle("cart-warn--error", isError);
  });

  root.querySelector("#cart-total").textContent = formatNaira(total);
  root.querySelector("#cart-empty").hidden = cart.lines.length > 0;
  root.querySelector('[data-action="complete-sale"]').disabled = cart.lines.length === 0;

  // Credit sales: show the "paid now" box and explain the balance.
  const isCredit = cart.paymentMethod === "credit";
  root.querySelector("#credit-box").hidden = !isCredit;
  if (isCredit) {
    const paid = parseNairaToKobo(cart.paidText) ?? 0; // blank counts as 0
    const info = root.querySelector("#credit-info");
    if (!cart.customerId) {
      info.textContent = "Choose a customer above: a credit sale must be linked to one.";
    } else if (total > 0 && paid >= total) {
      info.textContent = "A credit sale must leave something unpaid. Choose another payment method for fully paid sales.";
    } else {
      info.textContent = `Balance owed by the customer: ${formatNaira(Math.max(total - paid, 0))}`;
    }
  }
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
        .map((product) => {
          const available = current.available.get(product.id) ?? 0;
          const blocked = !SETTINGS.allowNegativeStock && available <= 0;
          return `
            <button type="button" class="result-btn" data-action="pick-product" data-id="${product.id}" ${blocked ? "disabled" : ""}>
              <span>${escapeHtml(product.name)}</span>
              <span class="muted">${blocked ? "Out of stock" : `${escapeHtml(formatQuantity(available, product.unit))} · ${formatNaira(product.sellingPriceKobo)}`}</span>
            </button>`;
        })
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
    cart.lines.push({
      productId,
      quantityText: "1",
      priceText: koboToNairaText(product.sellingPriceKobo),
    });
  }

  const search = root.querySelector("#product-search");
  search.value = "";
  renderSearchResults(root);
  renderCartLines(root);
  search.focus(); // ready for the next product
}

// ----- completing the sale -----
// Turns the typed text into the clean values the service expects. Money is
// converted to kobo HERE, at the edge, so the rest of the app only sees whole numbers.
function buildSaleInput() {
  if (cart.lines.length === 0) throw new Error("Add at least one product to the sale.");

  const lines = cart.lines.map((line) => {
    const name = current.productById.get(line.productId).name;
    const quantityText = line.quantityText.trim();
    if (!/^\d+$/.test(quantityText) || Number(quantityText) === 0) {
      throw new Error(`${name}: quantity must be a whole number above 0.`);
    }
    const unitPriceKobo = parseNairaToKobo(line.priceText);
    if (unitPriceKobo === null || unitPriceKobo === 0) {
      throw new Error(`${name}: price must be an amount above 0, like 5500 or 5500.50.`);
    }
    return { productId: line.productId, quantity: Number(quantityText), unitPriceKobo };
  });

  const input = {
    date: cart.date,
    customerId: cart.customerId || null,
    paymentMethod: cart.paymentMethod,
    lines,
  };

  if (cart.paymentMethod === "credit") {
    const paidText = cart.paidText.trim();
    if (paidText === "") {
      input.amountPaidKobo = 0;
    } else {
      const paid = parseNairaToKobo(paidText);
      if (paid === null) throw new Error("'Paid now' must be an amount like 2000 or 2000.50.");
      input.amountPaidKobo = paid;
    }
  }
  return input;
}

function resetCart() {
  Object.assign(cart, { customerId: "", date: "", paymentMethod: "cash", paidText: "", lines: [] });
}

function completeSale(container, root) {
  const errorBox = root.querySelector("#sale-error");
  errorBox.hidden = true;
  try {
    const sale = recordSale(buildSaleInput()); // throws a clear message if anything is wrong
    resetCart();
    pendingMessage = { text: `Sale ${sale.invoiceNo} recorded: ${formatNaira(sale.totalKobo)}.`, error: false };
    pendingReceiptId = sale.id;
    renderSalesPage(container);
  } catch (error) {
    errorBox.textContent = error.message;
    errorBox.hidden = false;
    errorBox.scrollIntoView({ block: "nearest" });
  }
}

// ==========================================================
// DETAILS, RECEIPT, EXPORT
// ==========================================================
function printReceipt(sale) {
  let area = document.getElementById("print-area");
  if (!area) {
    area = document.createElement("div");
    area.id = "print-area";
    document.body.appendChild(area);
  }
  const rows = sale.lines
    .map(
      (line) => `<tr><td>${escapeHtml(line.productName)}</td><td>${escapeHtml(formatQuantity(line.quantity, line.unit))}</td>
        <td>${formatNaira(line.unitPriceKobo)}</td><td>${formatNaira(line.lineTotalKobo)}</td></tr>`
    )
    .join("");

  area.innerHTML = `
        ${getPrintHeaderHtml()}
    <h1>Sales Receipt</h1>
    <p>Invoice: ${escapeHtml(sale.invoiceNo || "—")}<br>
       Date: ${escapeHtml(formatDisplayDate(sale.date))}<br>
       Customer: ${escapeHtml(sale.customerName)}<br>
       Payment: ${escapeHtml(PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod)}</p>
    <table>
      <thead><tr><th>Product</th><th>Qty</th><th>Price</th><th>Total</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>
    <p><strong>Total: ${formatNaira(sale.totalKobo)}</strong><br>
       Paid: ${formatNaira(sale.amountPaidKobo)}<br>
       Balance owed: ${formatNaira(sale.balanceKobo)}</p>`;
  window.print();
}

function showDetails(container, saleId, heading) {
  const sale = current.list.find((s) => s.id === saleId);
  if (!sale) return;
  openSaleDetails(sale, {
    heading,
    onPrint: () => printReceipt(sale),
    onVoid: () =>
      openSaleVoidForm(sale, (reason) => {
        voidSale(sale.id, reason); // throws if not allowed: the form shows why
        pendingMessage = { text: `Sale ${sale.invoiceNo || ""} voided. Stock was returned.`, error: false };
        renderSalesPage(container);
      }),
  });
}

function exportCsv(root) {
  const sales = filterSales(current.list, { ...tableState, from: range.from, to: range.to });
  if (sales.length === 0) return showMessage(root, "There are no sales to export.", true);

  // One row per product line. The sale total is left out on purpose: repeating
  // it on every line would double-count when someone adds up the column.
  const table = [["Invoice", "Date", "Customer", "Status", "Payment", "Product", "Unit", "Quantity", "Price (NGN)", "Line total (NGN)"]];
  for (const sale of sales) {
    for (const line of sale.lines) {
      table.push([
        sale.invoiceNo,
        sale.date,
        sale.customerName,
        sale.voided ? "Voided" : "Recorded",
        PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod,
        line.productName,
        line.unit,
        line.quantity,
        koboToNairaText(line.unitPriceKobo, true),
        koboToNairaText(line.lineTotalKobo, true),
      ]);
    }
  }
  downloadTextFile(`depotpro-sales-${toISODate()}.csv`, toCSV(table), "text/csv;charset=utf-8");
}

// ==========================================================
// REDRAWING
// ==========================================================
function refreshTable(root) {
  const filtered = filterSales(current.list, { ...tableState, from: range.from, to: range.to });
  const pageData = paginate(filtered, tableState.page, SALES_PAGE_SIZE);
  tableState.page = pageData.page;
  root.querySelector("#sales-table").innerHTML = tableHtml(pageData);
  root.querySelector("#sales-footer").innerHTML = footerHtml(pageData);
}

function showMessage(root, text, isError) {
  const box = root.querySelector("#sales-message");
  box.textContent = text;
  box.className = isError ? "error-banner" : "success-banner";
  box.hidden = false;
}

export function renderSalesPage(container) {
  destroySalesChart();
  destroyPaymentChart();

  const today = toISODate();
  if (!range.from) Object.assign(range, { from: startOfMonth(today), to: today });
  if (!cart.date) cart.date = today;

  try {
    const list = getSaleList();
    const products = getProductList();
    current = {
      list,
      products,
      productById: new Map(products.map((p) => [p.id, p])),
      customers: getCustomers(),
      available: getAvailableQuantities(cart.date),
      summary: getSalesSummary(list, range.from, range.to, today),
      payments: getPaymentBreakdown(list, range.from, range.to),
      top: getTopProducts(list, range.from, range.to, 5),
    };
  } catch (error) {
    container.innerHTML = `
      <h1 class="page-title">Sales</h1>
      <div class="error-banner">Could not load sales: ${escapeHtml(error.message)}</div>`;
    return;
  }

  // Forget cart items whose product (or customer) no longer exists.
  cart.lines = cart.lines.filter((line) => current.productById.has(line.productId));
  if (cart.customerId && !current.customers.some((c) => c.id === cart.customerId)) cart.customerId = "";

  container.innerHTML = pageHtml();
  const root = container.querySelector("#sales-root");
  wireEvents(container, root);
  renderCartLines(root);
  refreshTable(root);
  initSalesChart(today, { showProfit: false });
  initPaymentChart(current.payments);
  lucide.createIcons();

  if (pendingMessage) {
    showMessage(root, pendingMessage.text, pendingMessage.error);
    pendingMessage = null;
  }
  if (pendingReceiptId) {
    showDetails(container, pendingReceiptId, "Sale recorded");
    pendingReceiptId = null;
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
  renderSalesPage(container);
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
        Object.assign(cart, { customerId: "", paymentMethod: "cash", paidText: "", lines: [] });
        container.innerHTML = "";
        renderSalesPage(container);
        break;
      case "new-customer":
        openCustomerForm({
          onSave: (input) => {
            const customer = addCustomer(input); // throws on duplicates: the form shows why
            current.customers = getCustomers();
            cart.customerId = customer.id;
            root.querySelector("#cart-customer").innerHTML = customerOptionsHtml();
            updateCartTotals(root);
          },
        });
        break;
      case "complete-sale":
        completeSale(container, root);
        break;
      case "preset": {
        const from = { today, "7d": addDays(today, -6), month: startOfMonth(today) }[target.dataset.preset];
        Object.assign(range, { from, to: today });
        tableState.page = 1;
        renderSalesPage(container);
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
        root.querySelector("#sale-search").value = "";
        root.querySelector("#sale-voided").checked = false;
        refreshTable(root);
        break;
    }
  });

  root.addEventListener("input", (event) => {
    const element = event.target;
    if (element.id === "product-search") return renderSearchResults(root);
    if (element.id === "paid-now") {
      cart.paidText = element.value;
      return updateCartTotals(root);
    }
    if (element.id === "sale-search") {
      tableState.search = element.value;
      tableState.page = 1;
      return refreshTable(root);
    }
    // Quantity or price typed into a cart row.
    const lineElement = element.closest(".cart-line");
    const line = lineElement && cart.lines.find((l) => l.productId === lineElement.dataset.id);
    if (!line) return;
    if (element.classList.contains("cart-qty")) line.quantityText = element.value;
    if (element.classList.contains("cart-price")) line.priceText = element.value;
    updateCartTotals(root);
  });

  root.addEventListener("change", (event) => {
    const element = event.target;
    switch (element.id) {
      case "cart-customer":
        cart.customerId = element.value;
        updateCartTotals(root);
        break;
      case "cart-payment":
        cart.paymentMethod = element.value;
        updateCartTotals(root);
        break;
      case "cart-date": {
        const today = toISODate();
        cart.date = element.value && element.value <= today ? element.value : today;
        element.value = cart.date;
        // Stock available depends on the date, so the hints must be refreshed.
        current.available = getAvailableQuantities(cart.date);
        renderCartLines(root);
        break;
      }
      case "range-from":
      case "range-to":
        applyRange(container, root);
        break;
      case "sale-voided":
        tableState.showVoided = element.checked;
        tableState.page = 1;
        refreshTable(root);
        break;
    }
  });

  // Enter in the search box adds the first match (handy with a barcode scanner
  // later). Escape clears the box.
  root.addEventListener("keydown", (event) => {
    if (event.target.id !== "product-search") return;
    if (event.key === "Enter") {
      event.preventDefault(); // stop the browser trying to submit anything
      const first = root.querySelector("#search-results .result-btn:not(:disabled)");
      if (first) addToCart(root, first.dataset.id);
    } else if (event.key === "Escape") {
      event.target.value = "";
      renderSearchResults(root);
    }
  });
}
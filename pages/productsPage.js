import { DEFAULT_CATEGORIES, PRODUCTS_PAGE_SIZE } from "../config.js";
import {
  getProductList,
  getProductSummary,
  getCategoryCounts,
  filterProducts,
  paginate,
  addProduct,
  updateProduct,
  archiveProduct,
  deleteProduct,
} from "../services/productService.js";
import { createStatCard } from "../components/statCard.js";
import { ICON_VIEW, ICON_EDIT, ICON_DELETE } from "../components/icons.js";
import { openProductForm, openProductDetails } from "../components/productModals.js";
import {
  formatNaira,
  formatNumber,
  formatQuantity,
  escapeHtml,
  toISODate,
  toCSV,
  downloadTextFile,
  koboToNairaText,
} from "../utils.js";

const STATUS_LABELS = { in: "In Stock", low: "Low Stock", out: "Out of Stock" };

// What the person has chosen to see. It lives outside the functions so it
// survives redraws (and returning to this page).
const state = { search: "", category: "", brand: "", status: "all", page: 1 };

// The data for the page currently on screen.
let current = { list: [], summary: null };

// A message to show after the NEXT full redraw ("Product added.").
let pendingMessage = null;

// ==========================================================
// HTML BUILDERS: small functions that only return text
// ==========================================================
function selectOptions(label, values, selected) {
  const options = values
    .map(
      (value) =>
        `<option value="${escapeHtml(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(value)}</option>`
    )
    .join("");
  return `<option value="">${escapeHtml(label)}</option>${options}`;
}

function tabsHtml(summary) {
  const tabs = [
    { status: "all", label: "All Products", count: summary.total },
    { status: "in", label: "In Stock", count: summary.inStock },
    { status: "low", label: "Low Stock", count: summary.lowStock },
    { status: "out", label: "Out of Stock", count: summary.outOfStock },
  ];
  return tabs
    .map(
      (tab) => `
      <button class="tab tab--${tab.status} ${state.status === tab.status ? "active" : ""}"
              data-action="status" data-status="${tab.status}">
        ${tab.label} (${formatNumber(tab.count)})
      </button>`
    )
    .join("");
}

// The bar compares stock with 3x the low-stock level, so "plenty" fills it.
// (Our own rule: the mockup's bars didn't say what they measured.)
function stockBar(product) {
  const target = Math.max(product.reorderLevel * 3, 1);
  const percent = Math.max(0, Math.min(100, Math.round((product.quantity / target) * 100)));
  return `<div class="stock-bar"><div class="stock-bar-fill stock-bar-fill--${product.status}" style="width:${percent}%"></div></div>`;
}

function rowHtml(product, number) {
  const name = escapeHtml(product.name);
  const initial = escapeHtml([...product.name][0]?.toUpperCase() ?? "?");
  return `
    <tr>
      <td>${number}</td>
      <td>
        <div class="product-cell">
          <span class="product-avatar">${initial}</span>
          <span class="product-name">${name}</span>
        </div>
      </td>
      <td><span class="chip chip--blue">${escapeHtml(product.category)}</span></td>
      <td>${product.brand ? `<span class="chip chip--grey">${escapeHtml(product.brand)}</span>` : '<span class="muted">—</span>'}</td>
      <td class="num">${formatNaira(product.sellingPriceKobo)}</td>
      <td class="num">${product.avgCostKobo === null ? '<span class="muted">—</span>' : formatNaira(product.avgCostKobo)}</td>
      <td class="stock-cell">
        <div class="stock-qty">${escapeHtml(formatQuantity(product.quantity, product.unit))}</div>
        ${stockBar(product)}
      </td>
      <td><span class="status status--${product.status}">${STATUS_LABELS[product.status]}</span></td>
      <td>
         <div class="row-actions">
          <button class="icon-btn icon-btn--view" data-action="view" data-id="${product.id}" aria-label="View ${name}" title="View">${ICON_VIEW}</button>
          <button class="icon-btn icon-btn--edit" data-action="edit" data-id="${product.id}" aria-label="Edit ${name}" title="Edit">${ICON_EDIT}</button>
          <button class="icon-btn icon-btn--delete" data-action="delete" data-id="${product.id}" aria-label="Delete ${name}" title="Delete or archive">${ICON_DELETE}</button>
        </div>
      </td>
    </tr>`;
}

function tableHtml(pageData) {
  // Two different "empty" situations need two different messages.
  if (current.list.length === 0) {
    return `
      <div class="empty-state empty-state--big">
        <p>No products yet. Add your first product to get started.</p>
        <button class="btn btn-primary" data-action="add">Add New Product</button>
      </div>`;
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
      <table class="data-table products-table">
        <thead>
          <tr>
            <th>#</th><th>Product</th><th>Category</th><th>Brand</th>
            <th class="num">Selling Price</th><th class="num">Avg Cost</th>
            <th>Stock</th><th>Status</th><th class="no-print">Actions</th>
          </tr>
        </thead>
        <tbody>${pageData.items.map((p, i) => rowHtml(p, pageData.startIndex + i + 1)).join("")}</tbody>
      </table>
    </div>`;
}

function footerHtml(pageData) {
  const label =
    pageData.total === 0
      ? "No products to show"
      : `Showing ${pageData.from} – ${pageData.to} of ${formatNumber(pageData.total)} products`;

  let pager = "";
  if (pageData.totalPages > 1) {
    // Show at most 5 page numbers around the current page.
    const first = Math.max(1, pageData.page - 2);
    const last = Math.min(pageData.totalPages, pageData.page + 2);
    const numbers = [];
    for (let n = first; n <= last; n++) {
      numbers.push(
        `<button class="page-btn ${n === pageData.page ? "active" : ""}" data-action="page" data-page="${n}">${n}</button>`
      );
    }
    pager = `
      <div class="pagination">
        <button class="page-btn" data-action="page" data-page="${pageData.page - 1}" ${pageData.page === 1 ? "disabled" : ""} aria-label="Previous page"><i data-lucide="chevron-left"></i></button>
        ${numbers.join("")}
        <button class="page-btn" data-action="page" data-page="${pageData.page + 1}" ${pageData.page === pageData.totalPages ? "disabled" : ""} aria-label="Next page"><i data-lucide="chevron-right"></i></button>
      </div>`;
  }
  return `<span class="muted">${label}</span>${pager}`;
}

function categoriesHtml() {
  const counts = getCategoryCounts(current.list);
  if (counts.length === 0) return `<p class="empty-state">Categories appear when you add products.</p>`;
  return `<div class="category-grid">${counts
    .map(
      (category, index) => `
      <button class="category-tile category-tile--${index % 5} ${state.category === category.name ? "active" : ""}"
              data-action="category-chip" data-category="${escapeHtml(category.name)}">
        <strong>${escapeHtml(category.name)}</strong>
        <span>(${formatNumber(category.count)})</span>
      </button>`
    )
    .join("")}</div>`;
}

function pageHtml() {
  const { list, summary } = current;
  const categories = [...new Set(list.map((p) => p.category))].sort();
  const brands = [...new Set(list.filter((p) => p.brand).map((p) => p.brand))].sort();

  const cards = [
    createStatCard({ title: "Total Products", value: formatNumber(summary.total), subtitle: "Active products", icon: "package", color: "blue" }),
    createStatCard({ title: "Categories", value: formatNumber(summary.categoryCount), subtitle: "Click one below to filter", icon: "tags", color: "green" }),
    createStatCard({ title: "Brands", value: formatNumber(summary.brandCount), subtitle: "Across all products", icon: "award", color: "purple" }),
    createStatCard({ title: "Low Stock Items", value: formatNumber(summary.lowStock), subtitle: `${formatNumber(summary.outOfStock)} out of stock`, icon: "alert-triangle", color: "amber" }),
  ];

  return `
    <div id="products-root">
      <div class="page-header">
        <div class="page-heading">
          <div class="page-icon"><i data-lucide="package"></i></div>
          <div>
            <h1 class="page-title">Product Management</h1>
            <p class="page-subtitle">Manage your products, categories and pricing</p>
          </div>
        </div>
        <div class="header-actions no-print">
          <button class="btn btn-secondary" data-action="export"><i data-lucide="download"></i> Export Products</button>
          <button class="btn btn-primary" data-action="add"><i data-lucide="plus"></i> Add New Product</button>
        </div>
      </div>

      <div id="products-message" hidden></div>

      <section class="stat-grid no-print">${cards.join("")}</section>

      <section class="panel">
        <div class="tabs no-print" id="products-tabs"></div>

        <div class="filter-bar no-print">
          <div class="search-field">
            <i data-lucide="search"></i>
            <input id="product-search" type="search" placeholder="Search products..." value="${escapeHtml(state.search)}" />
          </div>
          <select id="filter-category" aria-label="Filter by category">${selectOptions("All Categories", categories, state.category)}</select>
          <select id="filter-brand" aria-label="Filter by brand">${selectOptions("All Brands", brands, state.brand)}</select>
          <button class="btn btn-secondary" data-action="reset">Reset</button>
        </div>

        <div id="products-table"></div>
        <div class="table-footer" id="products-footer"></div>
      </section>

      <div class="dashboard-grid dashboard-grid--products no-print">
        <section class="panel">
          <div class="panel-header">
            <h2 class="panel-title"><i data-lucide="zap"></i> Quick Actions</h2>
          </div>
          <div class="quick-grid">
            <button class="quick-btn quick-btn--blue" data-action="add"><i data-lucide="package-plus"></i><span>Add Product</span></button>
            <button class="quick-btn quick-btn--green" disabled title="Coming in a later phase"><i data-lucide="upload"></i><span>Bulk Upload</span><small>Soon</small></button>
            <button class="quick-btn quick-btn--purple" data-action="print"><i data-lucide="printer"></i><span>Print List</span></button>
            <button class="quick-btn quick-btn--amber" disabled title="Coming in a later phase"><i data-lucide="bar-chart-3"></i><span>View Reports</span><small>Soon</small></button>
          </div>
        </section>
        <section class="panel">
          <div class="panel-header">
            <h2 class="panel-title"><i data-lucide="pie-chart"></i> Product Categories</h2>
          </div>
          <div id="products-categories"></div>
        </section>
      </div>
    </div>`;
}

// ==========================================================
// REDRAWING
// ==========================================================

// Redraws ONLY the parts that depend on filters and paging.
// The search box and dropdowns are left alone, so typing never loses focus.
function refreshView(root) {
  const filtered = filterProducts(current.list, state);
  const pageData = paginate(filtered, state.page, PRODUCTS_PAGE_SIZE);
  state.page = pageData.page; // keep the corrected page number

  root.querySelector("#products-tabs").innerHTML = tabsHtml(current.summary);
  root.querySelector("#products-table").innerHTML = tableHtml(pageData);
  root.querySelector("#products-footer").innerHTML = footerHtml(pageData);
  root.querySelector("#products-categories").innerHTML = categoriesHtml();
  lucide.createIcons();
}

function showMessage(root, text, isError) {
  const box = root.querySelector("#products-message");
  box.textContent = text;
  box.className = isError ? "error-banner" : "success-banner";
  box.hidden = false;
}

// Redraws the WHOLE page from fresh data (used after add / edit / delete).
export function renderProductsPage(container) {
  try {
    const list = getProductList();
    current = { list, summary: getProductSummary(list) };
  } catch (error) {
    container.innerHTML = `
      <h1 class="page-title">Products</h1>
      <div class="error-banner">Could not load products: ${escapeHtml(error.message)}</div>`;
    return;
  }

  // A remembered filter may point at a category or brand that no longer exists.
  if (state.category && !current.list.some((p) => p.category === state.category)) state.category = "";
  if (state.brand && !current.list.some((p) => p.brand === state.brand)) state.brand = "";

  container.innerHTML = pageHtml();
  const root = container.querySelector("#products-root");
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
function openForm(container, product = null) {
  const existingCategories = current.list.map((p) => p.category).filter((c) => c !== "Uncategorised");
  openProductForm({
    product,
    categories: [...new Set([...DEFAULT_CATEGORIES, ...existingCategories])],
    brands: [...new Set(current.list.map((p) => p.brand).filter(Boolean))],
    onSave: (input) => {
      // If this throws, the form shows the message and stays open.
      if (product) updateProduct(product.id, input);
      else addProduct(input);
      pendingMessage = {
        text: product ? "Product updated." : "Product added.",
        error: false,
      };
      renderProductsPage(container);
    },
  });
}

function handleDelete(container, root, product) {
  try {
    if (product.hasHistory) {
      const ok = confirm(
        `"${product.name}" has stock history, so it can't be deleted.\n\n` +
          "Archive it instead? It disappears from this list but stays in past reports. " +
          "This is only possible when its stock is 0."
      );
      if (!ok) return;
      archiveProduct(product.id);
      pendingMessage = { text: `"${product.name}" was archived.`, error: false };
    } else {
      if (!confirm(`Delete "${product.name}"? This cannot be undone.`)) return;
      deleteProduct(product.id);
      pendingMessage = { text: `"${product.name}" was deleted.`, error: false };
    }
    renderProductsPage(container);
  } catch (error) {
    showMessage(root, error.message, true);
  }
}

// Exports and prints the products that MATCH THE CURRENT FILTERS, across all pages.
function exportCsv(root) {
  const rows = filterProducts(current.list, state);
  if (rows.length === 0) return showMessage(root, "There are no products to export.", true);

  const table = [
    ["Name", "Category", "Brand", "Unit", "Selling price (NGN)", "Average cost (NGN)", "Stock", "Low-stock level", "Status"],
    ...rows.map((p) => [
      p.name,
      p.category,
      p.brand,
      p.unit,
      koboToNairaText(p.sellingPriceKobo, true),
      p.avgCostKobo === null ? "" : koboToNairaText(p.avgCostKobo, true),
      p.quantity,
      p.reorderLevel,
      STATUS_LABELS[p.status],
    ]),
  ];
  downloadTextFile(`depotpro-products-${toISODate()}.csv`, toCSV(table), "text/csv;charset=utf-8");
}

// Builds a plain, full table (no paging) in a hidden area that only shows
// when printing, then opens the print dialog.
function printList(root) {
  const rows = filterProducts(current.list, state);
  if (rows.length === 0) return showMessage(root, "There are no products to print.", true);

  let area = document.getElementById("print-area");
  if (!area) {
    area = document.createElement("div");
    area.id = "print-area";
    document.body.appendChild(area);
  }
  area.innerHTML = `
     ${getPrintHeaderHtml()}
    <h1>Product list</h1>
    <p>Printed on ${escapeHtml(toISODate())}</p>
    <table>
      <thead><tr><th>#</th><th>Product</th><th>Category</th><th>Brand</th><th>Selling price</th><th>Avg cost</th><th>Stock</th><th>Status</th></tr></thead>
      <tbody>${rows
        .map(
          (p, i) => `<tr><td>${i + 1}</td><td>${escapeHtml(p.name)}</td><td>${escapeHtml(p.category)}</td><td>${escapeHtml(p.brand)}</td>
          <td>${formatNaira(p.sellingPriceKobo)}</td><td>${p.avgCostKobo === null ? "—" : formatNaira(p.avgCostKobo)}</td>
          <td>${escapeHtml(formatQuantity(p.quantity, p.unit))}</td><td>${STATUS_LABELS[p.status]}</td></tr>`
        )
        .join("")}</tbody>
    </table>`;
  window.print();
}

// ==========================================================
// EVENTS
// "Event delegation": instead of a listener on every button, ONE listener on
// the page root catches every click and checks data-action to see what it was.
// The root is replaced on each full redraw, so listeners never pile up.
// ==========================================================
function wireEvents(container, root) {
  const findProduct = (id) => current.list.find((p) => p.id === id);

  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || target.disabled) return;

    switch (target.dataset.action) {
      case "add":
        openForm(container);
        break;
      case "edit":
        openForm(container, findProduct(target.dataset.id));
        break;
      case "view":
        openProductDetails(findProduct(target.dataset.id));
        break;
      case "delete":
        handleDelete(container, root, findProduct(target.dataset.id));
        break;
      case "export":
        exportCsv(root);
        break;
      case "print":
        printList(root);
        break;
      case "status":
        state.status = target.dataset.status;
        state.page = 1; // a new filter always starts from page 1
        refreshView(root);
        break;
      case "category-chip": {
        // Clicking the active category again clears the filter.
        const name = target.dataset.category;
        state.category = state.category === name ? "" : name;
        state.page = 1;
        root.querySelector("#filter-category").value = state.category;
        refreshView(root);
        break;
      }
      case "page":
        state.page = Number(target.dataset.page);
        refreshView(root);
        break;
      case "reset":
        Object.assign(state, { search: "", category: "", brand: "", status: "all", page: 1 });
        root.querySelector("#product-search").value = "";
        root.querySelector("#filter-category").value = "";
        root.querySelector("#filter-brand").value = "";
        refreshView(root);
        break;
    }
  });

  // Typing in the search box filters straight away.
  root.querySelector("#product-search").addEventListener("input", (event) => {
    state.search = event.target.value;
    state.page = 1;
    refreshView(root);
  });
  root.querySelector("#filter-category").addEventListener("change", (event) => {
    state.category = event.target.value;
    state.page = 1;
    refreshView(root);
  });
  root.querySelector("#filter-brand").addEventListener("change", (event) => {
    state.brand = event.target.value;
    state.page = 1;
    refreshView(root);
  });
}


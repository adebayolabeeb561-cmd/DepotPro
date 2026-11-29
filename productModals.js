import { openModal } from "./modal.js";
import { UNITS } from "../config.js";
import { getProductMovements } from "../services/productService.js";
import { getSettings } from "../services/settingsService.js";
import {
  escapeHtml,
  toISODate,
  parseNairaToKobo,
  koboToNairaText,
  formatNaira,
  formatNumber,
  formatQuantity,
  formatDisplayDate,
} from "../utils.js";

const datalist = (id, items) =>
  `<datalist id="${id}">${items.map((i) => `<option value="${escapeHtml(i)}"></option>`).join("")}</datalist>`;

// ==========================================================
// ADD / EDIT FORM
// "product" is null when adding. onSave(input) must save, and THROW an Error
// if it can't: the message is shown inside the form.
// ==========================================================
export function openProductForm({ product = null, categories, brands, onSave }) {
  const isEdit = product !== null;
  // The unit is locked once stock exists (see the rules in productService).
  const unitLocked = isEdit && product.hasHistory;
  const today = toISODate();

  const unitOptions = UNITS.map(
    (unit) =>
      `<option value="${unit}" ${product?.unit === unit ? "selected" : ""}>${unit[0].toUpperCase() + unit.slice(1)}</option>`
  ).join("");

  const openingSection = isEdit
    ? ""
    : `
      <fieldset class="form-section">
        <legend>Opening stock (optional)</legend>
        <p class="field-hint">
          Stock you already have. It is saved in the stock ledger as opening stock.
          Leave both boxes empty to add the product with no stock.
        </p>
        <div class="form-grid">
          <div class="field">
            <label for="pf-open-qty">Quantity</label>
            <input id="pf-open-qty" inputmode="numeric" placeholder="e.g. 50" />
          </div>
          <div class="field">
            <label for="pf-open-cost">Cost per unit (₦)</label>
            <input id="pf-open-cost" inputmode="decimal" placeholder="e.g. 4800" />
          </div>
          <div class="field">
            <label for="pf-open-date">Stock as at</label>
            <input id="pf-open-date" type="date" value="${today}" max="${today}" />
          </div>
        </div>
      </fieldset>`;

  const modal = openModal({
    title: isEdit ? "Edit Product" : "Add New Product",
    bodyHtml: `
      <form id="product-form" novalidate>
        <div class="error-banner" id="pf-error" hidden></div>

        <div class="form-grid">
          <div class="field field--full">
            <label for="pf-name">Product name</label>
            <input id="pf-name" maxlength="80" value="${escapeHtml(product?.name ?? "")}" placeholder="e.g. Pepsi 50cl" />
          </div>
          <div class="field">
            <label for="pf-category">Category</label>
            <input id="pf-category" list="pf-categories" maxlength="40" value="${escapeHtml(product?.category ?? "")}" placeholder="e.g. Drinks" />
            ${datalist("pf-categories", categories)}
          </div>
          <div class="field">
            <label for="pf-brand">Brand (optional)</label>
            <input id="pf-brand" list="pf-brands" maxlength="40" value="${escapeHtml(product?.brand ?? "")}" placeholder="e.g. Pepsi" />
            ${datalist("pf-brands", brands)}
          </div>
          <div class="field">
            <label for="pf-unit">Sold by the</label>
            <select id="pf-unit" ${unitLocked ? "disabled" : ""}>${unitOptions}</select>
            ${unitLocked ? '<span class="field-hint">Locked: stock already recorded.</span>' : ""}
          </div>
          <div class="field">
            <label for="pf-price">Selling price per unit (₦)</label>
            <input id="pf-price" inputmode="decimal" value="${product ? koboToNairaText(product.sellingPriceKobo) : ""}" placeholder="e.g. 5500" />
          </div>
          <div class="field">
            <label for="pf-reorder">Low-stock level</label>
            <input id="pf-reorder" inputmode="numeric" value="${product ? product.reorderLevel : getSettings().defaultLowStock}"
            <span class="field-hint">Status turns "Low Stock" at or below this quantity.</span>
          </div>
        </div>

        ${openingSection}

        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="pf-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? "Save Changes" : "Add Product"}</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#product-form");
  const errorBox = modal.body.querySelector("#pf-error");
  const field = (id) => form.querySelector("#" + id).value;

  // Turns the typed text into the clean values the service expects.
  // Money is converted to kobo HERE, at the edge, so the rest of the app only
  // ever sees whole numbers.
  function readForm() {
    const sellingPriceKobo = parseNairaToKobo(field("pf-price"));
    if (sellingPriceKobo === null) {
      throw new Error("Selling price must be an amount like 5500 or 5500.50.");
    }
    const reorderText = field("pf-reorder").trim();
    if (!/^\d+$/.test(reorderText)) {
      throw new Error("Low-stock level must be a whole number (0 or more).");
    }

    const input = {
      name: field("pf-name"),
      category: field("pf-category"),
      brand: field("pf-brand"),
      unit: unitLocked ? product.unit : field("pf-unit"), // disabled fields can't be read
      sellingPriceKobo,
      reorderLevel: Number(reorderText),
    };

    if (!isEdit) {
      const quantityText = field("pf-open-qty").trim();
      const costText = field("pf-open-cost").trim();
      if (quantityText || costText) {
        // One without the other is a mistake, so we say so instead of guessing.
        if (!/^\d+$/.test(quantityText)) throw new Error("Opening quantity must be a whole number.");
        const unitCostKobo = parseNairaToKobo(costText);
        if (unitCostKobo === null) throw new Error("Opening cost must be an amount like 4800 or 4800.50.");
        input.openingStock = {
          quantity: Number(quantityText),
          unitCostKobo,
          date: field("pf-open-date"),
        };
      }
    }
    return input;
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault(); // stop the browser reloading the page
    errorBox.hidden = true;
    try {
      onSave(readForm());
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
      modal.body.scrollTop = 0; // make sure the message is visible
    }
  });
  form.querySelector("#pf-cancel").addEventListener("click", modal.close);
}

// ==========================================================
// DETAILS VIEW (the eye button)
// ==========================================================
const MOVEMENT_LABELS = {
  purchase: "Purchase",
  opening_stock: "Opening stock",
  sale: "Sale",
  damage: "Damaged / missing",
  adjustment_in: "Adjustment (+)",
  adjustment_out: "Adjustment (−)",
  customer_return: "Customer return",
};
const STATUS_LABELS = { in: "In Stock", low: "Low Stock", out: "Out of Stock" };

export function openProductDetails(product) {
  const movements = getProductMovements(product.id, 10);

  const rows = movements
    .map((move) => {
      const sign = move.quantityChange > 0 ? "+" : ""; // negatives already show "-"
      return `
        <tr>
          <td>${formatDisplayDate(move.date)}</td>
          <td>${escapeHtml(MOVEMENT_LABELS[move.type] ?? move.type)}</td>
          <td class="num">${sign}${formatNumber(move.quantityChange)}</td>
          <td class="muted">${escapeHtml(move.reason ?? "")}</td>
        </tr>`;
    })
    .join("");

  const history = movements.length
    ? `<div class="table-scroll">
         <table class="data-table">
           <thead><tr><th>Date</th><th>Type</th><th class="num">Change</th><th>Note</th></tr></thead>
           <tbody>${rows}</tbody>
         </table>
       </div>`
    : `<p class="empty-state">No stock has been recorded for this product yet.</p>`;

  const detail = (label, value) =>
    `<div class="detail"><span class="detail-label">${label}</span><span class="detail-value">${value}</span></div>`;

  openModal({
    title: product.name,
    wide: true,
    bodyHtml: `
      <div class="detail-grid">
        ${detail("Category", escapeHtml(product.category))}
        ${detail("Brand", escapeHtml(product.brand || "—"))}
        ${detail("Sold by the", escapeHtml(product.unit))}
        ${detail("Selling price", formatNaira(product.sellingPriceKobo))}
        ${detail("Average cost", product.avgCostKobo === null ? "—" : formatNaira(product.avgCostKobo))}
        ${detail("In stock now", escapeHtml(formatQuantity(product.quantity, product.unit)))}
        ${detail("Stock value", formatNaira(product.stockValueKobo))}
        ${detail("Status", `${STATUS_LABELS[product.status]} (low at ${formatNumber(product.reorderLevel)} or less)`)}
      </div>
      <h3 class="subheading">Recent stock movements</h3>
      ${history}`,
  });
}
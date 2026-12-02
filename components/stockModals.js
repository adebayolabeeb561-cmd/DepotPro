import { openModal } from "./modal.js";
import { toISODate, formatQuantity, escapeHtml } from "../utils.js";

// The three kinds of adjustment. "sign" says whether stock goes up (+1) or down (-1).
const TYPES = {
  damage: { label: "Damaged or missing (reduces stock)", kind: "damage", sign: -1 },
  found: { label: "Stock count: found extra (adds stock)", kind: "adjustment", sign: 1 },
  surplus: { label: "Stock count: system shows too much (reduces stock)", kind: "adjustment", sign: -1 },
};

// products = active products from getProductList() (they carry "quantity", the stock now).
// onSave({ date, productId, quantityChange, kind, reason }) must save, and THROW an
// Error if it can't: the message appears inside the form and the form stays open.
export function openAdjustmentForm({ products, productId = "", onSave }) {
  const today = toISODate();
  const productById = new Map(products.map((p) => [p.id, p]));

  const productOptions = products
    .map(
      (p) =>
        `<option value="${p.id}" ${p.id === productId ? "selected" : ""}>${escapeHtml(p.name)} (${escapeHtml(p.unit)})</option>`
    )
    .join("");
  const typeOptions = Object.entries(TYPES)
    .map(([key, type]) => `<option value="${key}">${escapeHtml(type.label)}</option>`)
    .join("");

  const modal = openModal({
    title: "Adjust Stock",
    bodyHtml: `
      <form id="adjust-form" novalidate>
        <div class="error-banner" id="adj-error" hidden></div>
        <p class="modal-text">
          Use this for damaged or missing stock and for corrections after a stock count.
          Entries can't be edited or deleted later: if one is wrong, record the opposite adjustment.
          Damaged or missing stock counts as a loss in your profit figures.
        </p>
        <div class="form-grid">
          <div class="field field--full">
            <label for="adj-product">Product</label>
            <select id="adj-product"><option value="">Select product…</option>${productOptions}</select>
          </div>
          <div class="field field--full">
            <label for="adj-type">What happened?</label>
            <select id="adj-type">${typeOptions}</select>
          </div>
          <div class="field">
            <label for="adj-qty">Quantity</label>
            <input id="adj-qty" inputmode="numeric" placeholder="e.g. 2" />
          </div>
          <div class="field">
            <label for="adj-date">Date</label>
            <input id="adj-date" type="date" value="${today}" max="${today}" />
          </div>
          <div class="field field--full">
            <label for="adj-reason">Reason</label>
            <input id="adj-reason" maxlength="120" placeholder="e.g. Crates broken while offloading" />
          </div>
        </div>
        <p class="preview-box" id="adj-preview"></p>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="adj-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Record Adjustment</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#adjust-form");
  const errorBox = modal.body.querySelector("#adj-error");
  const preview = form.querySelector("#adj-preview");

  // Shows the stock now and what it will be after this adjustment.
  function updatePreview() {
    const product = productById.get(form.querySelector("#adj-product").value);
    if (!product) {
      preview.textContent = "";
      return;
    }
    const qtyText = form.querySelector("#adj-qty").value.trim();
    const quantity = /^\d+$/.test(qtyText) ? Number(qtyText) : 0;
    const change = quantity * TYPES[form.querySelector("#adj-type").value].sign;
    preview.textContent =
      `Stock now: ${formatQuantity(product.quantity, product.unit)}` +
      (quantity > 0 ? `  →  after: ${formatQuantity(product.quantity + change, product.unit)}` : "");
  }
  form.addEventListener("input", updatePreview);
  form.addEventListener("change", updatePreview);
  updatePreview();

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      const product = productById.get(form.querySelector("#adj-product").value);
      if (!product) throw new Error("Choose a product.");
      const qtyText = form.querySelector("#adj-qty").value.trim();
      if (!/^\d+$/.test(qtyText) || Number(qtyText) === 0) {
        throw new Error("Quantity must be a whole number above 0.");
      }
      const type = TYPES[form.querySelector("#adj-type").value];
      onSave({
        date: form.querySelector("#adj-date").value,
        productId: product.id,
        quantityChange: type.sign * Number(qtyText),
        kind: type.kind,
        reason: form.querySelector("#adj-reason").value,
      });
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
  form.querySelector("#adj-cancel").addEventListener("click", modal.close);
}
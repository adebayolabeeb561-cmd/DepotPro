import { openModal } from "./modal.js";
import { PAYMENT_LABELS } from "../config.js";
import {
  toISODate,
  formatNaira,
  formatQuantity,
  formatDisplayDate,
  formatTime,
  escapeHtml,
} from "../utils.js";

// ==========================================================
// NEW SUPPLIER FORM
// onSave({ name, phone }) must save and THROW an Error if it can't: the
// message appears in the form and the form stays open.
// ==========================================================
export function openSupplierForm({ onSave }) {
  const modal = openModal({
    title: "New Supplier",
    bodyHtml: `
      <form id="supplier-form" novalidate>
        <div class="error-banner" id="su-error" hidden></div>
        <div class="form-grid">
          <div class="field field--full">
            <label for="su-name">Supplier name</label>
            <input id="su-name" maxlength="80" placeholder="e.g. Dangote Distributors" />
          </div>
          <div class="field field--full">
            <label for="su-phone">Phone (optional)</label>
            <input id="su-phone" inputmode="tel" maxlength="20" placeholder="e.g. 0803 000 0000" />
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="su-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Add Supplier</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#supplier-form");
  const errorBox = modal.body.querySelector("#su-error");

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      onSave({
        name: form.querySelector("#su-name").value,
        phone: form.querySelector("#su-phone").value,
      });
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
  form.querySelector("#su-cancel").addEventListener("click", modal.close);
}

// ==========================================================
// PURCHASE DETAILS
// onVoid() starts the void flow; the page supplies it.
// ==========================================================
export function openPurchaseDetails(purchase, { heading, onVoid }) {
  const rows = purchase.lines
    .map(
      (line) => `
      <tr>
        <td>${escapeHtml(line.productName)}</td>
        <td class="num">${escapeHtml(formatQuantity(line.quantity, line.unit))}</td>
        <td class="num">${formatNaira(line.unitCostKobo)}</td>
        <td class="num">${formatNaira(line.lineTotalKobo)}</td>
      </tr>`
    )
    .join("");

  const detail = (label, value) =>
    `<div class="detail"><span class="detail-label">${label}</span><span class="detail-value">${value}</span></div>`;

  // Show the entry time only when the purchase was recorded on its own date
  // (a backdated purchase's entry time would be misleading).
  const sameDay = toISODate(new Date(purchase.createdAt)) === purchase.date;
  const dateText = formatDisplayDate(purchase.date) + (sameDay ? `, ${formatTime(purchase.createdAt)}` : "");

  const voidNotice = purchase.voided
    ? `<div class="error-banner">
         Voided on ${escapeHtml(new Date(purchase.voidedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }))}.
         Reason: ${escapeHtml(purchase.voidReason ?? "")}
       </div>`
    : "";

  let footer = "";
  if (!purchase.voided) {
    footer = purchase.voidBlockedReason
      ? `<p class="field-hint">Can't be voided: ${escapeHtml(purchase.voidBlockedReason)}</p>`
      : `<button type="button" class="btn btn-danger" id="pd-void">Void purchase</button>`;
  }

  const modal = openModal({
    title: heading ?? `Purchase ${purchase.purchaseNo || "(no number)"}`,
    wide: true,
    bodyHtml: `
      ${voidNotice}
      <div class="detail-grid">
        ${detail("Purchase no.", escapeHtml(purchase.purchaseNo || "—"))}
        ${detail("Date", escapeHtml(dateText))}
        ${detail("Supplier", escapeHtml(purchase.supplierName))}
        ${detail("Payment method", escapeHtml(PAYMENT_LABELS[purchase.paymentMethod] ?? "Not recorded"))}
        ${detail("Supplier invoice no.", escapeHtml(purchase.reference || "—"))}
        ${detail("Total", formatNaira(purchase.totalKobo))}
        ${purchase.notes ? detail("Notes", escapeHtml(purchase.notes)) : ""}
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Product</th><th class="num">Quantity</th><th class="num">Cost per unit</th><th class="num">Line total</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="form-actions">
        ${footer}
        <button type="button" class="btn btn-primary" id="pd-close">Close</button>
      </div>`,
  });

  modal.body.querySelector("#pd-close").addEventListener("click", modal.close);
  const voidButton = modal.body.querySelector("#pd-void");
  if (voidButton) voidButton.addEventListener("click", onVoid);
}

// ==========================================================
// VOID FORM (a reason is required so the history explains itself)
// ==========================================================
export function openPurchaseVoidForm(purchase, onConfirm) {
  const modal = openModal({
    title: "Void purchase",
    bodyHtml: `
      <form id="void-form" novalidate>
        <div class="error-banner" id="vo-error" hidden></div>
        <p class="modal-text">
          Void purchase <strong>${escapeHtml(purchase.purchaseNo || "(no number)")}</strong>
          (${escapeHtml(formatNaira(purchase.totalKobo))} from ${escapeHtml(purchase.supplierName)})?
          Its stock is removed and average costs return to what they were before it.
          The record stays on file, marked as voided. This cannot be undone.
        </p>
        <div class="field">
          <label for="vo-reason">Reason</label>
          <input id="vo-reason" maxlength="120" placeholder="e.g. Entered the wrong quantity" />
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="vo-cancel">Cancel</button>
          <button type="submit" class="btn btn-danger">Void purchase</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#void-form");
  const errorBox = modal.body.querySelector("#vo-error");

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      onConfirm(form.querySelector("#vo-reason").value);
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
  form.querySelector("#vo-cancel").addEventListener("click", modal.close);
}
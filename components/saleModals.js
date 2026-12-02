import { openModal } from "./modal.js";
import { PAYMENT_LABELS } from "../config.js";
import { toISODate, formatNaira, formatQuantity, formatDisplayDate, formatTime, escapeHtml } from "../utils.js";

// ==========================================================
// NEW CUSTOMER FORM
// onSave({ name, phone }) must save and THROW an Error if it can't: the
// message appears in the form and the form stays open.
// ==========================================================
export function openCustomerForm({ onSave }) {
  const modal = openModal({
    title: "New Customer",
    bodyHtml: `
      <form id="customer-form" novalidate>
        <div class="error-banner" id="cu-error" hidden></div>
        <div class="form-grid">
          <div class="field field--full">
            <label for="cu-name">Customer name</label>
            <input id="cu-name" maxlength="80" placeholder="e.g. Mama Chinedu Stores" />
          </div>
          <div class="field field--full">
            <label for="cu-phone">Phone (optional)</label>
            <input id="cu-phone" inputmode="tel" maxlength="20" placeholder="e.g. 0803 000 0000" />
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="cu-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Add Customer</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#customer-form");
  const errorBox = modal.body.querySelector("#cu-error");

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      onSave({
        name: form.querySelector("#cu-name").value,
        phone: form.querySelector("#cu-phone").value,
      });
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
  form.querySelector("#cu-cancel").addEventListener("click", modal.close);
}

// ==========================================================
// SALE DETAILS / RECEIPT
// onPrint() prints the receipt. onVoid() starts the void flow. Both are
// supplied by the page, so this file only has to display things.
// ==========================================================
export function openSaleDetails(sale, { heading, onPrint, onVoid }) {
  const rows = sale.lines
    .map(
      (line) => `
      <tr>
        <td>${escapeHtml(line.productName)}</td>
        <td class="num">${escapeHtml(formatQuantity(line.quantity, line.unit))}</td>
        <td class="num">${formatNaira(line.unitPriceKobo)}</td>
        <td class="num">${formatNaira(line.lineTotalKobo)}</td>
      </tr>`
    )
    .join("");

  const detail = (label, value) =>
    `<div class="detail"><span class="detail-label">${label}</span><span class="detail-value">${value}</span></div>`;

  // Show the time only when the sale was recorded on its own date (a
  // backdated sale's entry time would be misleading).
  const recordedSameDay = toISODate(new Date(sale.createdAt)) === sale.date;
  const dateText = formatDisplayDate(sale.date) + (recordedSameDay ? `, ${formatTime(sale.createdAt)}` : "");

  const voidNotice = sale.voided
    ? `<div class="error-banner">This sale was voided. Reason: ${escapeHtml(sale.voidReason ?? "")}</div>`
    : "";

  let footer = "";
  if (!sale.voided) {
    footer = sale.voidBlockedReason
      ? `<p class="field-hint">Can't be voided: ${escapeHtml(sale.voidBlockedReason)}</p>`
      : `<button type="button" class="btn btn-danger" id="sd-void">Void sale</button>`;
  }

  const modal = openModal({
    title: heading ?? `Invoice ${sale.invoiceNo || "(no number)"}`,
    wide: true,
    bodyHtml: `
      ${voidNotice}
      <div class="detail-grid">
        ${detail("Invoice no.", escapeHtml(sale.invoiceNo || "—"))}
        ${detail("Date", escapeHtml(dateText))}
        ${detail("Customer", escapeHtml(sale.customerName))}
        ${detail("Payment method", escapeHtml(PAYMENT_LABELS[sale.paymentMethod] ?? sale.paymentMethod))}
        ${detail("Total", formatNaira(sale.totalKobo))}
        ${detail("Paid at the time", formatNaira(sale.amountPaidKobo))}
        ${detail("Unpaid at the time", formatNaira(sale.balanceKobo))}
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>Product</th><th class="num">Quantity</th><th class="num">Price</th><th class="num">Line total</th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div class="form-actions">
        ${footer}
        <button type="button" class="btn btn-secondary" id="sd-print">Print receipt</button>
        <button type="button" class="btn btn-primary" id="sd-close">Close</button>
      </div>`,
  });

  modal.body.querySelector("#sd-print").addEventListener("click", onPrint);
  modal.body.querySelector("#sd-close").addEventListener("click", modal.close);
  const voidButton = modal.body.querySelector("#sd-void");
  if (voidButton) voidButton.addEventListener("click", onVoid);
}

// ==========================================================
// VOID FORM (a reason is required so the history explains itself)
// ==========================================================
export function openSaleVoidForm(sale, onConfirm) {
  const modal = openModal({
    title: "Void sale",
    bodyHtml: `
      <form id="void-sale-form" novalidate>
        <div class="error-banner" id="vs-error" hidden></div>
        <p class="modal-text">
          Void invoice <strong>${escapeHtml(sale.invoiceNo || "(no number)")}</strong>
          for ${escapeHtml(formatNaira(sale.totalKobo))}? The stock goes back on the shelf and any
          unpaid amount is removed from the customer's balance. The record stays on file, marked
          as voided. This cannot be undone.
        </p>
        <div class="field">
          <label for="vs-reason">Reason</label>
          <input id="vs-reason" maxlength="120" placeholder="e.g. Customer cancelled the order" />
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="vs-cancel">Cancel</button>
          <button type="submit" class="btn btn-danger">Void sale</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#void-sale-form");
  const errorBox = modal.body.querySelector("#vs-error");

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      onConfirm(form.querySelector("#vs-reason").value);
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
  form.querySelector("#vs-cancel").addEventListener("click", modal.close);
}
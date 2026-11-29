import { openModal } from "./modal.js";
import {
  CUSTOMER_TYPES,
  CUSTOMER_TYPE_LABELS,
  CUSTOMER_PAYMENT_METHODS,
  PAYMENT_LABELS,
} from "../config.js";
import {
  toISODate,
  parseNairaToKobo,
  koboToNairaText,
  formatNaira,
  formatQuantity,
  formatDisplayDate,
  escapeHtml,
} from "../utils.js";

// ==========================================================
// ADD / EDIT CUSTOMER
// onSave(input) must save, and THROW an Error if it can't: the message
// appears inside the form and the form stays open.
// ==========================================================
export function openCustomerEditor({ customer = null, onSave }) {
  const isEdit = customer !== null;
  const typeOptions = CUSTOMER_TYPES.map(
    (type) =>
      `<option value="${type}" ${customer?.type === type ? "selected" : ""}>${CUSTOMER_TYPE_LABELS[type]}</option>`
  ).join("");

  const modal = openModal({
    title: isEdit ? "Edit Customer" : "Add Customer",
    bodyHtml: `
      <form id="customer-editor" novalidate>
        <div class="error-banner" id="ce-error" hidden></div>
        <div class="form-grid">
          <div class="field field--full">
            <label for="ce-name">Customer name</label>
            <input id="ce-name" maxlength="80" value="${escapeHtml(customer?.name ?? "")}" placeholder="e.g. Mama Chinedu Stores" />
          </div>
          <div class="field">
            <label for="ce-phone">Phone (optional)</label>
            <input id="ce-phone" inputmode="tel" maxlength="20" value="${escapeHtml(customer?.phone ?? "")}" placeholder="e.g. 0803 000 0000" />
          </div>
          <div class="field">
            <label for="ce-type">Customer type</label>
            <select id="ce-type">${typeOptions}</select>
          </div>
          <div class="field field--full">
            <label for="ce-notes">Notes (optional)</label>
            <input id="ce-notes" maxlength="200" value="${escapeHtml(customer?.notes ?? "")}" placeholder="e.g. Pays every Friday" />
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="ce-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">${isEdit ? "Save Changes" : "Add Customer"}</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#customer-editor");
  const errorBox = modal.body.querySelector("#ce-error");

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      onSave({
        name: form.querySelector("#ce-name").value,
        phone: form.querySelector("#ce-phone").value,
        type: form.querySelector("#ce-type").value,
        notes: form.querySelector("#ce-notes").value,
      });
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
  form.querySelector("#ce-cancel").addEventListener("click", modal.close);
}

// ==========================================================
// RECORD A DEBT PAYMENT
// onSave({ date, amountKobo, method, note }) must save or throw.
// ==========================================================
export function openPaymentForm({ customer, onSave }) {
  const today = toISODate();
  const methodOptions = CUSTOMER_PAYMENT_METHODS.map(
    (method) => `<option value="${method}">${PAYMENT_LABELS[method]}</option>`
  ).join("");

  const modal = openModal({
    title: "Record Payment",
    bodyHtml: `
      <form id="payment-form" novalidate>
        <div class="error-banner" id="pf-error" hidden></div>
        <p class="modal-text">
          <strong>${escapeHtml(customer.name)}</strong> currently owes
          <strong>${formatNaira(customer.balanceKobo)}</strong>.
        </p>
        <div class="form-grid">
          <div class="field">
            <label for="pay-amount">Amount paid (₦)</label>
            <input id="pay-amount" inputmode="decimal" placeholder="e.g. 5000" />
            <button type="button" class="link-btn link-btn--left" id="pay-full">Pay full balance</button>
          </div>
          <div class="field">
            <label for="pay-date">Payment date</label>
            <input id="pay-date" type="date" value="${today}" max="${today}" />
          </div>
          <div class="field">
            <label for="pay-method">Paid by</label>
            <select id="pay-method">${methodOptions}</select>
          </div>
          <div class="field">
            <label for="pay-note">Note (optional)</label>
            <input id="pay-note" maxlength="120" placeholder="e.g. Part payment" />
          </div>
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="pay-cancel">Cancel</button>
          <button type="submit" class="btn btn-primary">Record Payment</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#payment-form");
  const errorBox = modal.body.querySelector("#pf-error");

  form.querySelector("#pay-full").addEventListener("click", () => {
    form.querySelector("#pay-amount").value = koboToNairaText(customer.balanceKobo);
  });

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      // Money is converted to kobo HERE, at the edge.
      const amountKobo = parseNairaToKobo(form.querySelector("#pay-amount").value);
      if (amountKobo === null || amountKobo === 0) {
        throw new Error("Amount must be above 0, like 5000 or 5000.50.");
      }
      onSave({
        date: form.querySelector("#pay-date").value,
        amountKobo,
        method: form.querySelector("#pay-method").value,
        note: form.querySelector("#pay-note").value,
      });
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
  form.querySelector("#pay-cancel").addEventListener("click", modal.close);
}

// ==========================================================
// FULL PROFILE
// handlers: { onEdit, onPay, onToggleActive, onVoidPayment(payment) }
// ==========================================================
export function openCustomerProfile(customer, profile, handlers) {
  const detail = (label, value) =>
    `<div class="detail"><span class="detail-label">${label}</span><span class="detail-value">${value}</span></div>`;

  const salesRows = profile.sales
    .map((sale) => {
      const first = sale.items[0];
      const extra = sale.items.length - 1;
      const items =
        `${escapeHtml(first.name)} × ${escapeHtml(formatQuantity(first.quantity, first.unit))}` +
        (extra > 0 ? ` <span class="muted">+${extra} more</span>` : "");
      return `
        <tr class="${sale.voided ? "row-voided" : ""}">
          <td>${formatDisplayDate(sale.date)}</td>
          <td>${sale.invoiceNo ? escapeHtml(sale.invoiceNo) : '<span class="muted">—</span>'}</td>
          <td>${items}</td>
          <td class="num">${formatNaira(sale.totalKobo)}</td>
          <td class="num">${formatNaira(sale.amountPaidKobo)}${sale.voided ? ' <span class="status status--out">Voided</span>' : ""}</td>
        </tr>`;
    })
    .join("");

  const paymentRows = profile.payments
    .map(
      (payment) => `
      <tr class="${payment.voided ? "row-voided" : ""}">
        <td>${formatDisplayDate(payment.date)}</td>
        <td class="num">${formatNaira(payment.amountKobo)}</td>
        <td>${escapeHtml(PAYMENT_LABELS[payment.method] ?? "—")}</td>
        <td class="muted">${escapeHtml(payment.voided ? `Voided: ${payment.voidReason ?? ""}` : payment.note)}</td>
        <td>${payment.voided ? "" : `<button type="button" class="btn-view" data-void-payment="${payment.id}">Void</button>`}</td>
      </tr>`
    )
    .join("");

  const canPay = customer.isActive && customer.balanceKobo > 0;

  const modal = openModal({
    title: customer.name,
    wide: true,
    bodyHtml: `
      <div class="detail-grid">
        ${detail("Type", escapeHtml(CUSTOMER_TYPE_LABELS[customer.type] ?? customer.type))}
        ${detail("Status", customer.isActive ? "Active" : "Inactive")}
        ${detail("Phone", escapeHtml(customer.phone || "N/A"))}
        ${detail("Customer since", formatDisplayDate(customer.sinceDate))}
        ${detail("Total purchases", formatNaira(customer.totalKobo))}
        ${detail("Last purchase", customer.lastSaleDate ? formatDisplayDate(customer.lastSaleDate) : "—")}
        ${detail("Balance owed", formatNaira(Math.max(customer.balanceKobo, 0)))}
        ${customer.notes ? detail("Notes", escapeHtml(customer.notes)) : ""}
      </div>

      <h3 class="subheading">Latest sales</h3>
      ${
        profile.sales.length
          ? `<div class="table-scroll"><table class="data-table">
               <thead><tr><th>Date</th><th>Invoice</th><th>Items</th><th class="num">Total</th><th class="num">Paid at sale</th></tr></thead>
               <tbody>${salesRows}</tbody>
             </table></div>`
          : `<p class="empty-state">No sales to this customer yet.</p>`
      }

      <h3 class="subheading profile-gap">Payments received</h3>
      ${
        profile.payments.length
          ? `<div class="table-scroll"><table class="data-table">
               <thead><tr><th>Date</th><th class="num">Amount</th><th>Paid by</th><th>Note</th><th></th></tr></thead>
               <tbody>${paymentRows}</tbody>
             </table></div>`
          : `<p class="empty-state">No debt payments recorded yet.</p>`
      }

      <div class="form-actions">
        ${canPay ? `<button type="button" class="btn btn-primary" id="cp-pay">Record Payment</button>` : ""}
        <button type="button" class="btn btn-secondary" id="cp-edit">Edit</button>
        <button type="button" class="btn btn-secondary" id="cp-toggle">${customer.isActive ? "Make inactive" : "Reactivate"}</button>
        <button type="button" class="btn btn-secondary" id="cp-close">Close</button>
      </div>`,
  });

  const body = modal.body;
  body.querySelector("#cp-close").addEventListener("click", modal.close);
  body.querySelector("#cp-edit").addEventListener("click", handlers.onEdit);
  body.querySelector("#cp-toggle").addEventListener("click", handlers.onToggleActive);
  body.querySelector("#cp-pay")?.addEventListener("click", handlers.onPay);

  // One listener for every "Void" button in the payments table.
  body.addEventListener("click", (event) => {
    const button = event.target.closest("[data-void-payment]");
    if (!button) return;
    const payment = profile.payments.find((p) => p.id === button.dataset.voidPayment);
    if (payment) handlers.onVoidPayment(payment);
  });
}

// ==========================================================
// VOID A PAYMENT (a reason is required so the history explains itself)
// ==========================================================
export function openPaymentVoidForm(payment, customerName, onConfirm) {
  const modal = openModal({
    title: "Void payment",
    bodyHtml: `
      <form id="pv-form" novalidate>
        <div class="error-banner" id="pv-error" hidden></div>
        <p class="modal-text">
          Void the ${escapeHtml(formatNaira(payment.amountKobo))} payment from
          <strong>${escapeHtml(customerName)}</strong> on ${escapeHtml(formatDisplayDate(payment.date))}?
          The amount is added back to what they owe. The record stays on file, marked as voided.
          This cannot be undone.
        </p>
        <div class="field">
          <label for="pv-reason">Reason</label>
          <input id="pv-reason" maxlength="120" placeholder="e.g. Entered the wrong amount" />
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="pv-cancel">Cancel</button>
          <button type="submit" class="btn btn-danger">Void payment</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#pv-form");
  const errorBox = modal.body.querySelector("#pv-error");

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      onConfirm(form.querySelector("#pv-reason").value);
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
  form.querySelector("#pv-cancel").addEventListener("click", modal.close);
}
import { openModal } from "./modal.js";
import { PAYMENT_LABELS } from "../config.js";
import { toISODate, formatNaira, formatDisplayDate, formatTime, escapeHtml } from "../utils.js";

// ==========================================================
// EXPENSE DETAILS
// onVoid() starts the void flow; the page supplies it.
// ==========================================================
export function openExpenseDetails(expense, { heading, onVoid }) {
  const detail = (label, value) =>
    `<div class="detail"><span class="detail-label">${label}</span><span class="detail-value">${value}</span></div>`;

  // Show the entry time only when the expense was recorded on its own date
  // (a backdated expense's entry time would be misleading).
  const sameDay = toISODate(new Date(expense.createdAt)) === expense.date;
  const dateText = formatDisplayDate(expense.date) + (sameDay ? `, ${formatTime(expense.createdAt)}` : "");

  const voidNotice = expense.voided
    ? `<div class="error-banner">
         Voided on ${escapeHtml(new Date(expense.voidedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }))}.
         Reason: ${escapeHtml(expense.voidReason ?? "")}
       </div>`
    : "";

  const modal = openModal({
    title: heading ?? `Expense ${expense.expenseNo || ""}`.trim(),
    bodyHtml: `
      ${voidNotice}
      <div class="detail-grid">
        ${detail("Expense no.", escapeHtml(expense.expenseNo || "—"))}
        ${detail("Date", escapeHtml(dateText))}
        ${detail("Category", escapeHtml(expense.category))}
        ${detail("Amount", formatNaira(expense.amountKobo))}
        ${detail("Payment method", escapeHtml(PAYMENT_LABELS[expense.paymentMethod] ?? "Not recorded"))}
        ${detail("Description", escapeHtml(expense.description))}
      </div>
      <div class="form-actions">
        ${expense.voided ? "" : `<button type="button" class="btn btn-danger" id="ed-void">Void expense</button>`}
        <button type="button" class="btn btn-primary" id="ed-close">Close</button>
      </div>`,
  });

  modal.body.querySelector("#ed-close").addEventListener("click", modal.close);
  const voidButton = modal.body.querySelector("#ed-void");
  if (voidButton) voidButton.addEventListener("click", onVoid);
}

// ==========================================================
// VOID FORM (a reason is required so the history explains itself)
// ==========================================================
export function openExpenseVoidForm(expense, onConfirm) {
  const modal = openModal({
    title: "Void expense",
    bodyHtml: `
      <form id="void-expense-form" novalidate>
        <div class="error-banner" id="ve-error" hidden></div>
        <p class="modal-text">
          Void <strong>${escapeHtml(expense.description)}</strong> (${escapeHtml(formatNaira(expense.amountKobo))}
          on ${escapeHtml(formatDisplayDate(expense.date))})? It stops counting in your expenses and profit
          figures. The record stays on file, marked as voided. This cannot be undone.
        </p>
        <div class="field">
          <label for="ve-reason">Reason</label>
          <input id="ve-reason" maxlength="120" placeholder="e.g. Entered the wrong amount" />
        </div>
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="ve-cancel">Cancel</button>
          <button type="submit" class="btn btn-danger">Void expense</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#void-expense-form");
  const errorBox = modal.body.querySelector("#ve-error");

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      onConfirm(form.querySelector("#ve-reason").value);
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
  form.querySelector("#ve-cancel").addEventListener("click", modal.close);
}
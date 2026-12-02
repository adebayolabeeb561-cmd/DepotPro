import { openModal } from "./modal.js";
import { ACCOUNT_LABELS, MONEY_IN_PURPOSES, MONEY_OUT_PURPOSES } from "../config.js";
import {
  toISODate,
  parseNairaToKobo,
  formatNaira,
  formatDisplayDate,
  formatTime,
  escapeHtml,
} from "../utils.js";

const accountOptions = () =>
  Object.entries(ACCOUNT_LABELS).map(([key, label]) => `<option value="${key}">${label}</option>`).join("");

// Typed text -> kobo. Money is converted HERE, at the edge.
function readAmount(text) {
  const kobo = parseNairaToKobo(text);
  if (kobo === null || kobo === 0) throw new Error("Amount must be above 0, like 5000 or 5000.50.");
  return kobo;
}

// ONE helper builds every form on this page: heading, error box, fields,
// Cancel / Submit. onSubmit(form) must save and THROW an Error if it can't:
// the message appears in the form and the form stays open.
function openFormModal({ title, intro = "", fieldsHtml, submitLabel, danger = false, onSubmit }) {
  const modal = openModal({
    title,
    bodyHtml: `
      <form id="acct-form" novalidate>
        <div class="error-banner" id="acct-error" hidden></div>
        ${intro ? `<p class="modal-text">${intro}</p>` : ""}
        ${fieldsHtml}
        <div class="form-actions">
          <button type="button" class="btn btn-secondary" id="acct-cancel">Cancel</button>
          <button type="submit" class="btn ${danger ? "btn-danger" : "btn-primary"}">${escapeHtml(submitLabel)}</button>
        </div>
      </form>`,
  });

  const form = modal.body.querySelector("#acct-form");
  const errorBox = modal.body.querySelector("#acct-error");
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    errorBox.hidden = true;
    try {
      onSubmit(form);
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
  form.querySelector("#acct-cancel").addEventListener("click", modal.close);
  return { modal, form };
}

// ==========================================================
// OPENING BALANCE
// ==========================================================
export function openOpeningForm({ defaultDate, onSave }) {
  const today = toISODate();
  openFormModal({
    title: "Set Opening Balance",
    intro:
      "The money you already had in an account before you started recording in DepotPro. " +
      "Set it once per account, dated on or before your first recorded transaction.",
    fieldsHtml: `
      <div class="form-grid">
        <div class="field">
          <label for="ob-account">Account</label>
          <select id="ob-account">${accountOptions()}</select>
        </div>
        <div class="field">
          <label for="ob-amount">Amount (₦)</label>
          <input id="ob-amount" inputmode="decimal" placeholder="e.g. 300000" />
        </div>
        <div class="field field--full">
          <label for="ob-date">As at</label>
          <input id="ob-date" type="date" value="${defaultDate || today}" max="${today}" />
        </div>
      </div>`,
    submitLabel: "Save Opening Balance",
    onSubmit: (form) =>
      onSave({
        account: form.querySelector("#ob-account").value,
        amountKobo: readAmount(form.querySelector("#ob-amount").value),
        date: form.querySelector("#ob-date").value,
      }),
  });
}

// ==========================================================
// MONEY IN / MONEY OUT (not sales, purchases or expenses)
// ==========================================================
export function openMoneyForm({ direction, onSave }) {
  const isIn = direction === "in";
  const today = toISODate();
  const purposes = (isIn ? MONEY_IN_PURPOSES : MONEY_OUT_PURPOSES)
    .map((p) => `<option value="${escapeHtml(p)}">${escapeHtml(p)}</option>`)
    .join("");

  openFormModal({
    title: isIn ? "Record Money In" : "Record Money Out",
    intro:
      (isIn
        ? "Money received that is not a sale or a customer payment (those are recorded on their own pages). "
        : "Money paid out that is not a purchase or an expense (those are recorded on their own pages). ") +
      "It is <strong>not</strong> counted as profit or as an expense.",
    fieldsHtml: `
      <div class="form-grid">
        <div class="field">
          <label for="mn-account">${isIn ? "Received into" : "Paid from"}</label>
          <select id="mn-account">${accountOptions()}</select>
        </div>
        <div class="field">
          <label for="mn-purpose">What is it?</label>
          <select id="mn-purpose">${purposes}</select>
        </div>
        <div class="field">
          <label for="mn-amount">Amount (₦)</label>
          <input id="mn-amount" inputmode="decimal" placeholder="e.g. 50000" />
        </div>
        <div class="field">
          <label for="mn-date">Date</label>
          <input id="mn-date" type="date" value="${today}" max="${today}" />
        </div>
        <div class="field field--full">
          <label for="mn-description">Description</label>
          <input id="mn-description" maxlength="100" placeholder="e.g. Cash added by the owner" />
        </div>
      </div>`,
    submitLabel: isIn ? "Record Money In" : "Record Money Out",
    onSubmit: (form) =>
      onSave({
        account: form.querySelector("#mn-account").value,
        purpose: form.querySelector("#mn-purpose").value,
        amountKobo: readAmount(form.querySelector("#mn-amount").value),
        date: form.querySelector("#mn-date").value,
        description: form.querySelector("#mn-description").value,
      }),
  });
}

// ==========================================================
// TRANSFER BETWEEN ACCOUNTS (balances = { cash, bank } in kobo)
// ==========================================================
export function openTransferForm({ balances, onSave }) {
  const today = toISODate();
  const options = Object.entries(ACCOUNT_LABELS)
    .map(([key, label]) => `<option value="${key}">${label} (${formatNaira(balances[key])})</option>`)
    .join("");
  const otherOf = (key) => (key === "cash" ? "bank" : "cash");

  const { form } = openFormModal({
    title: "Transfer Funds",
    intro: "Move money between Cash and Bank (for example, cash banked, or cash withdrawn). Your total balance doesn't change.",
    fieldsHtml: `
      <div class="form-grid">
        <div class="field">
          <label for="tf-from">From</label>
          <select id="tf-from">${options}</select>
        </div>
        <div class="field">
          <label>To</label>
          <div class="static-field" id="tf-to"></div>
        </div>
        <div class="field">
          <label for="tf-amount">Amount (₦)</label>
          <input id="tf-amount" inputmode="decimal" placeholder="e.g. 200000" />
        </div>
        <div class="field">
          <label for="tf-date">Date</label>
          <input id="tf-date" type="date" value="${today}" max="${today}" />
        </div>
        <div class="field field--full">
          <label for="tf-note">Note (optional)</label>
          <input id="tf-note" maxlength="100" placeholder="e.g. Cash banked" />
        </div>
      </div>`,
    submitLabel: "Transfer",
    onSubmit: (formElement) => {
      const fromAccount = formElement.querySelector("#tf-from").value;
      onSave({
        fromAccount,
        toAccount: otherOf(fromAccount),
        amountKobo: readAmount(formElement.querySelector("#tf-amount").value),
        date: formElement.querySelector("#tf-date").value,
        note: formElement.querySelector("#tf-note").value,
      });
    },
  });

  const showTarget = () => {
    form.querySelector("#tf-to").textContent = ACCOUNT_LABELS[otherOf(form.querySelector("#tf-from").value)];
  };
  form.querySelector("#tf-from").addEventListener("change", showTarget);
  showTarget();
}

// ==========================================================
// DETAILS OF ONE LEDGER LINE
// onVoid() starts the void flow (only offered for manual entries).
// ==========================================================
const SOURCE_PAGES = {
  Sale: { href: "#/sales", name: "Sales" },
  "Customer payment": { href: "#/customers", name: "Customers" },
  Purchase: { href: "#/purchases", name: "Purchases" },
  Expense: { href: "#/expenses", name: "Expenses" },
};

export function openEntryDetails(line, { onVoid }) {
  const detail = (label, value) =>
    `<div class="detail"><span class="detail-label">${label}</span><span class="detail-value">${value}</span></div>`;

  const sameDay = toISODate(new Date(line.createdAt)) === line.date;
  const dateText = formatDisplayDate(line.date) + (sameDay ? `, ${formatTime(line.createdAt)}` : "");
  const isIn = line.direction === "in";
  const source = SOURCE_PAGES[line.kind];

  const assumedNotice = line.assumed ? `<div class="sample-banner">${escapeHtml(line.assumedNote)}</div>` : "";

  let footer;
  if (line.manualId) {
    footer = `<button type="button" class="btn btn-danger" id="ed-void">Void this entry</button>`;
  } else {
    footer = `<p class="field-hint">
      This comes from a ${escapeHtml(line.kind.toLowerCase())} you recorded. To correct it, open it on the
      <a class="link" id="ed-link" href="${source.href}">${source.name}</a> page and void it there.</p>`;
  }

  const modal = openModal({
    title: line.kind,
    wide: true,
    bodyHtml: `
      ${assumedNotice}
      <div class="detail-grid">
        ${detail("Date", escapeHtml(dateText))}
        ${detail("Direction", isIn ? "Money in" : "Money out")}
        ${detail("Account", escapeHtml(ACCOUNT_LABELS[line.account]))}
        ${detail("Amount", formatNaira(line.amountKobo))}
        ${detail(`${escapeHtml(ACCOUNT_LABELS[line.account])} balance after`, formatNaira(line.balanceKobo))}
        ${detail("Reference", escapeHtml(line.reference || "—"))}
        ${detail("Description", escapeHtml(line.description))}
      </div>
      <div class="form-actions">
        ${footer}
        <button type="button" class="btn btn-primary" id="ed-close">Close</button>
      </div>`,
  });

  modal.body.querySelector("#ed-close").addEventListener("click", modal.close);
  modal.body.querySelector("#ed-link")?.addEventListener("click", modal.close);
  modal.body.querySelector("#ed-void")?.addEventListener("click", onVoid);
}

// ==========================================================
// VOID A MANUAL ENTRY (a reason is required so the history explains itself)
// ==========================================================
export function openEntryVoidForm(line, onConfirm) {
  openFormModal({
    title: "Void entry",
    intro:
      `Void <strong>${escapeHtml(line.reference || line.kind)}</strong>: ${escapeHtml(line.description)} ` +
      `(${escapeHtml(formatNaira(line.amountKobo))} on ${escapeHtml(formatDisplayDate(line.date))})? ` +
      "The record stays on file, marked as voided. This cannot be undone.",
    fieldsHtml: `
      <div class="field">
        <label for="ev-reason">Reason</label>
        <input id="ev-reason" maxlength="120" placeholder="e.g. Entered the wrong amount" />
      </div>`,
    submitLabel: "Void entry",
    danger: true,
    onSubmit: (form) => onConfirm(form.querySelector("#ev-reason").value),
  });
}
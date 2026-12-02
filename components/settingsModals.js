import { openModal } from "./modal.js";
import { escapeHtml, formatNumber } from "../utils.js";

// ==========================================================
// RESTORE CONFIRMATION
// parsed comes from parseBackup(); onConfirm() restores and may THROW: the
// message appears in the window and it stays open.
// ==========================================================
export function openRestoreConfirm({ parsed, onConfirm }) {
  const rows = parsed.counts
    .map((c) => `<tr><td>${escapeHtml(c.label)}</td><td class="num">${formatNumber(c.count)}</td></tr>`)
    .join("");

  const made = Number.isNaN(Date.parse(parsed.exportedAt))
    ? "an unknown date"
    : new Date(parsed.exportedAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" });

  const modal = openModal({
    title: "Restore from backup",
    bodyHtml: `
      <div class="error-banner" id="rs-error" hidden></div>
      <p class="modal-text">
        This backup was made on <strong>${escapeHtml(made)}</strong> and contains:
      </p>
      <div class="table-scroll"><table class="data-table"><tbody>${rows}</tbody></table></div>
      <p class="modal-text restore-warning">
        Restoring <strong>replaces all the data currently in this browser</strong>
        ${parsed.settings ? "and your business settings" : ""}. This cannot be undone.
        If you aren't sure, cancel and download a backup of your current data first.
      </p>
      <div class="form-actions">
        <button type="button" class="btn btn-secondary" id="rs-cancel">Cancel</button>
        <button type="button" class="btn btn-danger" id="rs-confirm">Replace all data</button>
      </div>`,
  });

  const errorBox = modal.body.querySelector("#rs-error");
  modal.body.querySelector("#rs-cancel").addEventListener("click", modal.close);
  modal.body.querySelector("#rs-confirm").addEventListener("click", () => {
    errorBox.hidden = true;
    try {
      onConfirm();
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
}

// ==========================================================
// ERASE EVERYTHING: the person must TYPE the word, so it can't happen by a
// slip of the mouse.
// ==========================================================
export function openEraseConfirm({ onConfirm }) {
  const modal = openModal({
    title: "Erase all data",
    bodyHtml: `
      <div class="error-banner" id="er-error" hidden></div>
      <p class="modal-text">
        This permanently deletes <strong>all products, customers, sales, purchases, expenses,
        stock records and account entries</strong> saved in this browser. Your Settings are kept.
        It cannot be undone. Download a backup first if you might need this data.
      </p>
      <div class="field">
        <label for="er-word">Type ERASE to confirm</label>
        <input id="er-word" autocomplete="off" placeholder="ERASE" />
      </div>
      <div class="form-actions">
        <button type="button" class="btn btn-secondary" id="er-cancel">Cancel</button>
        <button type="button" class="btn btn-danger" id="er-confirm" disabled>Erase all data</button>
      </div>`,
  });

  const input = modal.body.querySelector("#er-word");
  const confirmButton = modal.body.querySelector("#er-confirm");
  const errorBox = modal.body.querySelector("#er-error");

  input.addEventListener("input", () => {
    confirmButton.disabled = input.value.trim() !== "ERASE";
  });
  modal.body.querySelector("#er-cancel").addEventListener("click", modal.close);
  confirmButton.addEventListener("click", () => {
    errorBox.hidden = true;
    try {
      onConfirm();
      modal.close();
    } catch (error) {
      errorBox.textContent = error.message;
      errorBox.hidden = false;
    }
  });
}
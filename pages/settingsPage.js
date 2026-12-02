import {
  DEFAULT_SETTINGS,
  getSettings,
  saveSettings,
  resetSettings,
  createBackupText,
  markBackupDone,
  getBackupStatus,
  parseBackup,
  restoreBackup,
  getDataSummary,
  eraseBusinessData,
} from "../services/settingsService.js";
import { applySettingsToApp } from "../branding.js";
import { openRestoreConfirm, openEraseConfirm } from "../components/settingsModals.js";
import {
  DATE_FORMAT_OPTIONS,
  escapeHtml,
  formatNumber,
  formatDisplayDate,
  timeAgo,
  toISODate,
  downloadTextFile,
} from "../utils.js";

const MAX_BACKUP_FILE_BYTES = 10 * 1024 * 1024; // refuse files over 10 MB
const MAX_LOGO_FILE_BYTES = 2 * 1024 * 1024; // as in your mockup: 2 MB
const LOGO_MAX_SIDE = 300; // the logo is shrunk to fit inside 300 x 300 pixels
const LOGO_MAX_CHARS = 150_000; // must match the limit in settingsService

// ==========================================================
// STATE: lives outside the functions so it survives redraws
// ==========================================================
const state = { tab: "general" };

// A logo chosen but not yet saved. undefined = nothing chosen (keep the saved
// one), "" = remove the logo, "data:..." = a new logo.
let pendingLogo;
let pendingMessage = null; // shown once after the NEXT full redraw

// ==========================================================
// HTML BUILDERS
// ==========================================================
function headerHtml() {
  return `
    <div class="page-header">
      <div class="page-heading">
        <div class="page-icon"><i data-lucide="settings"></i></div>
        <div>
          <h1 class="page-title">Settings</h1>
          <p class="page-subtitle">Configure your business settings and preferences</p>
        </div>
      </div>
      <button class="btn btn-secondary" data-action="reset-settings">Reset Settings</button>
    </div>
    <div id="settings-message" hidden></div>`;
}

function tabsHtml() {
  const tabs = [
    { key: "general", label: "General" },
    { key: "backup", label: "Backup & Restore" },
    { key: "advanced", label: "Advanced" },
  ]
    .map(
      (tab) =>
        `<button class="tab ${state.tab === tab.key ? "active" : ""}" data-action="tab" data-tab="${tab.key}">${tab.label}</button>`
    )
    .join("");

  return `
    <div class="tabs report-tabs">
      ${tabs}
      <button class="tab" disabled title="Needs a server: comes with the backend">Notifications · Soon</button>
      <button class="tab" disabled title="Needs login: comes with the backend">Users &amp; Permissions · Soon</button>
    </div>`;
}

// ----- General tab -----
function generalHtml() {
  const settings = getSettings();
  const logo = pendingLogo !== undefined ? pendingLogo : settings.logo;

  const dateOptions = DATE_FORMAT_OPTIONS.map(
    (option) =>
      `<option value="${option.key}" ${option.key === settings.dateFormat ? "selected" : ""}>${escapeHtml(option.label)}</option>`
  ).join("");

  const logoPreview = logo
    ? `<img src="${escapeHtml(logo)}" alt="Your logo" />`
    : `<span class="muted">No logo</span>`;

  return `
    <div class="two-col settings-row">
      <section class="panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="settings"></i> General Settings</h2></div>
        <form id="general-form" class="settings-form" novalidate>
          <div class="field">
            <label for="set-name">Business name *</label>
            <input id="set-name" maxlength="60" value="${escapeHtml(settings.businessName)}" />
          </div>
          <div class="field">
            <label>Default currency</label>
            <div class="static-field">Nigerian Naira (NGN)</div>
            <span class="field-hint">Naira is the only currency for now.</span>
          </div>
          <div class="field">
            <label for="set-date">Date format</label>
            <select id="set-date">${dateOptions}</select>
            <span class="field-hint">Applies to dates shown across the app. The date-picker boxes follow your browser's own format.</span>
          </div>
          <div class="field">
            <label>Timezone</label>
            <div class="static-field">This device's clock</div>
            <span class="field-hint">Dates and times come from the computer or phone you are using.</span>
          </div>
          <div class="field">
            <label>Language</label>
            <div class="static-field">English</div>
            <span class="field-hint">Other languages may come later.</span>
          </div>
          <button type="submit" class="btn btn-primary">Save General Settings</button>
        </form>
      </section>

      <section class="panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="building-2"></i> Business Information</h2></div>
        <form id="business-form" class="settings-form" novalidate>
          <div class="field">
            <label>Logo</label>
            <div class="logo-row">
              <div class="logo-preview" id="logo-preview">${logoPreview}</div>
              <div class="logo-actions">
                <button type="button" class="btn btn-secondary" data-action="choose-logo">Choose File</button>
                ${logo ? `<button type="button" class="link-btn link-btn--left" data-action="remove-logo">Remove logo</button>` : ""}
                <span class="field-hint">PNG or JPG, up to 2 MB. It is shrunk to fit and shown on printouts.</span>
              </div>
            </div>
            <input type="file" id="logo-file" accept="image/png,image/jpeg" hidden />
          </div>
          <div class="field">
            <label for="set-address">Address</label>
            <input id="set-address" maxlength="120" value="${escapeHtml(settings.address)}" placeholder="e.g. 123 Business Street, Lagos" />
          </div>
          <div class="field">
            <label for="set-phone">Phone number</label>
            <input id="set-phone" inputmode="tel" maxlength="25" value="${escapeHtml(settings.phone)}" placeholder="e.g. +234 801 234 5678" />
          </div>
          <div class="field">
            <label for="set-email">Email address</label>
            <input id="set-email" inputmode="email" maxlength="80" value="${escapeHtml(settings.email)}" placeholder="e.g. info@yourbusiness.com" />
          </div>
          <button type="submit" class="btn btn-primary">Update Business Info</button>
        </form>
      </section>
    </div>

    <div class="two-col settings-row">
      <section class="panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="sliders-horizontal"></i> System Preferences</h2></div>
        <form id="prefs-form" class="settings-form" novalidate>
          <div class="field">
            <label for="set-lowstock">Default low-stock level (units)</label>
            <input id="set-lowstock" inputmode="numeric" maxlength="6" value="${settings.defaultLowStock}" />
            <span class="field-hint">The starting value when you add a product. Each product keeps its own level, which you set on the Products page.</span>
          </div>
          <div class="not-yet">
            <strong>Not available yet</strong>
            <ul>
              <li>Sales notifications and email reports: need a server to send them.</li>
              <li>Automatic backups: a web page can't save files on a schedule. Download backups on the Backup &amp; Restore tab (the Dashboard reminds you).</li>
            </ul>
          </div>
          <button type="submit" class="btn btn-primary">Save Preferences</button>
        </form>
      </section>

      <section class="panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="lock"></i> Security Settings</h2></div>
        <div class="settings-form">
          <div class="field"><label>Current password</label><input disabled placeholder="Not available yet" /></div>
          <div class="field"><label>New password</label><input disabled placeholder="Not available yet" /></div>
          <div class="field"><label>Confirm password</label><input disabled placeholder="Not available yet" /></div>
          <div class="not-yet">
            <strong>Not available yet</strong>
            <p>Passwords and user accounts need a login system, which comes with the backend. Until then, anyone who opens this browser can use DepotPro.</p>
          </div>
        </div>
      </section>
    </div>`;
}

// ----- Backup & Restore tab -----
function backupHtml() {
  const status = getBackupStatus();
  const lastText = status.lastBackupAt
    ? `${formatDisplayDate(toISODate(new Date(status.lastBackupAt)))} (${timeAgo(status.lastBackupAt)})`
    : "Never";

  const warning = status.due
    ? `<div class="sample-banner">${
        status.lastBackupAt
          ? `Your last backup was ${status.daysSince} ${status.daysSince === 1 ? "day" : "days"} ago.`
          : "You have never downloaded a backup."
      } Download one now.</div>`
    : "";

  return `
    ${warning}
    <div class="two-col settings-row">
      <section class="panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="download"></i> Download a Backup</h2></div>
        <p class="modal-text">
          Your data is stored <strong>only in this browser</strong>. If you clear your browsing data, switch
          browser, or change computer, it is gone. A backup is a file with all your data and settings.
        </p>
        <div class="kv"><span>Last backup</span><strong>${escapeHtml(lastText)}</strong></div>
        <p class="field-hint" style="margin: 12px 0">
          The file is not encrypted: it contains customer names, phone numbers and your prices. Keep it private
          (for example on a USB stick or a private drive), not in a shared folder.
        </p>
        <button class="btn btn-primary" data-action="download-backup">Download Backup</button>
      </section>

      <section class="panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="upload"></i> Restore from a Backup</h2></div>
        <p class="modal-text">
          Choose a backup file downloaded from DepotPro. You'll see what it contains and confirm before anything
          changes. Restoring <strong>replaces everything currently in this browser</strong>.
        </p>
        <p class="field-hint" style="margin-bottom: 12px">
          The file's structure is checked, but its numbers can't be verified: only restore backups made by DepotPro.
        </p>
        <button class="btn btn-secondary" data-action="choose-restore">Choose Backup File</button>
        <input type="file" id="restore-file" accept=".json,application/json" hidden />
      </section>
    </div>`;
}

// ----- Advanced tab -----
function advancedHtml() {
  const summary = getDataSummary();
  const percent = Math.min(100, Math.round((summary.usageChars / summary.limitChars) * 100));
  const rows = summary.counts
    .map((c) => `<tr><td>${escapeHtml(c.label)}</td><td class="num">${formatNumber(c.count)}</td></tr>`)
    .join("");

  return `
    <div class="two-col settings-row">
      <section class="panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="file-text"></i> What is stored</h2></div>
        <div class="table-scroll"><table class="data-table"><tbody>${rows}</tbody></table></div>
      </section>

      <section class="panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="package"></i> Browser storage</h2></div>
        <p class="modal-text">
          About <strong>${formatNumber(Math.round(summary.usageChars / 1024))} KB</strong> used.
          Browsers typically allow about 5,000 KB, so you are at roughly <strong>${percent}%</strong>.
        </p>
        <div class="stock-bar"><div class="stock-bar-fill stock-bar-fill--${percent >= 80 ? "out" : percent >= 50 ? "low" : "in"}" style="width:${Math.max(percent, 1)}%"></div></div>
        ${percent >= 70 ? `<p class="field-hint" style="margin-top:10px">Storage is getting full. Download a backup now: a database (planned for the backend) removes this limit.</p>` : ""}
      </section>
    </div>

    <section class="panel danger-zone">
      <div class="panel-header"><h2 class="panel-title"><i data-lucide="alert-triangle"></i> Danger zone</h2></div>
      <p class="modal-text">
        Erasing deletes all your business records from this browser (your Settings are kept). Download a backup first.
      </p>
      <button class="btn btn-danger" data-action="erase">Erase All Data</button>
    </section>`;
}

// ==========================================================
// REDRAWING
// ==========================================================
function showMessage(root, text, isError) {
  const box = root.querySelector("#settings-message");
  box.textContent = text;
  box.className = isError ? "error-banner" : "success-banner";
  box.hidden = false;
}

export function renderSettingsPage(container) {
  let body;
  try {
    body = { general: generalHtml, backup: backupHtml, advanced: advancedHtml }[state.tab]();
  } catch (error) {
    container.innerHTML = `
      <h1 class="page-title">Settings</h1>
      <div class="error-banner">Could not load settings: ${escapeHtml(error.message)}</div>`;
    return;
  }

  container.innerHTML = `<div id="settings-root">${headerHtml()}${tabsHtml()}${body}</div>`;
  const root = container.querySelector("#settings-root");
  wireEvents(container, root);
  lucide.createIcons();

  if (pendingMessage) {
    showMessage(root, pendingMessage.text, pendingMessage.error);
    pendingMessage = null;
  }
}

// ==========================================================
// ACTIONS
// ==========================================================

// Saves settings; on success the page redraws with a message. If saving throws
// (invalid input), the message appears and what was typed is left alone.
function commit(container, root, changes, successText) {
  try {
    saveSettings(changes); // throws a clear message if anything is invalid
    applySettingsToApp(); // date format and business name take effect now
    pendingMessage = { text: successText, error: false };
    renderSettingsPage(container);
  } catch (error) {
    showMessage(root, error.message, true);
  }
}

// Turns a chosen picture into a small image stored as text. The picture is
// redrawn on a canvas, which also removes anything unusual from the file and
// shrinks it so it fits in browser storage.
async function prepareLogo(file) {
  if (!["image/png", "image/jpeg"].includes(file.type)) throw new Error("Choose a PNG or JPG image.");
  if (file.size > MAX_LOGO_FILE_BYTES) throw new Error("The image is larger than 2 MB.");

  const url = URL.createObjectURL(file);
  try {
    const image = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("That image couldn't be read."));
      img.src = url;
    });

    const scale = Math.min(1, LOGO_MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(image.width * scale));
    canvas.height = Math.max(1, Math.round(image.height * scale));
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0, canvas.width, canvas.height);

    let dataUrl = canvas.toDataURL("image/png");
    if (dataUrl.length > LOGO_MAX_CHARS) {
      // Detailed pictures are much smaller as JPEG (it has no transparency,
      // so we paint a white background first).
      context.globalCompositeOperation = "destination-over";
      context.fillStyle = "#ffffff";
      context.fillRect(0, 0, canvas.width, canvas.height);
      dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    }
    if (dataUrl.length > LOGO_MAX_CHARS) {
      throw new Error("This image is too detailed to store. Try a simpler or smaller logo.");
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(url); // free the memory
  }
}

function downloadBackup(root) {
  try {
    downloadTextFile(`depotpro-backup-${toISODate()}.json`, createBackupText(), "application/json");
    markBackupDone();
    pendingMessage = { text: "Backup downloaded. Keep the file somewhere safe and private.", error: false };
    // Redraw so "Last backup" updates. Needs the container: found from the root.
    renderSettingsPage(root.parentElement);
  } catch (error) {
    showMessage(root, error.message, true);
  }
}

async function readRestoreFile(container, root, file) {
  try {
    if (file.size > MAX_BACKUP_FILE_BYTES) throw new Error("This file is too large to be a DepotPro backup.");
    const parsed = parseBackup(await file.text()); // throws a clear message if unusable
    openRestoreConfirm({
      parsed,
      onConfirm: () => {
        restoreBackup(parsed); // rolls back by itself if it fails
        applySettingsToApp();
        pendingMessage = { text: "Backup restored. Open the Dashboard to see your data.", error: false };
        renderSettingsPage(container);
      },
    });
  } catch (error) {
    showMessage(root, error.message, true);
  }
}

// ==========================================================
// EVENTS
// ONE listener per event type on the page root. It checks data-action or the
// element's id to see what happened. The root is replaced on every redraw,
// so listeners never pile up.
// ==========================================================
function wireEvents(container, root) {
  root.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action]");
    if (!target || target.disabled) return;

    switch (target.dataset.action) {
      case "tab":
        state.tab = target.dataset.tab;
        renderSettingsPage(container);
        break;
      case "reset-settings":
        if (confirm("Reset all settings to their defaults? Your business data is not affected.")) {
          resetSettings();
          applySettingsToApp();
          pendingLogo = undefined;
          pendingMessage = { text: "Settings were reset to their defaults.", error: false };
          renderSettingsPage(container);
        }
        break;
      case "choose-logo":
        root.querySelector("#logo-file").click();
        break;
      case "remove-logo":
        pendingLogo = ""; // takes effect when Update Business Info is clicked
        renderSettingsPage(container);
        break;
      case "download-backup":
        downloadBackup(root);
        break;
      case "choose-restore":
        root.querySelector("#restore-file").click();
        break;
      case "erase":
        openEraseConfirm({
          onConfirm: () => {
            eraseBusinessData();
            pendingMessage = { text: "All business data was erased. Your Settings were kept.", error: false };
            renderSettingsPage(container);
          },
        });
        break;
    }
  });

  root.addEventListener("submit", (event) => {
    event.preventDefault(); // stop the browser reloading the page
    const value = (id) => root.querySelector("#" + id).value;

    switch (event.target.id) {
      case "general-form":
        commit(container, root, { businessName: value("set-name"), dateFormat: value("set-date") }, "General settings saved.");
        break;
      case "business-form": {
        const changes = { address: value("set-address"), phone: value("set-phone"), email: value("set-email") };
        if (pendingLogo !== undefined) changes.logo = pendingLogo;
        try {
          saveSettings(changes);
          applySettingsToApp();
          pendingLogo = undefined; // saved: nothing is waiting any more
          pendingMessage = { text: "Business information saved.", error: false };
          renderSettingsPage(container);
        } catch (error) {
          showMessage(root, error.message, true);
        }
        break;
      }
      case "prefs-form": {
        const text = value("set-lowstock").trim();
        if (!/^\d+$/.test(text)) {
          showMessage(root, "Default low-stock level must be a whole number (0 or more).", true);
          break;
        }
        commit(container, root, { defaultLowStock: Number(text) }, "Preferences saved.");
        break;
      }
    }
  });

  root.addEventListener("change", async (event) => {
    const input = event.target;
    const file = input.files?.[0];
    if (!file) return;

    if (input.id === "logo-file") {
      try {
        pendingLogo = await prepareLogo(file);
        // Show the new logo now; it is only SAVED when Update Business Info is clicked.
        renderSettingsPage(container);
        showMessage(container.querySelector("#settings-root"), "Logo ready. Click Update Business Info to save it.", false);
      } catch (error) {
        showMessage(root, error.message, true);
      }
      input.value = ""; // so choosing the same file again still triggers this
    } else if (input.id === "restore-file") {
      await readRestoreFile(container, root, file);
      input.value = "";
    }
  });
}
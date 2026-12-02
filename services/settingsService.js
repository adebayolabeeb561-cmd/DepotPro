import { DATA_COLLECTIONS, BACKUP_VERSION, BACKUP_WARNING_DAYS } from "../config.js";
import { getAll } from "../data/store.js";
import {
  loadJSON,
  saveJSON,
  readBusinessData,
  replaceBusinessData,
  clearBusinessData,
  storageUsage,
} from "../data/storage.js";
import { DATE_FORMAT_OPTIONS, escapeHtml, toISODate, daysBetween } from "../utils.js";
import { assertNonEmptyText } from "./validation.js";

export const DEFAULT_SETTINGS = {
  businessName: "My Business",
  address: "",
  phone: "",
  email: "",
  dateFormat: "dmy-text",
  defaultLowStock: 10,
  logo: "", // a small image stored as text ("data:image/png;base64,...")
};

// Biggest logo we store, in characters (about 110 KB). Browser storage is limited.
const MAX_LOGO_CHARS = 150_000;

const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

// Saved settings with any missing field filled from the defaults. An unknown
// date format falls back to the default, so a damaged setting can't break dates.
export function getSettings() {
  const stored = loadJSON("settings", {});
  const merged = { ...DEFAULT_SETTINGS, ...(stored && typeof stored === "object" ? stored : {}) };
  if (!DATE_FORMAT_OPTIONS.some((option) => option.key === merged.dateFormat)) {
    merged.dateFormat = DEFAULT_SETTINGS.dateFormat;
  }
  return merged;
}

// Checks every field and returns a CLEAN copy. Used for saving AND for
// settings that arrive inside a restored backup, so both follow the same rules.
function cleanSettings(input) {
  const businessName = clean(input.businessName);
  assertNonEmptyText(businessName, "Business name");
  if (businessName.length < 2 || businessName.length > 60) {
    throw new Error("Business name must be 2 to 60 characters.");
  }

  const address = clean(input.address);
  if (address.length > 120) throw new Error("Address must be 120 characters or fewer.");

  const phone = clean(input.phone);
  if (phone && !/^[+\d][\d\s()-]{6,24}$/.test(phone)) {
    throw new Error("Phone number should be 7 to 25 digits, like +234 801 234 5678.");
  }

  const email = clean(input.email);
  if (email && (email.length > 80 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new Error("Email address doesn't look right, like name@company.com.");
  }

  if (!DATE_FORMAT_OPTIONS.some((option) => option.key === input.dateFormat)) {
    throw new Error("Choose one of the listed date formats.");
  }

  const level = input.defaultLowStock;
  if (!Number.isInteger(level) || level < 0 || level > 100000) {
    throw new Error("Default low-stock level must be a whole number from 0 to 100,000.");
  }

  const logo = input.logo ?? "";
  if (logo !== "") {
    const okType = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/=]+$/.test(logo);
    if (!okType || logo.length > MAX_LOGO_CHARS) throw new Error("The logo image isn't valid.");
  }

  return { businessName, address, phone, email, dateFormat: input.dateFormat, defaultLowStock: level, logo };
}

// Saves some settings (the rest stay as they were). Throws a clear message if
// anything is invalid, and saves nothing.
export function saveSettings(changes) {
  const cleaned = cleanSettings({ ...getSettings(), ...changes });
  saveJSON("settings", cleaned);
  return cleaned;
}

// Back to the defaults. Business data is never touched.
export function resetSettings() {
  saveJSON("settings", { ...DEFAULT_SETTINGS });
}

// The business name, logo and contact line shown at the top of printouts.
export function getPrintHeaderHtml() {
  const settings = getSettings();
  const contact = [settings.address, settings.phone, settings.email].filter(Boolean).map(escapeHtml).join(" · ");
  const logo = settings.logo ? `<img src="${escapeHtml(settings.logo)}" alt="" />` : "";
  return `<div class="print-brand">${logo}<div><h2>${escapeHtml(settings.businessName)}</h2>${contact ? `<p>${contact}</p>` : ""}</div></div>`;
}

// ==========================================================
// BACKUP AND RESTORE
// ==========================================================

// Everything as one text file (JSON). The "version" lets future versions of
// DepotPro still read old backups.
export function createBackupText() {
  return JSON.stringify({
    app: "DepotPro",
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    settings: getSettings(),
    data: readBusinessData(),
  });
}

export function markBackupDone() {
  saveJSON("lastBackupAt", new Date().toISOString());
}

// Is a backup overdue? Only matters once there is data worth protecting.
export function getBackupStatus() {
  const lastBackupAt = loadJSON("lastBackupAt", null);
  const hasData = getAll("products").length > 0;
  const daysSince = lastBackupAt ? daysBetween(toISODate(new Date(lastBackupAt)), toISODate()) : null;
  return {
    lastBackupAt,
    daysSince,
    hasData,
    due: hasData && (lastBackupAt === null || daysSince >= BACKUP_WARNING_DAYS),
  };
}

// Reads and CHECKS a backup file's text. Throws a clear message if it isn't a
// usable DepotPro backup. Nothing is saved here: restoreBackup() does that
// after the person confirms.
export function parseBackup(text) {
  let backup;
  try {
    // downloadTextFile() adds an invisible marker at the start; remove it.
    backup = JSON.parse(String(text).replace(/^\uFEFF/, ""));
  } catch (error) {
    throw new Error("This file isn't a valid DepotPro backup (it couldn't be read).");
  }
  if (!backup || typeof backup !== "object" || backup.app !== "DepotPro" || !Number.isInteger(backup.version)) {
    throw new Error("This file isn't a DepotPro backup.");
  }
  if (backup.version > BACKUP_VERSION) {
    throw new Error("This backup was made by a newer version of DepotPro and can't be read by this one.");
  }

  const data = backup.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("This backup has no data in it.");
  }

  const allowed = new Set([...DATA_COLLECTIONS.map((c) => c.key), "seq", "demoLoaded"]);
  for (const key of Object.keys(data)) {
    if (!allowed.has(key)) throw new Error(`The backup contains unexpected data ("${key}").`);
  }

  const counts = [];
  let highestSeq = 0;
  for (const { key, label } of DATA_COLLECTIONS) {
    const list = data[key] ?? []; // a missing list means "none"
    const valid =
      Array.isArray(list) &&
      list.every((record) => record && typeof record === "object" && !Array.isArray(record) && typeof record.id === "string");
    if (!valid) throw new Error(`The "${label}" in this backup are damaged.`);
    for (const record of list) {
      if (Number.isInteger(record.seq)) highestSeq = Math.max(highestSeq, record.seq);
    }
    data[key] = list;
    counts.push({ label, count: list.length });
  }

  if (data.seq !== undefined && (!Number.isInteger(data.seq) || data.seq < 0)) {
    throw new Error("The backup's record counter is damaged.");
  }
  // The counter must never be lower than a record's own number, or new records
  // could get an order number that is already used.
  data.seq = Math.max(data.seq ?? 0, highestSeq);

  if (data.demoLoaded !== undefined && typeof data.demoLoaded !== "boolean") {
    throw new Error("The backup contains damaged data.");
  }

  let settings = null;
  if (backup.settings !== undefined) {
    try {
      settings = cleanSettings({ ...DEFAULT_SETTINGS, ...backup.settings });
    } catch (error) {
      throw new Error("The business settings in this backup are damaged.");
    }
  }

  return {
    exportedAt: typeof backup.exportedAt === "string" ? backup.exportedAt : "",
    counts,
    data,
    settings,
  };
}

// Replaces ALL business data (and the settings, if the backup has them).
export function restoreBackup(parsed) {
  replaceBusinessData(parsed.data); // rolls back by itself if it fails
  if (parsed.settings) saveJSON("settings", parsed.settings);
  if (parsed.exportedAt) saveJSON("lastBackupAt", parsed.exportedAt);
}

// ==========================================================
// ADVANCED: usage and erase
// ==========================================================
export function getDataSummary() {
  return {
    counts: DATA_COLLECTIONS.map(({ key, label }) => ({ label, count: getAll(key).length })),
    usageChars: storageUsage(),
    limitChars: 5_000_000, // browsers typically allow about 5 million characters
  };
}

// Deletes all business data. Settings (name, logo, date format) are kept.
export function eraseBusinessData() {
  clearBusinessData();
}
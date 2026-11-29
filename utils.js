// Small helper functions used across the app.

// Converts kobo (whole number) into a display string like "₦750,000".
// We only divide by 100 HERE, at display time. All calculations stay in kobo.
export function formatNaira(kobo) {
  const naira = kobo / 100;
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 0, // show ₦750,000 instead of ₦750,000.00
    maximumFractionDigits: 2, // but still show kobo when there are any
  }).format(naira);
}

// Formats a plain number with thousands separators: 1450 -> "1,450".
export function formatNumber(number) {
  return new Intl.NumberFormat("en-NG").format(number);
}

// SECURITY HABIT: when text goes into innerHTML, special characters like
// < and > could be treated as real HTML. Later, product and customer names
// typed by users will be displayed this way, so we escape text first.
// Example: "<b>Pepsi</b>" becomes harmless text instead of bold HTML.
export function escapeHtml(text) {
  return String(text)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// Returns "Good morning", "Good afternoon" or "Good evening".
export function getGreeting(date = new Date()) {
  const hour = date.getHours(); // 0 to 23
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}
// Short money format for chart axes, where space is tight:
// 30000000 kobo (₦300,000) -> "₦300K", 120000000 -> "₦1.2M".
export function formatNairaCompact(kobo) {
  return new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    notation: "compact", // turns 300000 into 300K and 1200000 into 1.2M
    maximumFractionDigits: 1,
  }).format(kobo / 100);
}

// Turns a hex colour into a see-through version of it.
// Example: withAlpha("#1f6bff", 0.2) -> "rgba(31, 107, 255, 0.2)".
// WHY: charts are drawn on a <canvas>, which can't read our CSS variables
// directly, and we want a soft transparent fill under each line.
export function withAlpha(hex, alpha) {
  const value = hex.replace("#", "");
  const r = parseInt(value.slice(0, 2), 16);
  const g = parseInt(value.slice(2, 4), 16);
  const b = parseInt(value.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}
// ==========================================================
// DATE HELPERS
// We store dates as text like "2026-11-19" (year-month-day).
// WHY text: no timezone surprises, and this format sorts correctly as plain
// text, so "2026-11-09" < "2026-11-10" works with normal < and > comparisons.
// ==========================================================

// Date object -> "2026-11-19" (uses the computer's local date).
export function toISODate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0"); // months start at 0
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

// "2026-11-19" -> Date object at local midnight.
export function parseISODate(iso) {
  const [year, month, day] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}

// Adds (or subtracts, with a negative number) days.
export function addDays(iso, days) {
  const date = parseISODate(iso);
  date.setDate(date.getDate() + days);
  return toISODate(date);
}

// "2026-11-19" -> "2026-11-01"
export function startOfMonth(iso) {
  return iso.slice(0, 7) + "-01";
}

// Moves to the FIRST day of the month that is N months away.
// We always start from the 1st so months of different lengths can't overflow.
export function addMonths(iso, months) {
  const date = parseISODate(startOfMonth(iso));
  date.setMonth(date.getMonth() + months);
  return toISODate(date);
}

// "2026-11-19" -> "19 Nov 2026"
// ==========================================================
// DATE DISPLAY FORMAT (chosen on the Settings page)
// ==========================================================
export const DATE_FORMAT_OPTIONS = [
  { key: "dmy-text", label: "19 Nov 2026" },
  { key: "dd/mm/yyyy", label: "19/11/2026 (DD/MM/YYYY)" },
  { key: "mm/dd/yyyy", label: "11/19/2026 (MM/DD/YYYY)" },
  { key: "yyyy-mm-dd", label: "2026-11-19 (YYYY-MM-DD)" },
];

let currentDateFormat = "dmy-text";

// Called when the app starts and whenever the setting changes.
// An unknown value is ignored, so a damaged setting can't break every date.
export function setDateFormat(key) {
  if (DATE_FORMAT_OPTIONS.some((option) => option.key === key)) currentDateFormat = key;
}

// "2026-11-19" in a chosen format.
export function formatDateWith(iso, key) {
  const [year, month, day] = iso.split("-");
  switch (key) {
    case "dd/mm/yyyy": return `${day}/${month}/${year}`;
    case "mm/dd/yyyy": return `${month}/${day}/${year}`;
    case "yyyy-mm-dd": return iso;
    default:
      return parseISODate(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
  }
}

// The date as the person chose to see it (used on every page).
export function formatDisplayDate(iso) {
  return formatDateWith(iso, currentDateFormat);
}

// "2026-11-19" -> "19 Nov"
export function formatShortDate(iso) {
  return parseISODate(iso).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
  });
}

// How much a number changed, as a whole percentage.
// Returns null when the old value is 0, because "growth from zero" is
// meaningless (and dividing by zero would give Infinity).
export function percentChange(current, previous) {
  if (previous === 0) return null;
  return Math.round(((current - previous) / Math.abs(previous)) * 100);
}

// "1 crate", "10 crates": adds the "s" only when the quantity isn't 1.
export function formatQuantity(quantity, unit) {
  return `${formatNumber(quantity)} ${quantity === 1 ? unit : unit + "s"}`;
}

// ==========================================================
// MONEY INPUT / OUTPUT HELPERS
// ==========================================================

// Turns what a person types ("5500", "5,500.50", "₦5500") into KOBO (whole number).
// Returns null if the text is not a valid amount.
// WHY we split the text instead of doing Number("5500.50") * 100:
// decimal maths in JavaScript drifts (e.g. 1.15 * 100 = 114.99999999999999).
export function parseNairaToKobo(text) {
  const cleaned = String(text ?? "").trim().replace(/[₦,\s]/g, "");
  if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) return null; // digits, optional .1 or .12
  const [whole, fraction = ""] = cleaned.split(".");
  const kobo = Number(whole) * 100 + Number(fraction.padEnd(2, "0")); // "5" -> "50"
  return Number.isSafeInteger(kobo) ? kobo : null;
}

// KOBO -> plain text for inputs and files: 550000 -> "5500", 550050 -> "5500.50".
// fixed = true always shows two decimals ("5500.00"), which suits spreadsheets.
export function koboToNairaText(kobo, fixed = false) {
  const whole = Math.floor(kobo / 100);
  const cents = kobo % 100;
  if (cents === 0 && !fixed) return String(whole);
  return `${whole}.${String(cents).padStart(2, "0")}`;
}

// ==========================================================
// CSV EXPORT HELPERS
// ==========================================================
function csvCell(value) {
  let text = String(value ?? "");
  // SECURITY: a text cell starting with = + - or @ can run as a FORMULA when
  // opened in Excel. A leading apostrophe makes it plain text.
  // ...but a plain negative NUMBER like "-5.00" is not a formula, so it is left alone.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text) && !/^-\d+(\.\d+)?$/.test(text)) {
    text = "'" + text;
  }
  // Cells with commas, quotes or line breaks must be wrapped in quotes,
  // and quotes inside them doubled.
  if (/[",\n\r]/.test(text)) text = `"${text.replaceAll('"', '""')}"`;
  return text;
}

// rows = array of arrays: [["Name", "Price"], ["Pepsi", "5500.00"]]
export function toCSV(rows) {
  return rows.map((row) => row.map(csvCell).join(",")).join("\r\n");
}

// Makes the browser download a text file.
export function downloadTextFile(filename, text, mimeType) {
  // "\uFEFF" is a marker that makes Excel read the file as UTF-8.
  const blob = new Blob(["\uFEFF" + text], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url); // free the memory
}

// "2026-11-21T17:24:00Z" -> "5:24 pm" (in the computer's local time)
export function formatTime(iso) {
  return new Date(iso).toLocaleTimeString("en-GB", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

// Number of days from one date to another: ("2026-11-01", "2026-11-07") -> 6.
// Math.round absorbs the 23- or 25-hour days when clocks change.
export function daysBetween(fromIso, toIso) {
  return Math.round((parseISODate(toIso) - parseISODate(fromIso)) / 86400000);
}

// "2026-11-21T17:24:00Z" -> "2 mins ago", "3 hours ago", "4 days ago".
// After 30 days it shows the date instead.
export function timeAgo(iso) {
  const seconds = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "min" : "mins"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} ${hours === 1 ? "hour" : "hours"} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} ${days === 1 ? "day" : "days"} ago`;
  return formatDisplayDate(toISODate(new Date(iso)));
}
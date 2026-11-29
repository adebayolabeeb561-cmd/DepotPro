import { UNITS } from "../config.js";
import { formatNaira, formatQuantity, formatDisplayDate, escapeHtml } from "../utils.js";

// Each tile = one figure from your brief. "key" matches the names
// produced by getStockSummary().
const TILES = [
  { key: "opening", title: "Opening Stock", hint: "Start of the day" },
  { key: "received", title: "Stock Received", hint: "Purchases, returns, additions" },
  { key: "available", title: "Total Available", hint: "Opening + received" },
  { key: "sold", title: "Stock Sold", hint: "Sales made" },
  { key: "otherOut", title: "Damaged / Adjusted", hint: "Damaged, missing, corrected" },
  { key: "closing", title: "Closing Stock", hint: "End of the day" },
];

export function createStockOverview(stock) {
  const tiles = TILES.map((tile) => {
    // One line per unit type, so crates and cartons are NEVER added together.
    const lines = UNITS.map((unit) => {
      const bucket = stock.byUnit[unit];
      const value = bucket ? bucket[tile.key] : 0;
      return `<div class="so-line">${escapeHtml(formatQuantity(value, unit))}</div>`;
    }).join("");

    return `
      <div class="so-tile so-tile--${tile.key}">
        <div class="so-title">${escapeHtml(tile.title)}</div>
        ${lines}
        <div class="so-hint">${escapeHtml(tile.hint)}</div>
      </div>`;
  }).join("");

  return `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="boxes"></i> Stock Overview</h2>
        <span class="panel-note">
          ${formatDisplayDate(stock.date)} · closing stock value ${formatNaira(stock.closingValueKobo)}
        </span>
      </div>
      <div class="so-grid">${tiles}</div>
    </section>
  `;
}
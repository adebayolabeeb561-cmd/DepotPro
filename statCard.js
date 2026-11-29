import { escapeHtml } from "../utils.js";

// A "component" here is just a function that returns a piece of HTML.
// We write the card layout ONCE and reuse it for every card, so all cards
// look identical and a design change happens in one place.
//
// Options:
//   title          small label, e.g. "Today's Sales"
//   value          already-formatted main number, e.g. "₦750,000"
//   subtitle       small grey line under the value
//   icon           Lucide icon name
//   color          "blue" | "green" | "purple" | "amber" (matches CSS classes)
//   changePercent  e.g. 12 or -8. Leave out to hide the trend.
//   higherIsBetter true for sales/profit (up is good).
//                  false for debts (up is BAD, down is good).
export function createStatCard({
  title,
  value,
  subtitle,
  icon,
  color,
  changePercent,
  higherIsBetter = true,
}) {
  let trendHtml = "";

  // Only show a trend when we have a number that is not zero.
  if (typeof changePercent === "number" && changePercent !== 0) {
    const wentUp = changePercent > 0;

    // The arrow shows direction. The COLOUR shows whether it is good.
    // Debts going down (wentUp = false, higherIsBetter = false) are good.
    const isGood = wentUp === higherIsBetter;

    trendHtml = `
      <span class="stat-trend ${isGood ? "trend-good" : "trend-bad"}">
        <i data-lucide="${wentUp ? "arrow-up" : "arrow-down"}"></i>
        ${Math.abs(changePercent)}%
      </span>
    `;
  }

  return `
    <article class="stat-card stat-card--${color}">
      <div class="stat-icon">
        <i data-lucide="${icon}"></i>
      </div>
      <div class="stat-body">
        <div class="stat-title">${escapeHtml(title)}</div>
        <div class="stat-value-row">
          <span class="stat-value">${escapeHtml(value)}</span>
          ${trendHtml}
        </div>
        <div class="stat-subtitle">${escapeHtml(subtitle)}</div>
      </div>
    </article>
  `;
}
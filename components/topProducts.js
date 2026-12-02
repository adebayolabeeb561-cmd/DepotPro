import { formatNaira, formatQuantity, escapeHtml } from "../utils.js";

// "items" comes from getTopProducts(): [{ name, unit, quantity, revenueKobo, percent }]
export function createTopProductsCard(items) {
  if (items.length === 0) {
    return `
      <section class="panel">
        <div class="panel-header"><h2 class="panel-title">Top Selling Products</h2></div>
        <p class="empty-state">No sales in this period.</p>
      </section>`;
  }

  const rows = items
    .map(
      (item) => `
      <div class="top-item">
        <div class="top-info">
          <span class="product-avatar product-avatar--sm">${escapeHtml([...item.name][0]?.toUpperCase() ?? "?")}</span>
          <div class="top-text">
            <div class="top-name">${escapeHtml(item.name)}</div>
            <div class="muted">${escapeHtml(formatQuantity(item.quantity, item.unit))} sold</div>
          </div>
          <div class="top-amount">${formatNaira(item.revenueKobo)}<small>(${item.percent}%)</small></div>
        </div>
        <!-- The bar width is this product's real share of all sales.
             Minimum 2% so a very small share is still visible. -->
        <div class="stock-bar"><div class="stock-bar-fill stock-bar-fill--in" style="width:${Math.max(item.percent, 2)}%"></div></div>
      </div>`
    )
    .join("");

  return `
    <section class="panel">
      <div class="panel-header"><h2 class="panel-title">Top Selling Products</h2></div>
      <div class="top-list">${rows}</div>
    </section>
  `;
}
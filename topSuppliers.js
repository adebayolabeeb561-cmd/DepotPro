import { formatNaira, escapeHtml } from "../utils.js";

// "items" comes from getTopSuppliers(): [{ name, count, totalKobo, percent }]
export function createTopSuppliersCard(items) {
  if (items.length === 0) {
    return `
      <section class="panel">
        <div class="panel-header"><h2 class="panel-title"><i data-lucide="award"></i> Top Suppliers</h2></div>
        <p class="empty-state">No purchases in this period.</p>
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
            <div class="muted">${item.count} ${item.count === 1 ? "purchase" : "purchases"}</div>
          </div>
          <div class="top-amount">${formatNaira(item.totalKobo)}<small>(${item.percent}%)</small></div>
        </div>
        <!-- The bar width is this supplier's real share of all purchases.
             Minimum 2% so a very small share is still visible. -->
        <div class="stock-bar"><div class="stock-bar-fill stock-bar-fill--in" style="width:${Math.max(item.percent, 2)}%"></div></div>
      </div>`
    )
    .join("");

  return `
    <section class="panel">
      <div class="panel-header"><h2 class="panel-title"><i data-lucide="award"></i> Top Suppliers</h2></div>
      <div class="top-list">${rows}</div>
    </section>
  `;
}
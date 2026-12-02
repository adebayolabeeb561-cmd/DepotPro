import { formatNaira, formatQuantity, formatDisplayDate, escapeHtml } from "../utils.js";

const PAYMENT_BADGES = {
  cash: { label: "Cash", className: "pay-cash" },
  card: { label: "Card", className: "pay-card" },
  transfer: { label: "Transfer", className: "pay-transfer" },
  credit: { label: "Credit", className: "pay-credit" },
};

// "sales" comes from the dashboard service (newest first, already limited to 5).
export function createRecentSalesTable(sales) {
  if (sales.length === 0) {
    return `
      <section class="panel">
        <div class="panel-header">
          <h2 class="panel-title"><i data-lucide="file-text"></i> Recent Sales</h2>
        </div>
        <p class="empty-state">No sales recorded yet.</p>
      </section>`;
  }

  const rows = sales
    .map((sale) => {
      const badge = PAYMENT_BADGES[sale.paymentMethod] || {
        label: sale.paymentMethod,
        className: "",
      };
      // A sale can have several product lines: show the first, then "+N more".
      const first = sale.lines[0];
      const extra = sale.lines.length - 1;
      const items =
        `${escapeHtml(first.name)} × ${escapeHtml(formatQuantity(first.quantity, first.unit))}` +
        (extra > 0 ? ` <span class="muted">+${extra} more</span>` : "");

      return `
        <tr>
          <td>${formatDisplayDate(sale.date)}</td>
          <td>${items}</td>
          <td class="num">${formatNaira(sale.totalKobo)}</td>
          <td><span class="badge ${badge.className}">${escapeHtml(badge.label)}</span></td>
        </tr>`;
    })
    .join("");

  return `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="file-text"></i> Recent Sales</h2>
      </div>
      <div class="table-scroll">
        <table class="data-table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Items</th>
              <th class="num">Amount</th>
              <th>Payment</th>
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </section>
  `;
}
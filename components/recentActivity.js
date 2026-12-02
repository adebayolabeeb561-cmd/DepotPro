import { formatNaira, timeAgo, escapeHtml } from "../utils.js";

// Icon and colour for each kind of activity (icon names from the Lucide library).
const KINDS = {
  sale: { icon: "shopping-cart", color: "green" },
  purchase: { icon: "truck", color: "purple" },
  expense: { icon: "wallet", color: "amber" },
  payment: { icon: "check-circle", color: "blue" },
  customer: { icon: "users", color: "teal" },
};

// "items" comes from getRecentActivity(): [{ kind, title, amountKobo, createdAt }]
export function createRecentActivityCard(items) {
  const header = `<div class="panel-header"><h2 class="panel-title"><i data-lucide="zap"></i> Recent Activity</h2></div>`;
  if (items.length === 0) {
    return `<section class="panel">${header}<p class="empty-state">Nothing has been recorded yet.</p></section>`;
  }

  const rows = items
    .map((item) => {
      const kind = KINDS[item.kind] ?? KINDS.sale;
      return `
        <div class="activity-item">
          <span class="activity-icon act--${kind.color}"><i data-lucide="${kind.icon}"></i></span>
          <div class="activity-text">
            <div class="activity-title">${escapeHtml(item.title)}</div>
            <div class="muted">${escapeHtml(timeAgo(item.createdAt))}</div>
          </div>
          ${item.amountKobo === null ? "" : `<div class="activity-amount">${formatNaira(item.amountKobo)}</div>`}
        </div>`;
    })
    .join("");

  return `<section class="panel">${header}<div class="activity-list">${rows}</div></section>`;
}
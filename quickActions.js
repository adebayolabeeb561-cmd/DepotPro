import { escapeHtml } from "../utils.js";

// Actions WITH an "href" are live links. The others point at features we
// have NOT built yet, so they stay disabled with a "Soon" tag.
const ACTIONS = [
  { label: "Add Product", icon: "package-plus", color: "blue", href: "#/products" },
  { label: "Record Sale", icon: "shopping-cart", color: "green" },
  { label: "Record Purchase", icon: "truck", color: "purple", href: "#/purchases" },
  { label: "Add Expense", icon: "wallet", color: "amber" },
  { label: "View Reports", icon: "bar-chart-3", color: "indigo" },
  { label: "Manage Customers", icon: "users", color: "teal" },
  { label: "Record Sale", icon: "shopping-cart", color: "green", href: "#/sales" },
  { label: "Add Expense", icon: "wallet", color: "amber", href: "#/expenses" },
  { label: "View Reports", icon: "bar-chart-3", color: "indigo", href: "#/reports" },
];

export function createQuickActions() {
  const buttons = ACTIONS.map((action) => {
    const inner = `
      <i data-lucide="${action.icon}"></i>
      <span>${escapeHtml(action.label)}</span>`;

    if (action.href) {
      return `<a class="quick-btn quick-btn--${action.color}" href="${action.href}">${inner}</a>`;
    }
    return `
      <button class="quick-btn quick-btn--${action.color}" disabled title="Coming in a later phase">
        ${inner}<small>Soon</small>
      </button>`;
  }).join("");

  return `
    <section class="panel">
      <div class="panel-header">
        <h2 class="panel-title"><i data-lucide="zap"></i> Quick Actions</h2>
      </div>
      <div class="quick-grid">${buttons}</div>
    </section>
  `;
}
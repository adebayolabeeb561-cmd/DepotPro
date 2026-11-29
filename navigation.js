// WHY a separate file: the sidebar AND the page titles both come from this
// one list. To add a new page later, you add one line here.
// Later we can add a "roles" field (e.g. roles: ["admin"]) so staff
// don't see pages they shouldn't.
//
// "icon" is the Lucide icon name (see https://lucide.dev/icons).
// "export" makes this list available to other files that "import" it.
export const navigationItems = [
  { label: "Dashboard", path: "/", icon: "layout-dashboard" },
  { label: "Products", path: "/products", icon: "package" },
  { label: "Stock Management", path: "/stock", icon: "boxes" },
  { label: "Sales", path: "/sales", icon: "shopping-cart" },
  { label: "Purchases", path: "/purchases", icon: "truck" },
  { label: "Customers", path: "/customers", icon: "users" },
  { label: "Expenses", path: "/expenses", icon: "wallet" },
  { label: "Reports", path: "/reports", icon: "bar-chart-3" },
  { label: "Accounts", path: "/accounts", icon: "landmark" },
  { label: "Settings", path: "/settings", icon: "settings" },
];
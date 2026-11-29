// Business settings in ONE place. Changing a rule later means editing here,
// not hunting through the code.

// Units a product can be sold in (from your answers: crates and cartons).
export const UNITS = ["crate", "carton"];

// Allowed payment methods. "credit" means the customer owes the money.
export const PAYMENT_METHODS = ["cash", "card", "transfer", "credit"];

// A date far in the future. Used to mean "include everything recorded so far".
export const END_OF_TIME = "9999-12-31";

// BUSINESS RULE: can a sale push stock below zero?
// false = the sale is rejected. Change to true only if you decide
// depots should be allowed to sell before the purchase is recorded.
export const SETTINGS = {
  allowNegativeStock: false,
};
// Suggestions shown when typing a product category (new categories are allowed too).
export const DEFAULT_CATEGORIES = ["Drinks", "Food", "Groceries", "Household", "Others"];

// How many products appear on one page of the products table.
export const PRODUCTS_PAGE_SIZE = 6;
// How many purchases appear on one page of the purchases table.
export const PURCHASES_PAGE_SIZE = 8;

// How many sales appear on one page of the sales table.
export const SALES_PAGE_SIZE = 8;

// Display names for payment methods (the stored values stay lowercase).
export const PAYMENT_LABELS = {
  cash: "Cash",
  card: "Card",
  transfer: "Transfer",
  credit: "Credit",
};
// Ways a purchase can be paid. "credit" (pay later) is deliberately missing:
// nothing in the system could track what you owe a supplier yet.
export const PURCHASE_PAYMENT_METHODS = ["cash", "card", "transfer"];
// How many customers appear on one page of the customers table.
export const CUSTOMERS_PAGE_SIZE = 8;

// Customer types. VIP is set by hand (no automatic rule yet).
export const CUSTOMER_TYPES = ["regular", "vip"];
export const CUSTOMER_TYPE_LABELS = { regular: "Regular", vip: "VIP" };

// Ways a customer can pay off a debt.
export const CUSTOMER_PAYMENT_METHODS = ["cash", "card", "transfer"];
// How many rows appear on one page of the stock table / stock history table.
export const STOCK_PAGE_SIZE = 8;
export const HISTORY_PAGE_SIZE = 10;

// How many expenses appear on one page of the expenses table.
export const EXPENSES_PAGE_SIZE = 6;

// Categories offered in the Add Expense form. Categories already used in your
// data are added to this list automatically.
export const DEFAULT_EXPENSE_CATEGORIES = [
  "Transport",
  "Salaries",
  "Utilities",
  "Rent",
  "Office Supplies",
  "Maintenance",
  "Others",
];

// Ways an expense can be paid. The choice is optional when recording.
export const EXPENSE_PAYMENT_METHODS = ["cash", "card", "transfer"];

// How many rows appear on one page of the transaction history.
export const ACCOUNTS_PAGE_SIZE = 8;

// The two places money can be held.
export const ACCOUNT_LABELS = { cash: "Cash", bank: "Bank" };

// Choices for money in or out that is NOT a sale, purchase or expense.
// None of these count as profit or expense.
export const MONEY_IN_PURPOSES = ["Owner's deposit", "Loan received", "Other receipt"];
export const MONEY_OUT_PURPOSES = ["Owner's withdrawal", "Loan repayment", "Other payment"];

// Every list of records DepotPro stores. Used by backup, restore and the
// record counts on the Advanced tab.
export const DATA_COLLECTIONS = [
  { key: "products", label: "Products" },
  { key: "customers", label: "Customers" },
  { key: "suppliers", label: "Suppliers" },
  { key: "sales", label: "Sales" },
  { key: "purchases", label: "Purchases" },
  { key: "expenses", label: "Expenses" },
  { key: "payments", label: "Customer payments" },
  { key: "stockMovements", label: "Stock movements" },
  { key: "accountEntries", label: "Account entries" },
];

// Bump this if the backup file layout ever changes, so old files can still be read.
export const BACKUP_VERSION = 1;

// The Dashboard reminds you to back up when your last backup is this many days old.
export const BACKUP_WARNING_DAYS = 7;
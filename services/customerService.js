import { END_OF_TIME, CUSTOMER_TYPES } from "../config.js";
import { getAll, add, update, remove } from "../data/store.js";
import { toISODate } from "../utils.js";
import { getCustomerBalances, getCustomerBalance } from "./financeService.js";
import { assertNonEmptyText, assertOneOf } from "./validation.js";

// Trims and collapses repeated spaces: "  Mama   Stores " -> "Mama Stores".
const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

// ACTIVE customers only, A to Z. This feeds the Sales page dropdown, so an
// inactive customer can't be picked for a new sale.
export function getCustomers() {
  return getAll("customers")
    .filter((customer) => customer.isActive !== false)
    .sort((a, b) => a.name.localeCompare(b.name));
}

// Checks every field and returns a CLEAN copy. Used by add AND edit, so both
// follow exactly the same rules.
function validateFields({ name, phone = "", type = "regular", notes = "" }, ignoreId) {
  const cleanName = clean(name);
  assertNonEmptyText(cleanName, "Customer name");
  if (cleanName.length > 80) throw new Error("Customer name must be 80 characters or fewer.");

  // Names must be unique (ignoring capitals), otherwise one customer's debts
  // could be split across "Mama Stores" and "mama stores".
  const duplicate = getAll("customers").some(
    (customer) => customer.id !== ignoreId && clean(customer.name).toLowerCase() === cleanName.toLowerCase()
  );
  if (duplicate) throw new Error(`A customer named "${cleanName}" already exists.`);

  const cleanPhone = clean(phone);
  if (cleanPhone && !/^[+\d][\d\s()-]{6,19}$/.test(cleanPhone)) {
    throw new Error("Phone number should be 7 to 20 digits, like 0803 000 0000.");
  }

  assertOneOf(type, CUSTOMER_TYPES, "Customer type");

  const cleanNotes = clean(notes);
  if (cleanNotes.length > 200) throw new Error("Notes must be 200 characters or fewer.");

  return { name: cleanName, phone: cleanPhone, type, notes: cleanNotes };
}

export function addCustomer(input) {
  return add("customers", { ...validateFields(input, null), isActive: true });
}

export function updateCustomer(customerId, input) {
  if (!getAll("customers").some((c) => c.id === customerId)) throw new Error("Customer not found.");
  return update("customers", customerId, validateFields(input, customerId));
}

// Inactive customers can't be sold to. We only allow deactivating a customer
// who owes nothing, so a debt is never "hidden" inside an inactive record.
export function setCustomerActive(customerId, active) {
  const customer = getAll("customers").find((c) => c.id === customerId);
  if (!customer) throw new Error("Customer not found.");

  if (!active) {
    const owed = getCustomerBalance(customerId, END_OF_TIME);
    if (owed !== 0) {
      throw new Error(`${customer.name} still owes money. Record their payment before making them inactive.`);
    }
  }
  return update("customers", customerId, { isActive: active });
}

// Real deletion is ONLY for a customer who was never used (a typing mistake).
export function deleteCustomer(customerId) {
  const used =
    getAll("sales").some((sale) => sale.customerId === customerId) ||
    getAll("payments").some((payment) => payment.customerId === customerId);
  if (used) {
    throw new Error("This customer has history and can't be deleted. Make them inactive instead.");
  }
  remove("customers", customerId);
}

// ==========================================================
// READING (everything the customers page displays)
// ==========================================================

// Every customer with their all-time figures. Sales are scanned ONCE.
// Voided sales never count toward totals.
export function getCustomerList() {
  const stats = new Map(); // customerId -> figures from non-voided sales
  const hasHistory = new Set(); // customers with ANY sale (even voided) or payment

  for (const sale of getAll("sales")) {
    if (!sale.customerId) continue;
    hasHistory.add(sale.customerId);
    if (sale.status === "voided") continue;

    const entry = stats.get(sale.customerId) ?? { totalKobo: 0, saleCount: 0, lastSaleDate: "", firstSaleDate: "" };
    entry.totalKobo += sale.totalKobo;
    entry.saleCount++;
    if (!entry.lastSaleDate || sale.date > entry.lastSaleDate) entry.lastSaleDate = sale.date;
    if (!entry.firstSaleDate || sale.date < entry.firstSaleDate) entry.firstSaleDate = sale.date;
    stats.set(sale.customerId, entry);
  }
  for (const payment of getAll("payments")) hasHistory.add(payment.customerId);

  const balances = getCustomerBalances(END_OF_TIME);

  return getAll("customers")
    .map((customer) => {
      const figures = stats.get(customer.id) ?? { totalKobo: 0, saleCount: 0, lastSaleDate: "", firstSaleDate: "" };
      const addedOn = toISODate(new Date(customer.createdAt));
      return {
        ...customer,
        // Customers saved by earlier versions lack some fields; safe defaults:
        phone: customer.phone ?? "",
        type: customer.type ?? "regular",
        notes: customer.notes ?? "",
        isActive: customer.isActive !== false,
        totalKobo: figures.totalKobo,
        saleCount: figures.saleCount,
        lastSaleDate: figures.lastSaleDate,
        // "Customer since" = the earlier of the day they were added and their first sale.
        sinceDate: figures.firstSaleDate && figures.firstSaleDate < addedOn ? figures.firstSaleDate : addedOn,
        balanceKobo: balances.get(customer.id) ?? 0,
        hasHistory: hasHistory.has(customer.id),
      };
    })
    .sort((a, b) => b.totalKobo - a.totalKobo || a.name.localeCompare(b.name)); // biggest buyers first
}

export function getCustomerSummary(list) {
  const buyers = list.filter((c) => c.saleCount > 0);
  const totalKobo = list.reduce((sum, c) => sum + c.totalKobo, 0);
  const owing = list.filter((c) => c.balanceKobo > 0);
  return {
    registered: list.length,
    active: list.filter((c) => c.isActive).length,
    totalKobo,
    // "Per buying customer": customers who never bought don't drag the average down.
    averageKobo: buyers.length === 0 ? 0 : Math.round(totalKobo / buyers.length),
    top: buyers[0] ?? null, // the list is already sorted by total purchases
    owingCount: owing.length,
    owingKobo: owing.reduce((sum, c) => sum + c.balanceKobo, 0),
  };
}

// Sales where no customer was chosen. These are NOT tracked per customer.
export function getWalkInTotals() {
  let count = 0;
  let totalKobo = 0;
  for (const sale of getAll("sales")) {
    if (sale.customerId || sale.status === "voided") continue;
    count++;
    totalKobo += sale.totalKobo;
  }
  return { count, totalKobo };
}

export function getTabCounts(list) {
  return {
    all: list.length,
    active: list.filter((c) => c.isActive).length,
    inactive: list.filter((c) => !c.isActive).length,
    vip: list.filter((c) => c.type === "vip").length,
    owing: list.filter((c) => c.balanceKobo > 0).length,
  };
}

// tab is "all", "active", "inactive", "vip" or "owing"; type is "", "regular" or "vip".
export function filterCustomers(list, { search = "", tab = "all", type = "" }) {
  const needle = search.trim().toLowerCase();
  const needleNoSpaces = needle.replace(/\s+/g, "");
  return list.filter((customer) => {
    if (tab === "active" && !customer.isActive) return false;
    if (tab === "inactive" && customer.isActive) return false;
    if (tab === "vip" && customer.type !== "vip") return false;
    if (tab === "owing" && customer.balanceKobo <= 0) return false;
    if (type && customer.type !== type) return false;
    if (needle) {
      const nameMatch = customer.name.toLowerCase().includes(needle);
      const phoneMatch = needleNoSpaces !== "" && customer.phone.replace(/\s+/g, "").includes(needleNoSpaces);
      if (!nameMatch && !phoneMatch) return false;
    }
    return true;
  });
}

// The detail behind "View Profile": the customer's 10 latest sales and ALL
// their payments (voided ones included, marked), newest first.
export function getCustomerProfile(customerId) {
  const productById = new Map(getAll("products").map((p) => [p.id, p]));

  const sales = getAll("sales")
    .filter((sale) => sale.customerId === customerId)
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq)
    .slice(0, 10)
    .map((sale) => ({
      id: sale.id,
      invoiceNo: sale.invoiceNo ?? "",
      date: sale.date,
      totalKobo: sale.totalKobo,
      amountPaidKobo: sale.amountPaidKobo,
      paymentMethod: sale.paymentMethod,
      voided: sale.status === "voided",
      items: sale.lines.map((line) => ({
        name: productById.get(line.productId)?.name ?? "Unknown product",
        unit: productById.get(line.productId)?.unit ?? "unit",
        quantity: line.quantity,
      })),
    }));

  const payments = getAll("payments")
    .filter((payment) => payment.customerId === customerId)
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq)
    .map((payment) => ({
      ...payment,
      method: payment.method ?? "", // payments saved by earlier versions have no method
      note: payment.note ?? "",
      voided: payment.status === "voided",
    }));

  return { sales, payments };
}
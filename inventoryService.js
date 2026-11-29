import { UNITS } from "../config.js";
import { getAll } from "../data/store.js";
import { addDays, toISODate } from "../utils.js";
import {
  getSortedMovements,
  getStockPositions,
  getStockStatus,
  RECEIVED_TYPES,
  OTHER_OUT_TYPES,
} from "./stockService.js";

// ==========================================================
// STOCK FIGURES PER PRODUCT FOR A DATE RANGE (from and to are inclusive)
//   Opening  = stock at the END of the day before "from"
//   Received = purchases, opening stock, returns and stock added
//   Sold     = sales
//   OtherOut = damaged, missing or corrected-down stock
//   Closing  = stock at the END of "to"
// Every row must satisfy:  Opening + Received - Sold - OtherOut = Closing
// ==========================================================
export function getInventoryRows(from, to) {
  const products = getAll("products");
  const movements = getSortedMovements(); // voided entries are already left out
  const opening = getStockPositions(addDays(from, -1), movements);
  const closing = getStockPositions(to, movements);

  // One pass over the ledger adds up what moved inside the range.
  const flows = new Map(); // productId -> { received, sold, otherOut }
  for (const move of movements) {
    if (move.date < from || move.date > to) continue;
    const flow = flows.get(move.productId) ?? { received: 0, sold: 0, otherOut: 0 };
    if (RECEIVED_TYPES.includes(move.type)) flow.received += move.quantityChange;
    else if (move.type === "sale") flow.sold += -move.quantityChange;
    else if (OTHER_OUT_TYPES.includes(move.type)) flow.otherOut += -move.quantityChange;
    flows.set(move.productId, flow);
  }

  const rows = [];
  for (const product of products) {
    const isActive = product.isActive !== false;
    const openQty = opening.get(product.id)?.quantity ?? 0;
    const closeQty = closing.get(product.id)?.quantity ?? 0;
    const flow = flows.get(product.id) ?? { received: 0, sold: 0, otherOut: 0 };

    // An archived product is shown only if something happened in the range.
    const hadActivity = openQty !== 0 || flow.received !== 0 || flow.sold !== 0 || flow.otherOut !== 0;
    if (!isActive && !hadActivity) continue;

    // SAFETY CHECK: wrong numbers are worse than an error message.
    if (openQty + flow.received - flow.sold - flow.otherOut !== closeQty) {
      throw new Error(`Stock figures for ${product.name} do not balance. Please report this.`);
    }

    const openCost = opening.get(product.id)?.avgCostKobo ?? 0;
    const closeCost = closing.get(product.id)?.avgCostKobo ?? 0;
    rows.push({
      id: product.id,
      name: product.name,
      category: product.category || "Uncategorised",
      unit: product.unit,
      reorderLevel: product.reorderLevel,
      isActive,
      opening: openQty,
      received: flow.received,
      sold: flow.sold,
      otherOut: flow.otherOut,
      closing: closeQty,
      status: isActive ? getStockStatus(closeQty, product.reorderLevel) : "archived",
      avgCostKobo: closeCost || null,
      openingValueKobo: openQty > 0 ? openQty * openCost : 0,
      closingValueKobo: closeQty > 0 ? closeQty * closeCost : 0,
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

// Totals for the cards. Quantities are added up PER UNIT: crates and cartons
// are never added together.
export function getInventorySummary(rows) {
  const newBucket = () => ({ opening: 0, received: 0, sold: 0, otherOut: 0, closing: 0 });
  const byUnit = {};
  for (const unit of UNITS) byUnit[unit] = newBucket();

  let openingValueKobo = 0;
  let closingValueKobo = 0;
  const counts = { in: 0, low: 0, out: 0 };

  for (const row of rows) {
    const bucket = (byUnit[row.unit] ??= newBucket());
    bucket.opening += row.opening;
    bucket.received += row.received;
    bucket.sold += row.sold;
    bucket.otherOut += row.otherOut;
    bucket.closing += row.closing;
    openingValueKobo += row.openingValueKobo;
    closingValueKobo += row.closingValueKobo;
    if (row.status in counts) counts[row.status]++; // archived rows aren't counted
  }
  return { byUnit, openingValueKobo, closingValueKobo, counts };
}

// tab is "all", "low" or "out".
export function filterInventoryRows(rows, { tab = "all", search = "", category = "" }) {
  const needle = search.trim().toLowerCase();
  return rows.filter((row) => {
    if (tab === "low" && row.status !== "low") return false;
    if (tab === "out" && row.status !== "out") return false;
    if (category && row.category !== category) return false;
    if (needle && !`${row.name} ${row.category}`.toLowerCase().includes(needle)) return false;
    return true;
  });
}

// Products that need attention RIGHT NOW (today's stock): out of stock first,
// then low stock, the lowest first.
export function getStockAlerts() {
  const today = toISODate();
  return getInventoryRows(today, today)
    .filter((row) => row.status === "out" || row.status === "low")
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "out" ? -1 : 1;
      return a.closing / Math.max(a.reorderLevel, 1) - b.closing / Math.max(b.reorderLevel, 1);
    })
    .map((row) => ({
      name: row.name,
      unit: row.unit,
      quantity: row.closing,
      reorderLevel: row.reorderLevel,
      status: row.status,
    }));
}

// ==========================================================
// THE STOCK HISTORY (every ledger movement, newest first)
// ==========================================================
const TYPE_INFO = {
  purchase: { label: "Received", group: "received" },
  opening_stock: { label: "Opening stock", group: "received" },
  customer_return: { label: "Return", group: "received" },
  sale: { label: "Sold", group: "sold" },
  damage: { label: "Damaged / missing", group: "adjustment" },
  adjustment_in: { label: "Adjustment (+)", group: "adjustment" },
  adjustment_out: { label: "Adjustment (−)", group: "adjustment" },
};

export function getMovementList() {
  const productById = new Map(getAll("products").map((p) => [p.id, p]));
  const invoiceNo = new Map(getAll("sales").map((s) => [s.id, s.invoiceNo ?? ""]));
  const purchaseNo = new Map(getAll("purchases").map((p) => [p.id, p.purchaseNo ?? ""]));

  return getSortedMovements()
    .map((move) => {
      const info = TYPE_INFO[move.type] ?? { label: move.type, group: "adjustment" };
      const product = productById.get(move.productId);

      // The reference comes from the sale or purchase that caused the movement.
      let reference = move.reference ?? "";
      if (move.type === "sale") reference = invoiceNo.get(move.refId) ?? "";
      else if (move.type === "purchase") reference = purchaseNo.get(move.refId) ?? "";
      else if (move.type === "opening_stock") reference = "Opening stock";

      return {
        id: move.id,
        date: move.date,
        createdAt: move.createdAt,
        type: move.type,
        label: info.label,
        group: info.group,
        productName: product?.name ?? "Unknown product",
        unit: product?.unit ?? "unit",
        quantityChange: move.quantityChange,
        reference,
        note: move.reason ?? "",
      };
    })
    .reverse(); // the ledger is oldest first; the screen wants newest first
}

// type is "" (all), "received", "sold" or "adjustment".
export function filterMovements(list, { search = "", type = "", from = "", to = "" }) {
  const needle = search.trim().toLowerCase();
  return list.filter((move) => {
    if (type && move.group !== type) return false;
    if (from && move.date < from) return false;
    if (to && move.date > to) return false;
    if (needle && !`${move.productName} ${move.reference} ${move.note}`.toLowerCase().includes(needle)) {
      return false;
    }
    return true;
  });
}
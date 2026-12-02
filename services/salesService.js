import { PAYMENT_METHODS, END_OF_TIME } from "../config.js";
import { getAll, update } from "../data/store.js";
import { addDays, daysBetween, percentChange } from "../utils.js";
import { getCustomerBalances } from "./financeService.js";
import { assertNonEmptyText } from "./validation.js";

// Is ledger entry "a" later than entry "b"? The ledger order is: by date, then
// by the order entries were made (seq). Same order as the stock calculation.
const isAfter = (a, b) => a.date > b.date || (a.date === b.date && a.seq > b.seq);

// ----------------------------------------------------------
// WHEN CAN A SALE BE VOIDED? Returns a sentence explaining why not, or null.
//
// Rule 1: no purchase / opening stock of the same products AFTER the sale.
//   Average cost is recalculated at each purchase using the stock held then,
//   and that stock included what this sale took. Removing the sale later
//   would change those average costs after the fact.
//   (Later SALES don't matter: a sale's cost never depends on earlier sales.)
// Rule 2: for a credit sale, the customer must not have paid more than what
//   would remain owing. Otherwise their balance would turn negative.
// ----------------------------------------------------------
function getVoidBlockReason(sale, movements, balances) {
  if (sale.status === "voided") return "This sale is already voided.";

  const own = movements.filter((move) => move.refId === sale.id);
  for (const move of movements) {
    if (move.type !== "purchase" && move.type !== "opening_stock") continue;
    for (const ownMove of own) {
      if (move.productId === ownMove.productId && isAfter(move, ownMove)) {
        return (
          "Stock was purchased after this sale, so voiding it would change average costs " +
          "that were already used."
        );
      }
    }
  }

  if (sale.customerId) {
    const unpaid = sale.totalKobo - sale.amountPaidKobo;
    if ((balances.get(sale.customerId) ?? 0) - unpaid < 0) {
      return (
        "The customer has since paid more than would remain owing after this sale " +
        "is removed, so it can't be voided."
      );
    }
  }
  return null;
}

// All sales, newest first, with names and the void rule already worked out.
export function getSaleList() {
  const productById = new Map(getAll("products").map((p) => [p.id, p]));
  const customerById = new Map(getAll("customers").map((c) => [c.id, c]));
  const movements = getAll("stockMovements").filter((m) => !m.voided);
  const balances = getCustomerBalances(END_OF_TIME); // worked out ONCE for the whole list

  return getAll("sales")
    .map((sale) => ({
      ...sale,
      invoiceNo: sale.invoiceNo ?? "", // sales saved before invoice numbers have none
      voided: sale.status === "voided",
      customerName: customerById.get(sale.customerId)?.name ?? "Walk-in Customer",
      balanceKobo: sale.totalKobo - sale.amountPaidKobo, // unpaid AT THE TIME of sale
      voidBlockedReason: getVoidBlockReason(sale, movements, balances),
      lines: sale.lines.map((line) => {
        const product = productById.get(line.productId);
        return {
          ...line,
          productName: product?.name ?? "Unknown product",
          unit: product?.unit ?? "unit",
          lineTotalKobo: line.quantity * line.unitPriceKobo,
        };
      }),
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq);
}

// Total, count and average of non-voided sales between two dates (inclusive).
function sumSales(list, from, to) {
  let revenueKobo = 0;
  let count = 0;
  for (const sale of list) {
    if (sale.voided || sale.date < from || sale.date > to) continue;
    revenueKobo += sale.totalKobo;
    count++;
  }
  return {
    revenueKobo,
    count,
    averageKobo: count === 0 ? 0 : Math.round(revenueKobo / count), // nearest kobo
  };
}

// Figures for the four cards. The selected range is compared with the SAME
// number of days immediately before it (a 7-day range vs the 7 days before).
export function getSalesSummary(list, from, to, today) {
  const length = daysBetween(from, to) + 1;
  const range = sumSales(list, from, to);
  const previous = sumSales(list, addDays(from, -length), addDays(from, -1));
  const todayTotals = sumSales(list, today, today);
  const yesterday = sumSales(list, addDays(today, -1), addDays(today, -1));

  return {
    range: {
      ...range,
      revenueChange: percentChange(range.revenueKobo, previous.revenueKobo),
      averageChange: percentChange(range.averageKobo, previous.averageKobo),
    },
    today: {
      ...todayTotals,
      change: percentChange(todayTotals.revenueKobo, yesterday.revenueKobo),
    },
  };
}

// Sales value by payment method. "Credit" means sales MADE on credit (the
// whole sale value), whether or not part was paid at the time.
export function getPaymentBreakdown(list, from, to) {
  const sales = list.filter((s) => !s.voided && s.date >= from && s.date <= to);
  const totalKobo = sales.reduce((sum, sale) => sum + sale.totalKobo, 0);
  const items = PAYMENT_METHODS.map((method) => {
    const amount = sales
      .filter((sale) => sale.paymentMethod === method)
      .reduce((sum, sale) => sum + sale.totalKobo, 0);
    return {
      method,
      totalKobo: amount,
      percent: totalKobo === 0 ? 0 : Math.round((amount / totalKobo) * 100),
    };
  });
  return { totalKobo, items };
}

// Best sellers by sales value, with each one's share of all sales in the range.
export function getTopProducts(list, from, to, limit = 5) {
  const sales = list.filter((s) => !s.voided && s.date >= from && s.date <= to);
  const totalKobo = sales.reduce((sum, sale) => sum + sale.totalKobo, 0);

  const byProduct = new Map();
  for (const sale of sales) {
    for (const line of sale.lines) {
      const entry = byProduct.get(line.productId) ?? {
        name: line.productName,
        unit: line.unit,
        quantity: 0,
        revenueKobo: 0,
      };
      entry.quantity += line.quantity;
      entry.revenueKobo += line.lineTotalKobo;
      byProduct.set(line.productId, entry);
    }
  }

  return [...byProduct.values()]
    .sort((a, b) => b.revenueKobo - a.revenueKobo)
    .slice(0, limit)
    .map((entry) => ({
      ...entry,
      percent: totalKobo === 0 ? 0 : Math.round((entry.revenueKobo / totalKobo) * 100),
    }));
}

export function filterSales(list, { search = "", from = "", to = "", showVoided = false }) {
  const needle = search.trim().toLowerCase();
  return list.filter((sale) => {
    if (sale.voided && !showVoided) return false;
    if (from && sale.date < from) return false;
    if (to && sale.date > to) return false;
    if (needle) {
      const haystack = [sale.invoiceNo, sale.customerName, ...sale.lines.map((l) => l.productName)]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

// Voids a sale: its stock movements are flagged (not deleted), so the stock
// goes back and the history stays for audit. Saves aren't "all or nothing" in
// browser storage: we flag the movements first and the sale last.
export function voidSale(saleId, reason) {
  assertNonEmptyText(reason, "Reason");

  const sale = getAll("sales").find((s) => s.id === saleId);
  if (!sale) throw new Error("Sale not found.");

  const movements = getAll("stockMovements").filter((m) => !m.voided);
  const blocked = getVoidBlockReason(sale, movements, getCustomerBalances(END_OF_TIME));
  if (blocked) throw new Error(blocked);

  const cleanReason = reason.trim();
  for (const move of movements.filter((m) => m.refId === sale.id)) {
    update("stockMovements", move.id, { voided: true, voidReason: cleanReason });
  }
  return update("sales", sale.id, {
    status: "voided",
    voidReason: cleanReason,
    voidedAt: new Date().toISOString(),
  });
}
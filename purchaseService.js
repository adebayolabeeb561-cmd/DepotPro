import { getAll, update } from "../data/store.js";
import { addDays, daysBetween, percentChange } from "../utils.js";
import { buildBuckets } from "./dashboardService.js";
import { assertNonEmptyText } from "./validation.js";

// ----------------------------------------------------------
// WHEN CAN A PURCHASE BE VOIDED?
// Only when no OTHER movement has been recorded for any of its products
// afterwards ("afterwards" = entered later, by seq, so backdated entries count).
// WHY: average cost and the cost frozen on sales were calculated WITH this
// purchase. Removing it later would make those numbers wrong.
// Returns a sentence explaining why not, or null when voiding is allowed.
// ----------------------------------------------------------
function getVoidBlockReason(purchase, movements, productById) {
  if (purchase.status === "voided") return "This purchase is already voided.";

  const ownIds = new Set();
  const ownSeqByProduct = new Map();
  for (const move of movements) {
    if (move.refId !== purchase.id) continue;
    ownIds.add(move.id);
    ownSeqByProduct.set(move.productId, Math.max(ownSeqByProduct.get(move.productId) ?? 0, move.seq));
  }

  for (const move of movements) {
    if (ownIds.has(move.id)) continue;
    const ownSeq = ownSeqByProduct.get(move.productId);
    if (ownSeq !== undefined && move.seq > ownSeq) {
      const name = productById.get(move.productId)?.name ?? "one of its products";
      return (
        `Later stock movements exist for ${name}, so voiding would change costs and stock ` +
        "already used. Record a stock adjustment instead."
      );
    }
  }
  return null;
}

// All purchases, newest first, with product names and the void rule worked out.
// Purchases saved by earlier versions lack some fields; they get safe defaults.
export function getPurchaseList() {
  const productById = new Map(getAll("products").map((p) => [p.id, p]));
  const movements = getAll("stockMovements").filter((m) => !m.voided);

  return getAll("purchases")
    .map((purchase) => ({
      ...purchase,
      purchaseNo: purchase.purchaseNo ?? "",
      paymentMethod: purchase.paymentMethod ?? "", // "" = not recorded (older purchase)
      reference: purchase.reference ?? "",
      notes: purchase.notes ?? "",
      voided: purchase.status === "voided",
      voidBlockedReason: getVoidBlockReason(purchase, movements, productById),
      lines: purchase.lines.map((line) => {
        const product = productById.get(line.productId);
        return {
          ...line,
          productName: product?.name ?? "Unknown product",
          unit: product?.unit ?? "unit",
          lineTotalKobo: line.quantity * line.unitCostKobo,
        };
      }),
    }))
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq);
}

// Total, count and average of non-voided purchases between two dates (inclusive).
function sumPurchases(list, from, to) {
  let totalKobo = 0;
  let count = 0;
  for (const purchase of list) {
    if (purchase.voided || purchase.date < from || purchase.date > to) continue;
    totalKobo += purchase.totalKobo;
    count++;
  }
  return { totalKobo, count, averageKobo: count === 0 ? 0 : Math.round(totalKobo / count) };
}

// Figures for the cards. The chosen range is compared with the SAME number of
// days immediately before it. "Today" is compared with yesterday.
export function getPurchaseSummary(list, from, to, today) {
  const length = daysBetween(from, to) + 1;
  const range = sumPurchases(list, from, to);
  const previous = sumPurchases(list, addDays(from, -length), addDays(from, -1));
  const todayTotals = sumPurchases(list, today, today);
  const yesterday = sumPurchases(list, addDays(today, -1), addDays(today, -1));

  return {
    range: {
      ...range,
      totalChange: percentChange(range.totalKobo, previous.totalKobo),
      averageChange: percentChange(range.averageKobo, previous.averageKobo),
    },
    today: {
      ...todayTotals,
      change: percentChange(todayTotals.totalKobo, yesterday.totalKobo),
    },
  };
}

// Suppliers ranked by how much you spent with them in the range, with each
// one's share of all purchases.
export function getTopSuppliers(list, from, to, limit = 5) {
  const purchases = list.filter((p) => !p.voided && p.date >= from && p.date <= to);
  const totalKobo = purchases.reduce((sum, p) => sum + p.totalKobo, 0);

  const bySupplier = new Map();
  for (const purchase of purchases) {
    const key = purchase.supplierName.toLowerCase(); // "Mega Foods" and "mega foods" are one supplier
    const entry = bySupplier.get(key) ?? { name: purchase.supplierName, count: 0, totalKobo: 0 };
    entry.count++;
    entry.totalKobo += purchase.totalKobo;
    bySupplier.set(key, entry);
  }

  return [...bySupplier.values()]
    .sort((a, b) => b.totalKobo - a.totalKobo)
    .slice(0, limit)
    .map((entry) => ({
      ...entry,
      percent: totalKobo === 0 ? 0 : Math.round((entry.totalKobo / totalKobo) * 100),
    }));
}

// Purchase totals per chart point (voided purchases never count).
export function getPurchasesTrend(range, endDate) {
  const buckets = buildBuckets(range, endDate);
  const active = getAll("purchases").filter((p) => p.status !== "voided");
  const totals = buckets.map((bucket) =>
    active
      .filter((p) => p.date >= bucket.from && p.date <= bucket.to)
      .reduce((sum, p) => sum + p.totalKobo, 0)
  );
  return { labels: buckets.map((b) => b.label), totals };
}

// The last unit cost paid for each product (productId -> kobo). Shown as a
// hint in the form; it is NEVER filled in automatically, because a silently
// pre-filled cost is an easy way to record a wrong one.
export function getLastPurchaseCosts() {
  const costs = new Map();
  getAll("stockMovements")
    .filter((m) => m.type === "purchase" && !m.voided)
    .sort((a, b) => a.date.localeCompare(b.date) || a.seq - b.seq)
    .forEach((move) => costs.set(move.productId, move.unitCostKobo)); // later ones overwrite earlier
  return costs;
}

export function filterPurchases(list, { search = "", from = "", to = "", showVoided = false }) {
  const needle = search.trim().toLowerCase();
  return list.filter((purchase) => {
    if (purchase.voided && !showVoided) return false;
    if (from && purchase.date < from) return false;
    if (to && purchase.date > to) return false;
    if (needle) {
      const haystack = [
        purchase.purchaseNo,
        purchase.supplierName,
        purchase.reference,
        ...purchase.lines.map((line) => line.productName),
      ]
        .join(" ")
        .toLowerCase();
      if (!haystack.includes(needle)) return false;
    }
    return true;
  });
}

// Voids a purchase: its ledger entries are flagged (not deleted), so history
// stays for audit but no calculation uses them any more. Browser storage can't
// do "all or nothing" saves, so we flag the movements first and the purchase
// last. A real database (later) will make this atomic.
export function voidPurchase(purchaseId, reason) {
  assertNonEmptyText(reason, "Reason");

  const purchase = getAll("purchases").find((p) => p.id === purchaseId);
  if (!purchase) throw new Error("Purchase not found.");

  const productById = new Map(getAll("products").map((p) => [p.id, p]));
  const movements = getAll("stockMovements").filter((m) => !m.voided);
  const blocked = getVoidBlockReason(purchase, movements, productById);
  if (blocked) throw new Error(blocked);

  const cleanReason = reason.trim();
  for (const move of movements.filter((m) => m.refId === purchase.id)) {
    update("stockMovements", move.id, { voided: true, voidReason: cleanReason });
  }
  return update("purchases", purchase.id, {
    status: "voided",
    voidReason: cleanReason,
    voidedAt: new Date().toISOString(),
  });
}
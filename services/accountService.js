import { ACCOUNT_LABELS, MONEY_IN_PURPOSES, MONEY_OUT_PURPOSES, END_OF_TIME } from "../config.js";
import { getAll, add, update } from "../data/store.js";
import { addDays, toISODate, formatNaira } from "../utils.js";
import { getOutstandingDebts } from "./financeService.js";
import {
  assertDate,
  assertPositiveInteger,
  assertNonEmptyText,
  assertOneOf,
} from "./validation.js";

const ACCOUNT_KEYS = Object.keys(ACCOUNT_LABELS); // ["cash", "bank"]
const isActive = (record) => record.status !== "voided";
const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

// ----------------------------------------------------------
// WHICH ACCOUNT DOES A PAYMENT BELONG TO?
//   cash -> Cash        card, transfer -> Bank
//   anything else (no method recorded) -> Cash, flagged as "assumed"
// ----------------------------------------------------------
function accountFor(method) {
  if (method === "card" || method === "transfer") return { account: "bank", assumed: false };
  if (method === "cash") return { account: "cash", assumed: false };
  return { account: "cash", assumed: true };
}

// ==========================================================
// THE MONEY LEDGER
// Every movement of money, built from records that already exist plus the
// manual entries in "accountEntries". Voided records are left out.
//
// Each line: { key, date, seq, createdAt, account, direction ("in"/"out"),
//   amountKobo, kind, description, reference, assumed, assumedNote,
//   manualId (set only for entries made on this page), balanceKobo }
// balanceKobo = that account's balance right AFTER this line.
// ==========================================================
export function getLedger({ excludeEntryId = null } = {}) {
  const customerName = new Map(getAll("customers").map((c) => [c.id, c.name]));
  const lines = [];
  const base = { assumed: false, assumedNote: "", manualId: null, reference: "" };

  // ----- sales: only the part PAID at the time of the sale is money in -----
  for (const sale of getAll("sales")) {
    if (!isActive(sale)) continue;
    const onCredit = sale.paymentMethod === "credit";
    const paidKobo = onCredit ? sale.amountPaidKobo : sale.totalKobo;
    if (paidKobo <= 0) continue;
    // A credit sale's upfront part has no recorded method: it is treated as cash.
    const { account, assumed } = accountFor(onCredit ? "" : sale.paymentMethod);
    lines.push({
      ...base,
      key: `sale:${sale.id}`, date: sale.date, seq: sale.seq, createdAt: sale.createdAt, order: 1,
      account, direction: "in", amountKobo: paidKobo, kind: "Sale",
      description: `Sale ${sale.invoiceNo ?? ""}${onCredit ? " (part payment)" : ""}`.trim(),
      reference: sale.invoiceNo ?? "",
      assumed,
      assumedNote: assumed ? "Part payment on a credit sale: the payment method isn't asked, so it is counted as Cash." : "",
    });
  }

  // ----- customer debt payments: money in -----
  for (const payment of getAll("payments")) {
    if (!isActive(payment)) continue;
    const { account, assumed } = accountFor(payment.method ?? "");
    lines.push({
      ...base,
      key: `payment:${payment.id}`, date: payment.date, seq: payment.seq, createdAt: payment.createdAt, order: 1,
      account, direction: "in", amountKobo: payment.amountKobo, kind: "Customer payment",
      description: `Payment from ${customerName.get(payment.customerId) ?? "a customer"}`,
      assumed,
      assumedNote: assumed ? "Payment method not recorded: counted as Cash." : "",
    });
  }

  // ----- purchases: money out (treated as paid in full) -----
  for (const purchase of getAll("purchases")) {
    if (!isActive(purchase)) continue;
    const { account, assumed } = accountFor(purchase.paymentMethod ?? "");
    lines.push({
      ...base,
      key: `purchase:${purchase.id}`, date: purchase.date, seq: purchase.seq, createdAt: purchase.createdAt, order: 1,
      account, direction: "out", amountKobo: purchase.totalKobo, kind: "Purchase",
      description: `Purchase ${purchase.purchaseNo ?? ""} from ${purchase.supplierName}`.replace("  ", " "),
      reference: purchase.purchaseNo ?? "",
      assumed,
      assumedNote: assumed ? "Payment method not recorded: counted as Cash." : "",
    });
  }

  // ----- expenses: money out -----
  for (const expense of getAll("expenses")) {
    if (!isActive(expense)) continue;
    const { account, assumed } = accountFor(expense.paymentMethod ?? "");
    lines.push({
      ...base,
      key: `expense:${expense.id}`, date: expense.date, seq: expense.seq, createdAt: expense.createdAt, order: 1,
      account, direction: "out", amountKobo: expense.amountKobo, kind: "Expense",
      description: `${expense.description} (${expense.category})`,
      reference: expense.expenseNo ?? "",
      assumed,
      assumedNote: assumed ? "Payment method not recorded: counted as Cash." : "",
    });
  }

  // ----- manual entries made on this page -----
  for (const entry of getAll("accountEntries")) {
    if (!isActive(entry) || entry.id === excludeEntryId) continue;
    const common = { ...base, date: entry.date, seq: entry.seq, createdAt: entry.createdAt, amountKobo: entry.amountKobo, manualId: entry.id, reference: entry.entryNo };

    if (entry.kind === "opening") {
      // order 0 puts an opening balance FIRST on its date, before that day's activity.
      lines.push({ ...common, key: `entry:${entry.id}`, order: 0, account: entry.account, direction: "in", kind: "Opening balance", description: "Opening balance" });
    } else if (entry.kind === "deposit") {
      lines.push({ ...common, key: `entry:${entry.id}`, order: 1, account: entry.account, direction: "in", kind: "Money in", description: `${entry.purpose}: ${entry.description}` });
    } else if (entry.kind === "withdrawal") {
      lines.push({ ...common, key: `entry:${entry.id}`, order: 1, account: entry.account, direction: "out", kind: "Money out", description: `${entry.purpose}: ${entry.description}` });
    } else if (entry.kind === "transfer") {
      // One transfer is TWO lines: out of one account, into the other.
      const label = entry.note ? ` (${entry.note})` : "";
      lines.push({ ...common, key: `entry:${entry.id}:out`, order: 1, account: entry.fromAccount, direction: "out", kind: "Transfer", description: `Transfer to ${ACCOUNT_LABELS[entry.toAccount]}${label}` });
      lines.push({ ...common, key: `entry:${entry.id}:in`, order: 1, account: entry.toAccount, direction: "in", kind: "Transfer", description: `Transfer from ${ACCOUNT_LABELS[entry.fromAccount]}${label}` });
    }
  }

  // Oldest first: by date, then opening balances first, then the order entered.
  // "index" keeps the two halves of a transfer in the order they were created.
  lines.forEach((line, index) => (line.index = index));
  lines.sort((a, b) => a.date.localeCompare(b.date) || a.order - b.order || a.seq - b.seq || a.index - b.index);

  const running = Object.fromEntries(ACCOUNT_KEYS.map((key) => [key, 0]));
  for (const line of lines) {
    running[line.account] += line.direction === "in" ? line.amountKobo : -line.amountKobo;
    line.balanceKobo = running[line.account];
  }
  return { lines, balances: { ...running } };
}

// Each account's balance at the END of a date.
export function balancesAsOf(lines, date) {
  const result = Object.fromEntries(ACCOUNT_KEYS.map((key) => [key, 0]));
  for (const line of lines) {
    if (line.date > date) break; // sorted by date, so we can stop early
    result[line.account] += line.direction === "in" ? line.amountKobo : -line.amountKobo;
  }
  return result;
}

// The lowest each account's balance ever reached (never above 0).
function lowestBalances(lines) {
  const lowest = Object.fromEntries(ACCOUNT_KEYS.map((key) => [key, 0]));
  for (const line of lines) lowest[line.account] = Math.min(lowest[line.account], line.balanceKobo);
  return lowest;
}

// How much can safely be taken out of an account on a date: the smaller of
// "balance on that date" and "balance now" (same idea as available stock).
export function getAvailableBalance(account, date) {
  const { lines } = getLedger();
  return Math.min(balancesAsOf(lines, date)[account], balancesAsOf(lines, END_OF_TIME)[account]);
}

// ==========================================================
// EVERYTHING THE PAGE NEEDS FOR THE CHOSEN DATES
// ==========================================================
export function getAccountsOverview(from, to) {
  const { lines } = getLedger();
  const before = balancesAsOf(lines, addDays(from, -1)); // balances when the range started
  const atEnd = balancesAsOf(lines, to); // balances at the end of the range

  // Money in/out during the range. Transfers and opening balances just move
  // or set money, so they are not counted as in or out.
  let inKobo = 0;
  let outKobo = 0;
  for (const line of lines) {
    if (line.date < from || line.date > to) continue;
    if (line.kind === "Transfer" || line.kind === "Opening balance") continue;
    if (line.direction === "in") inKobo += line.amountKobo;
    else outKobo += line.amountKobo;
  }

  const entries = getAll("accountEntries").filter(isActive);
  const firstMovement = lines.find((line) => line.kind !== "Opening balance");

  return {
    lines,
    before,
    atEnd,
    totalKobo: atEnd.cash + atEnd.bank,
    totalBeforeKobo: before.cash + before.bank,
    receivableKobo: getOutstandingDebts(to).totalKobo,
    receivableBeforeKobo: getOutstandingDebts(addDays(from, -1)).totalKobo,
    inKobo,
    outKobo,
    assumedCount: lines.filter((line) => line.assumed).length,
    firstMovementDate: firstMovement ? firstMovement.date : null,
    hasOpening: Object.fromEntries(
      ACCOUNT_KEYS.map((key) => [key, entries.some((e) => e.kind === "opening" && e.account === key)])
    ),
  };
}

// account is "" or "cash"/"bank"; direction is "" or "in"/"out". Newest first.
export function filterLedger(lines, { search = "", account = "", direction = "", from = "", to = "" }) {
  const needle = search.trim().toLowerCase();
  return lines
    .filter((line) => {
      if (account && line.account !== account) return false;
      if (direction && line.direction !== direction) return false;
      if (from && line.date < from) return false;
      if (to && line.date > to) return false;
      if (needle && !`${line.description} ${line.reference} ${line.kind}`.toLowerCase().includes(needle)) return false;
      return true;
    })
    .reverse(); // the ledger is oldest first; the screen wants newest first
}

// The latest entries recorded, newest first (by the order they were made).
export function getRecentLines(lines, limit = 5) {
  return [...lines].sort((a, b) => b.seq - a.seq || b.index - a.index).slice(0, limit);
}

// ==========================================================
// RECORDING FUNCTIONS (manual entries)
// ==========================================================
function nextEntryNumber(date) {
  const prefix = `ACC-${date.slice(0, 4)}-`;
  let highest = 0;
  for (const entry of getAll("accountEntries")) {
    if (entry.entryNo && entry.entryNo.startsWith(prefix)) {
      highest = Math.max(highest, Number(entry.entryNo.slice(prefix.length)));
    }
  }
  return prefix + String(highest + 1).padStart(5, "0");
}

function checkDateAndAmount(date, amountKobo) {
  assertDate(date);
  if (date > toISODate()) throw new Error("Date cannot be in the future.");
  assertPositiveInteger(amountKobo, "Amount");
  if (!Number.isSafeInteger(amountKobo)) throw new Error("This amount is too large.");
}

// Money can only leave an account if the account holds enough.
function checkFunds(account, date, amountKobo) {
  const available = getAvailableBalance(account, date);
  if (amountKobo > available) {
    throw new Error(`Only ${formatNaira(Math.max(available, 0))} is available in ${ACCOUNT_LABELS[account]}.`);
  }
}

// The money you already had before you started recording. One per account.
export function recordOpeningBalance({ date, account, amountKobo }) {
  checkDateAndAmount(date, amountKobo);
  assertOneOf(account, ACCOUNT_KEYS, "Account");
  const exists = getAll("accountEntries").some((e) => isActive(e) && e.kind === "opening" && e.account === account);
  if (exists) {
    throw new Error(`${ACCOUNT_LABELS[account]} already has an opening balance. Void it first to set a different one.`);
  }
  return add("accountEntries", { entryNo: nextEntryNumber(date), status: "active", kind: "opening", date, account, amountKobo });
}

function recordMoney(kind, { date, account, purpose, description, amountKobo }) {
  checkDateAndAmount(date, amountKobo);
  assertOneOf(account, ACCOUNT_KEYS, "Account");
  assertOneOf(purpose, kind === "deposit" ? MONEY_IN_PURPOSES : MONEY_OUT_PURPOSES, "Purpose");
  const cleanDescription = clean(description);
  assertNonEmptyText(cleanDescription, "Description");
  if (cleanDescription.length > 100) throw new Error("Description must be 100 characters or fewer.");
  if (kind === "withdrawal") checkFunds(account, date, amountKobo);

  return add("accountEntries", {
    entryNo: nextEntryNumber(date), status: "active", kind, date, account, purpose, description: cleanDescription, amountKobo,
  });
}
export const recordMoneyIn = (input) => recordMoney("deposit", input);
export const recordMoneyOut = (input) => recordMoney("withdrawal", input);

export function recordTransfer({ date, fromAccount, toAccount, amountKobo, note = "" }) {
  checkDateAndAmount(date, amountKobo);
  assertOneOf(fromAccount, ACCOUNT_KEYS, "From account");
  assertOneOf(toAccount, ACCOUNT_KEYS, "To account");
  if (fromAccount === toAccount) throw new Error("Choose two different accounts.");
  const cleanNote = clean(note);
  if (cleanNote.length > 100) throw new Error("Note must be 100 characters or fewer.");
  checkFunds(fromAccount, date, amountKobo);

  return add("accountEntries", {
    entryNo: nextEntryNumber(date), status: "active", kind: "transfer", date, fromAccount, toAccount, amountKobo, note: cleanNote,
  });
}

// Cancels a manual entry: it is flagged (not deleted), so history stays but
// it no longer counts. Refused if later payments depend on it and removing it
// would push an account below zero.
export function voidAccountEntry(entryId, reason) {
  assertNonEmptyText(reason, "Reason");
  if (reason.trim().length > 120) throw new Error("Reason must be 120 characters or fewer.");

  const entry = getAll("accountEntries").find((e) => e.id === entryId);
  if (!entry) throw new Error("Entry not found.");
  if (entry.status === "voided") throw new Error("This entry is already voided.");

  const before = lowestBalances(getLedger().lines);
  const after = lowestBalances(getLedger({ excludeEntryId: entryId }).lines);
  for (const key of ACCOUNT_KEYS) {
    if (after[key] < 0 && after[key] < before[key]) {
      throw new Error(
        `Voiding this would leave ${ACCOUNT_LABELS[key]} short by ${formatNaira(-after[key])} at some point, ` +
          "because later payments depend on it."
      );
    }
  }
  return update("accountEntries", entryId, {
    status: "voided",
    voidReason: reason.trim(),
    voidedAt: new Date().toISOString(),
  });
}
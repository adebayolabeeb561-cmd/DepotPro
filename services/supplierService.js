import { getAll, add } from "../data/store.js";
import { assertNonEmptyText } from "./validation.js";

const clean = (value) => String(value ?? "").trim().replace(/\s+/g, " ");

// All suppliers, A to Z.
export function getSuppliers() {
  return getAll("suppliers").sort((a, b) => a.name.localeCompare(b.name));
}

// Names must be unique (ignoring capital letters), so one supplier's purchases
// can't split across "Mega Foods" and "mega foods".
export function addSupplier({ name, phone = "" }) {
  const cleanName = clean(name);
  assertNonEmptyText(cleanName, "Supplier name");
  if (cleanName.length > 80) throw new Error("Supplier name must be 80 characters or fewer.");

  const duplicate = getAll("suppliers").some(
    (supplier) => clean(supplier.name).toLowerCase() === cleanName.toLowerCase()
  );
  if (duplicate) throw new Error(`A supplier named "${cleanName}" already exists.`);

  const cleanPhone = clean(phone);
  if (cleanPhone && !/^[+\d][\d\s()-]{6,19}$/.test(cleanPhone)) {
    throw new Error("Phone number should be 7 to 20 digits, like 0803 000 0000.");
  }
  return add("suppliers", { name: cleanName, phone: cleanPhone });
}

// Purchases recorded BEFORE the suppliers list existed only stored a supplier
// NAME. This creates a supplier record for each such name, so they appear in
// the dropdown. Safe to run many times: it only adds the ones that are missing
// and never changes a purchase.
export function syncSuppliersFromPurchases() {
  const known = new Set(getAll("suppliers").map((s) => clean(s.name).toLowerCase()));
  for (const purchase of getAll("purchases")) {
    const name = clean(purchase.supplierName);
    if (!name || known.has(name.toLowerCase())) continue;
    add("suppliers", { name, phone: "" });
    known.add(name.toLowerCase());
  }
}
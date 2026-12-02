import { UNITS, END_OF_TIME, DEFAULT_CATEGORIES } from "../config.js";
import { getAll, add, update, remove } from "../data/store.js";
import { toISODate } from "../utils.js";
import { getStockPositions, getStockStatus, recordOpeningStock } from "./stockService.js";
import {
  assertDate,
  assertPositiveInteger,
  assertNonNegativeInteger,
  assertOneOf,
} from "./validation.js";

// A product counts as active unless it was archived. (Products saved before
// this feature have no isActive field, so "missing" must mean active.)
const isActive = (product) => product.isActive !== false;

// Trims and collapses repeated spaces: "  Pepsi   50cl " -> "Pepsi 50cl".
function cleanText(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ");
}

// If "drinks" is typed and "Drinks" already exists, reuse the existing spelling.
// WHY: otherwise "Drinks", "drinks" and "DRINKS" become three separate categories.
function matchExisting(value, existing) {
  const found = existing.find((item) => item.toLowerCase() === value.toLowerCase());
  return found ?? value;
}

function hasHistory(productId) {
  return getAll("stockMovements").some((m) => m.productId === productId);
}

// Checks every field and returns a CLEAN copy. Used by add AND edit,
// so both follow exactly the same rules.
function validateProductFields(input, allProducts, ignoreId) {
  const name = cleanText(input.name);
  if (name.length < 2 || name.length > 80) {
    throw new Error("Product name must be 2 to 80 characters.");
  }
  const duplicate = allProducts.some(
    (p) => p.id !== ignoreId && isActive(p) && p.name.toLowerCase() === name.toLowerCase()
  );
  if (duplicate) throw new Error(`A product named "${name}" already exists.`);

  let category = cleanText(input.category);
  if (category === "") throw new Error("Category is required.");
  if (category.length > 40) throw new Error("Category must be 40 characters or fewer.");
  category = matchExisting(category, [
    ...DEFAULT_CATEGORIES,
    ...allProducts.map((p) => p.category).filter(Boolean),
  ]);

  let brand = cleanText(input.brand);
  if (brand.length > 40) throw new Error("Brand must be 40 characters or fewer.");
  if (brand) brand = matchExisting(brand, allProducts.map((p) => p.brand).filter(Boolean));

  assertOneOf(input.unit, UNITS, "Unit");
  assertPositiveInteger(input.sellingPriceKobo, "Selling price");
  assertNonNegativeInteger(input.reorderLevel, "Reorder level");

  return {
    name,
    category,
    brand,
    unit: input.unit,
    sellingPriceKobo: input.sellingPriceKobo,
    reorderLevel: input.reorderLevel,
  };
}

// ==========================================================
// CREATING, EDITING, ARCHIVING, DELETING
// ==========================================================

// openingStock (optional) = { quantity, unitCostKobo, date }
export function addProduct(input) {
  const fields = validateProductFields(input, getAll("products"), null);

  // Validate the opening stock BEFORE saving the product, so we never end up
  // with a product saved but its stock rejected.
  let opening = null;
  if (input.openingStock) {
    const { quantity, unitCostKobo, date } = input.openingStock;
    assertDate(date, "Opening stock date");
    if (date > toISODate()) throw new Error("Opening stock date cannot be in the future.");
    assertPositiveInteger(quantity, "Opening stock quantity");
    assertPositiveInteger(unitCostKobo, "Opening stock cost per unit");
    opening = { quantity, unitCostKobo, date };
  }

  const product = add("products", { ...fields, isActive: true });
  if (opening) recordOpeningStock({ productId: product.id, ...opening });
  return product;
}

export function updateProduct(productId, input) {
  const all = getAll("products");
  const existing = all.find((p) => p.id === productId);
  if (!existing) throw new Error("Product not found.");
  if (!isActive(existing)) throw new Error("Archived products cannot be edited.");

  const fields = validateProductFields(input, all, productId);
  if (fields.unit !== existing.unit && hasHistory(productId)) {
    throw new Error("The unit can't be changed after stock has been recorded for this product.");
  }
  return update("products", productId, fields);
}

// Archive = hide from lists but keep for past reports. Only allowed at zero
// stock, otherwise that stock (and its value) would vanish from current reports.
export function archiveProduct(productId) {
  const product = getAll("products").find((p) => p.id === productId);
  if (!product) throw new Error("Product not found.");

  const quantity = getStockPositions(END_OF_TIME).get(productId)?.quantity ?? 0;
  if (quantity !== 0) {
    throw new Error(
      `"${product.name}" still has ${quantity} ${product.unit}(s) in stock. ` +
        "Sell, write off or adjust the stock to 0 before archiving."
    );
  }
  return update("products", productId, { isActive: false });
}

// Real deletion is ONLY for products that were never used (typing mistakes).
export function deleteProduct(productId) {
  if (hasHistory(productId)) {
    throw new Error("This product has stock history and can't be deleted. Archive it instead.");
  }
  remove("products", productId);
}

// ==========================================================
// READING (everything the products page displays)
// ==========================================================

// All active products with their CURRENT stock, average cost and status.
export function getProductList() {
  const positions = getStockPositions(toISODate());
  const withHistory = new Set(getAll("stockMovements").map((m) => m.productId));

  return getAll("products")
    .filter(isActive)
    .map((product) => {
      const position = positions.get(product.id);
      const quantity = position?.quantity ?? 0;
      // null = no cost known yet (no stock was ever received), shown as a dash.
      const avgCostKobo = position && position.avgCostKobo > 0 ? position.avgCostKobo : null;
      return {
        ...product,
        category: product.category || "Uncategorised",
        brand: product.brand || "",
        quantity,
        avgCostKobo,
        stockValueKobo: quantity > 0 && avgCostKobo ? quantity * avgCostKobo : 0,
        status: getStockStatus(quantity, product.reorderLevel),
        hasHistory: withHistory.has(product.id),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

export function getProductSummary(list) {
  return {
    total: list.length,
    categoryCount: new Set(list.map((p) => p.category)).size,
    brandCount: new Set(list.filter((p) => p.brand).map((p) => p.brand)).size,
    inStock: list.filter((p) => p.status === "in").length,
    lowStock: list.filter((p) => p.status === "low").length,
    outOfStock: list.filter((p) => p.status === "out").length,
  };
}

// [{ name: "Drinks", count: 42 }, ...] biggest first.
export function getCategoryCounts(list) {
  const counts = new Map();
  for (const product of list) {
    counts.set(product.category, (counts.get(product.category) || 0) + 1);
  }
  return [...counts.entries()]
    .map(([name, count]) => ({ name, count }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

// status is "all", "in", "low" or "out".
export function filterProducts(list, { search = "", category = "", brand = "", status = "all" }) {
  const needle = search.trim().toLowerCase();
  return list.filter((product) => {
    if (category && product.category !== category) return false;
    if (brand && product.brand !== brand) return false;
    if (status !== "all" && product.status !== status) return false;
    if (needle && !`${product.name} ${product.category} ${product.brand}`.toLowerCase().includes(needle)) {
      return false;
    }
    return true;
  });
}

// Cuts a list into pages. An out-of-range page number is corrected
// (for example, after deleting the last product on the last page).
export function paginate(items, page, pageSize) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const startIndex = (safePage - 1) * pageSize;
  return {
    items: items.slice(startIndex, startIndex + pageSize),
    page: safePage,
    totalPages,
    total: items.length,
    startIndex,
    from: items.length === 0 ? 0 : startIndex + 1,
    to: Math.min(startIndex + pageSize, items.length),
  };
}

// Latest stock movements for one product, newest first (for the details view).
export function getProductMovements(productId, limit = 10) {
  return getAll("stockMovements")
    .filter((m) => m.productId === productId && !m.voided)
    .sort((a, b) => b.date.localeCompare(a.date) || b.seq - a.seq)
    .slice(0, limit);
}
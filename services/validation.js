// Reusable checks. Every "record" function in the app validates its input
// with these BEFORE saving anything, so bad data never enters the system.
// Each check throws an Error with a clear message the screen can display.

export function assertDate(value, label = "Date") {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new Error(`${label} must be a date like 2026-11-19.`);
  }
  // Catches impossible dates like 2026-02-31 (JS would silently turn it into March).
  const [year, month, day] = value.split("-").map(Number);
  const check = new Date(year, month - 1, day);
  if (
    check.getFullYear() !== year ||
    check.getMonth() !== month - 1 ||
    check.getDate() !== day
  ) {
    throw new Error(`${label} is not a real calendar date.`);
  }
}

// Whole number above zero. Used for quantities and money in kobo.
export function assertPositiveInteger(value, label) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`${label} must be a whole number greater than 0.`);
  }
}

export function assertNonNegativeInteger(value, label) {
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`${label} must be a whole number, 0 or more.`);
  }
}

export function assertNonEmptyText(value, label) {
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`${label} is required.`);
  }
}

export function assertOneOf(value, allowed, label) {
  if (!allowed.includes(value)) {
    throw new Error(`${label} must be one of: ${allowed.join(", ")}.`);
  }
}
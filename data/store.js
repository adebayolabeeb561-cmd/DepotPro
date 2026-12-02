import { loadJSON, saveJSON } from "./storage.js";

// WHY this file matters: every service reads and writes records ONLY through
// these functions. When we build the backend, we rewrite this file to call
// the server, and the rest of the app doesn't change.
//
// Collections used: products, customers, stockMovements, purchases,
// sales, payments, expenses.

// Random unique ID. WHY not 1, 2, 3...: with several devices and branches
// creating records offline, counters would collide. UUIDs never do.
// (crypto.randomUUID works on localhost, which Live Server uses.)
export function generateId() {
  return crypto.randomUUID();
}

// Returns all records of one collection (an array, empty if none yet).
export function getAll(collection) {
  return loadJSON(collection, []);
}

// A counter that only goes up. It gives every record a "seq" number so that
// records made on the same day keep their exact order (the order matters
// for average cost).
function nextSeq() {
  const next = loadJSON("seq", 0) + 1;
  saveJSON("seq", next);
  return next;
}

// Adds ONE record. We place id/seq/createdAt AFTER the caller's data so the
// caller can never overwrite them by accident.
export function add(collection, data) {
  const record = {
    ...data,
    id: generateId(),
    seq: nextSeq(),
    createdAt: new Date().toISOString(),
  };
  const all = getAll(collection);
  all.push(record);
  saveJSON(collection, all);
  return record;
}


// Changes fields of ONE existing record. id, seq and createdAt can never change.
export function update(collection, id, changes) {
  const all = getAll(collection);
  const index = all.findIndex((record) => record.id === id);
  if (index === -1) throw new Error("Record not found.");
  const old = all[index];
  all[index] = {
    ...old,
    ...changes,
    id: old.id,
    seq: old.seq,
    createdAt: old.createdAt,
    updatedAt: new Date().toISOString(),
  };
  saveJSON(collection, all);
  return all[index];
}

// Deletes ONE record for good. Only services that have checked it is safe
// should call this (for example, a product that was never used).
export function remove(collection, id) {
  const all = getAll(collection);
  const kept = all.filter((record) => record.id !== id);
  if (kept.length === all.length) throw new Error("Record not found.");
  saveJSON(collection, kept);
}
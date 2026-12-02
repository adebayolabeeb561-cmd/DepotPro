// A stand-in for the browser's localStorage, so the app's data layer runs in Node.
import { randomUUID } from "node:crypto";
export class MemoryStorage {
  constructor() { this.map = new Map(); this.writes = 0; this.failWritesAfter = Infinity; this.throwOnReadKey = null; }
  get length() { return this.map.size; }
  key(i) { return [...this.map.keys()][i] ?? null; }
  getItem(k) { if (this.throwOnReadKey === k) throw new Error("simulated read failure"); return this.map.has(k) ? this.map.get(k) : null; }
  setItem(k, v) { if (this.writes >= this.failWritesAfter) throw new Error("QuotaExceededError (simulated)"); this.writes++; this.map.set(k, String(v)); }
  removeItem(k) { this.map.delete(k); }
  clear() { this.map.clear(); }
  snapshot() { return JSON.stringify([...this.map.entries()].sort()); }
}
export function installBrowserShims() {
  const memory = new MemoryStorage();
  Object.defineProperty(globalThis, "localStorage", { value: memory, configurable: true, writable: true });
  if (!globalThis.crypto?.randomUUID) Object.defineProperty(globalThis, "crypto", { value: { randomUUID }, configurable: true });
  return memory;
}
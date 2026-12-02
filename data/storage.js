// The ONLY file that talks to the browser's localStorage directly.
const PREFIX = "depotpro:";
const SETTINGS_KEYS = ["settings", "lastBackupAt"];

// ---------- all-or-nothing staging ----------
// While `stage` is a Map, saves go into it (in memory) instead of localStorage,
// and reads see the staged values first. Nothing reaches localStorage until
// runAtomically() commits everything in one go.
let stage = null;

function assertNotStaging(action) {
  if (stage) throw new Error(`${action} can't run while an all-or-nothing save is in progress.`);
}

export function loadJSON(key, fallback) {
  let raw;
  if (stage && stage.has(key)) {
    raw = stage.get(key);
  } else {
    try {
      raw = localStorage.getItem(PREFIX + key);
    } catch (error) {
      throw new Error("Browser storage is blocked or unavailable.");
    }
  }
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw);
  } catch (error) {
    throw new Error(`Saved data "${key}" is damaged and could not be read.`);
  }
}

export function saveJSON(key, value) {
  const text = JSON.stringify(value);
  if (stage) {
    stage.set(key, text);
    return;
  }
  try {
    localStorage.setItem(PREFIX + key, text);
  } catch (error) {
    throw new Error(`Could not save "${key}". Browser storage may be full or blocked.`);
  }
}

// Runs `work` (which must be synchronous) as ONE all-or-nothing operation:
//   - if `work` throws, everything it saved is thrown away: nothing is written;
//   - if it finishes, all staged data is written together, and if THAT fails
//     (for example, storage is full) every key is put back as it was.
export function runAtomically(work) {
  if (stage) throw new Error("Another all-or-nothing save is already running.");
  stage = new Map();

  let result;
  try {
    result = work();
    if (result && typeof result.then === "function") {
      throw new Error("runAtomically only supports synchronous work.");
    }
  } catch (error) {
    stage = null; // discard everything that was staged
    throw error;
  }

  const staged = stage;
  stage = null;
  commitStaged(staged);
  return result;
}

function commitStaged(staged) {
  const previous = new Map();
  try {
    for (const [key, text] of staged) {
      previous.set(key, localStorage.getItem(PREFIX + key)); // remember BEFORE overwriting
      localStorage.setItem(PREFIX + key, text);
    }
  } catch (error) {
    let rollbackFailed = false;
    for (const [key, text] of previous) {
      try {
        if (text === null) localStorage.removeItem(PREFIX + key);
        else localStorage.setItem(PREFIX + key, text);
      } catch (rollbackError) {
        rollbackFailed = true;
      }
    }
    throw new Error(
      rollbackFailed
        ? "Saving failed and some data may be incomplete. Open Settings > Backup & Restore."
        : "Could not save: browser storage may be full or blocked. Nothing was saved."
    );
  }
}

// ---------- everything below is unchanged from the Settings step ----------
export function clearAllData() {
  assertNotStaging("Clearing data");
  const keysToRemove = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key.startsWith(PREFIX)) keysToRemove.push(key);
  }
  keysToRemove.forEach((key) => localStorage.removeItem(key));
}

function allKeys() {
  const keys = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(PREFIX)) keys.push(key.slice(PREFIX.length));
  }
  return keys;
}
const businessKeys = () => allKeys().filter((key) => !SETTINGS_KEYS.includes(key));

export function readBusinessData() {
  const data = {};
  for (const key of businessKeys()) data[key] = loadJSON(key, null);
  return data;
}

export function clearBusinessData() {
  assertNotStaging("Clearing data");
  businessKeys().forEach((key) => localStorage.removeItem(PREFIX + key));
}

export function replaceBusinessData(data) {
  assertNotStaging("Restoring data");
  const snapshot = {};
  for (const key of businessKeys()) snapshot[key] = localStorage.getItem(PREFIX + key);
  try {
    clearBusinessData();
    for (const [key, value] of Object.entries(data)) localStorage.setItem(PREFIX + key, JSON.stringify(value));
  } catch (error) {
    try {
      clearBusinessData();
      for (const [key, raw] of Object.entries(snapshot)) localStorage.setItem(PREFIX + key, raw);
    } catch (rollbackError) {
      throw new Error("The restore failed and your previous data could not be fully put back. Do not close this page.");
    }
    throw new Error("The restore failed (browser storage may be full). Your previous data was kept.");
  }
}

export function storageUsage() {
  let total = 0;
  for (const key of allKeys()) total += key.length + (localStorage.getItem(PREFIX + key) ?? "").length;
  return total;
}
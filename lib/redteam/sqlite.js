import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
let loaded = false;
let DatabaseSyncClass = null;

function loadDatabaseSync() {
  if (!loaded) {
    loaded = true;
    try {
      DatabaseSyncClass = require("node:sqlite").DatabaseSync || null;
    } catch {
      DatabaseSyncClass = null;
    }
  }
  return DatabaseSyncClass;
}

export function sqliteAvailable() {
  return Boolean(loadDatabaseSync());
}

export function getDatabaseSync() {
  const DatabaseSync = loadDatabaseSync();
  if (!DatabaseSync) {
    throw new Error("RedTeam SQLite features require Node.js >=22.13 with node:sqlite; upgrade the Harness runtime");
  }
  return DatabaseSync;
}

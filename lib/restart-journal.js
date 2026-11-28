import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { withOperationLock } from "./operation-lock.js";

const SCHEMA_VERSION = 1;
const JOURNAL_LIMIT = 20;
const MAX_JOURNAL_BYTES = 1024 * 1024;
const DEFAULT_TIMEOUT_MS = 10 * 60 * 1000;
const MAX_TIMEOUT_MS = 24 * 60 * 60 * 1000;
const TIMESTAMP_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const ID_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z-[0-9a-f]{6}$/;
const REASON_PATTERN = /^[a-z0-9][a-z0-9._-]{0,39}$/i;
const SURFACE_PATTERN = /^[a-z]{1,20}$/i;
const VERSION_PATTERN = /^[0-9A-Za-z._-]{1,40}$/;
const ENTRY_KEYS = {
  pending: ["id", "requestedAt", "state", "reason", "timeoutMs", "host"],
  booted: ["id", "requestedAt", "state", "reason", "timeoutMs", "host", "bootedAt", "bootDurationMs"],
  timeout: ["id", "requestedAt", "state", "reason", "timeoutMs", "host", "timedOutAt"],
  canceled: ["id", "requestedAt", "state", "reason", "timeoutMs", "host", "canceledAt"],
};

function journalPath(dshHome) {
  return path.join(dshHome, "dsh-purge", "restart-journal.json");
}

function normalizeReason(value) {
  const reason = typeof value === "string" ? value.trim() : "";
  return REASON_PATTERN.test(reason) ? reason : "unknown";
}

function normalizeHost(host) {
  if (!host || typeof host !== "object" || Array.isArray(host)) return {};
  const surface = typeof host.surface === "string" ? host.surface.trim() : "";
  const version = typeof host.version === "string" ? host.version.trim() : "";
  const out = {};
  if (SURFACE_PATTERN.test(surface)) out.surface = surface;
  if (VERSION_PATTERN.test(version)) out.version = version;
  return out;
}

function normalizeTimeout(value) {
  const ms = Number(value);
  return Number.isFinite(ms) && ms >= 1000
    ? Math.min(Math.round(ms), MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;
}

function resolveNow(value) {
  return Number.isFinite(value) ? Math.trunc(value) : Date.now();
}

function newEntryId(now) {
  return `${new Date(now).toISOString()}-${randomBytes(3).toString("hex")}`;
}

function isObject(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value, allowed) {
  if (!isObject(value)) return false;
  const keys = Object.keys(value);
  return keys.length === allowed.length && allowed.every((key) => Object.hasOwn(value, key));
}

function validTimestamp(value) {
  if (typeof value !== "string" || !TIMESTAMP_PATTERN.test(value)) return false;
  const time = Date.parse(value);
  return Number.isFinite(time) && new Date(time).toISOString() === value;
}

function validId(value) {
  return typeof value === "string"
    && ID_PATTERN.test(value)
    && validTimestamp(value.slice(0, 24));
}

function validHost(host) {
  if (!isObject(host)) return false;
  const keys = Object.keys(host);
  if (!keys.every((key) => key === "surface" || key === "version")) return false;
  if (Object.hasOwn(host, "surface") && (typeof host.surface !== "string" || !SURFACE_PATTERN.test(host.surface))) return false;
  if (Object.hasOwn(host, "version") && (typeof host.version !== "string" || !VERSION_PATTERN.test(host.version))) return false;
  return true;
}

function validEntry(entry) {
  if (!isObject(entry) || typeof entry.state !== "string" || !Object.hasOwn(ENTRY_KEYS, entry.state)) return false;
  if (!hasExactKeys(entry, ENTRY_KEYS[entry.state])) return false;
  if (!validId(entry.id) || !validTimestamp(entry.requestedAt)) return false;
  if (typeof entry.reason !== "string" || !REASON_PATTERN.test(entry.reason)) return false;
  if (!Number.isSafeInteger(entry.timeoutMs) || entry.timeoutMs < 1000 || entry.timeoutMs > MAX_TIMEOUT_MS) return false;
  if (!validHost(entry.host)) return false;
  if (entry.state === "booted") {
    if (!validTimestamp(entry.bootedAt)) return false;
    if (!Number.isSafeInteger(entry.bootDurationMs) || entry.bootDurationMs < 0 || entry.bootDurationMs > entry.timeoutMs) return false;
    if (Date.parse(entry.bootedAt) - Date.parse(entry.requestedAt) !== entry.bootDurationMs) return false;
  }
  if (entry.state === "timeout" && !validTimestamp(entry.timedOutAt)) return false;
  if (entry.state === "canceled" && !validTimestamp(entry.canceledAt)) return false;
  return true;
}

function corruptRaw() {
  return { schemaVersion: SCHEMA_VERSION, entries: [], corrupt: true };
}

function readRaw(dshHome) {
  const file = journalPath(dshHome);
  let fd;
  let bytes;
  try {
    fd = fs.openSync(file, "r");
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > MAX_JOURNAL_BYTES) return corruptRaw();
    bytes = fs.readFileSync(fd);
    if (bytes.length > MAX_JOURNAL_BYTES) return corruptRaw();
  } catch (error) {
    if (error.code === "ENOENT") return { schemaVersion: SCHEMA_VERSION, entries: [], corrupt: false };
    throw error;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* preserve the read result */ }
    }
  }
  let parsed;
  try {
    parsed = JSON.parse(bytes.toString("utf8"));
  } catch {
    return corruptRaw();
  }
  if (!hasExactKeys(parsed, ["schemaVersion", "entries"])) return corruptRaw();
  if (parsed.schemaVersion !== SCHEMA_VERSION || !Array.isArray(parsed.entries)) return corruptRaw();
  if (parsed.entries.length > JOURNAL_LIMIT || parsed.entries.some((entry) => !validEntry(entry))) return corruptRaw();
  const ids = new Set(parsed.entries.map((entry) => entry.id));
  if (ids.size !== parsed.entries.length) return corruptRaw();
  return {
    schemaVersion: SCHEMA_VERSION,
    entries: parsed.entries,
    corrupt: false,
  };
}

function writeAtomic(file, entries) {
  const text = `${JSON.stringify({ schemaVersion: SCHEMA_VERSION, entries }, null, 2)}\n`;
  const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  let fd;
  try {
    fd = fs.openSync(temp, "wx", 0o600);
    fs.writeFileSync(fd, text, { encoding: "utf8" });
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(temp, file);
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* ignore */ }
    }
    try { fs.unlinkSync(temp); } catch { /* renamed or never created */ }
  }
}

function derived(entry, now, timeoutMs) {
  if (entry.state !== "pending") return entry;
  const age = now - Date.parse(entry.requestedAt);
  const limit = Number.isFinite(entry.timeoutMs) && entry.timeoutMs >= 1000 ? entry.timeoutMs : timeoutMs;
  if (age <= limit) return entry;
  return { ...entry, state: "stale", staleMs: age };
}

/** Read-only view. Pending entries older than timeout are reported as stale, not rewritten. */
export function readRestartJournal(dshHome, options = {}) {
  if (typeof dshHome !== "string" || !dshHome.trim()) {
    return { schemaVersion: SCHEMA_VERSION, entries: [], latest: null, corrupt: false };
  }
  const raw = readRaw(dshHome);
  const now = resolveNow(options.now);
  const timeoutMs = normalizeTimeout(options.timeoutMs);
  const entries = raw.entries.map((entry) => derived(entry, now, timeoutMs));
  return {
    schemaVersion: SCHEMA_VERSION,
    entries,
    latest: entries.at(-1) || null,
    corrupt: raw.corrupt,
  };
}

/** Record restart intent before the host is asked to exit. Never stores paths or credentials. */
export function beginRestartJournal(dshHome, options = {}) {
  if (typeof dshHome !== "string" || !dshHome.trim()) throw new TypeError("dshHome is required");
  const now = resolveNow(options.now);
  const entry = {
    id: newEntryId(now),
    requestedAt: new Date(now).toISOString(),
    state: "pending",
    reason: normalizeReason(options.reason),
    timeoutMs: normalizeTimeout(options.timeoutMs),
    host: normalizeHost(options.host),
  };
  return withOperationLock(dshHome, () => {
    const file = journalPath(dshHome);
    const { entries, corrupt } = readRaw(dshHome);
    if (corrupt) throw new Error("restart journal is corrupt; refusing to overwrite it");
    entries.push(entry);
    writeAtomic(file, entries.slice(-JOURNAL_LIMIT));
    return entry;
  });
}

/** Called from plugin boot. Only the newest pending intent can become booted; any future intent defers all writes. */
export function markRestartBooted(dshHome, options = {}) {
  if (typeof dshHome !== "string" || !dshHome.trim()) throw new TypeError("dshHome is required");
  const now = resolveNow(options.now);
  return withOperationLock(dshHome, () => {
    const file = journalPath(dshHome);
    const { entries, corrupt } = readRaw(dshHome);
    if (corrupt) return { changed: false, entry: null, corrupt: true, entries };
    let newestIndex = -1;
    for (let index = entries.length - 1; index >= 0; index -= 1) {
      if (entries[index].state === "pending") {
        newestIndex = index;
        break;
      }
    }
    if (newestIndex < 0) return { changed: false, entry: null, corrupt: false, entries };
    const future = entries.find((entry) => entry.state === "pending" && Date.parse(entry.requestedAt) > now);
    // A rolled-back clock must not expire older intents or rewrite any future intent.
    if (future) return { changed: false, entry: future, corrupt: false, entries };
    const newest = entries[newestIndex];
    const age = now - Date.parse(newest.requestedAt);
    const bootedAt = new Date(now).toISOString();
    for (let index = 0; index < newestIndex; index += 1) {
      if (entries[index].state !== "pending") continue;
      entries[index] = { ...entries[index], state: "timeout", timedOutAt: bootedAt };
    }
    entries[newestIndex] = age <= newest.timeoutMs
      ? { ...newest, state: "booted", bootedAt, bootDurationMs: age }
      : { ...newest, state: "timeout", timedOutAt: bootedAt };
    writeAtomic(file, entries);
    return { changed: true, entry: entries[newestIndex], corrupt: false, entries };
  });
}

/** Mark one pending intent canceled after its restart could not be scheduled. */
export function cancelRestartJournal(dshHome, id, options = {}) {
  if (typeof dshHome !== "string" || !dshHome.trim()) throw new TypeError("dshHome is required");
  if (!validId(id)) throw new TypeError("invalid restart journal id");
  const now = resolveNow(options.now);
  return withOperationLock(dshHome, () => {
    const file = journalPath(dshHome);
    const { entries, corrupt } = readRaw(dshHome);
    if (corrupt) return { changed: false, entry: null, corrupt: true, entries };
    const index = entries.findIndex((entry) => entry.id === id && entry.state === "pending");
    if (index < 0) return { changed: false, entry: null, corrupt: false, entries };
    entries[index] = { ...entries[index], state: "canceled", canceledAt: new Date(now).toISOString() };
    writeAtomic(file, entries);
    return { changed: true, entry: entries[index], corrupt: false, entries };
  });
}

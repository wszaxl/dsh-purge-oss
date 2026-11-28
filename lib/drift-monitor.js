import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { redactDiagnostics } from "./diagnostics.js";

const SCHEMA_VERSION = 1;
const DEFAULT_HISTORY_LIMIT = 50;
const HISTORY_RECORD_LIMIT = 1000;
const HISTORY_BYTE_LIMIT = 2 * 1024 * 1024;
const HISTORY_LOCK_WAIT_MS = 5000;

function historyPath(dshHome) {
  return path.join(dshHome, "dsh-purge", "drift-history.jsonl");
}

function patchEntries(bundle) {
  return (Array.isArray(bundle?.patches) ? bundle.patches : [])
    .filter((patch) => patch && patch.id != null)
    .map((patch) => ({
      id: patch.id,
      name: String(patch.name || ""),
      status: String(patch.status || "unknown"),
      ...(patch.optional !== undefined ? { optional: patch.optional } : {}),
    }));
}

const BENIGN_STATUSES = new Set(["applied", "already", "na", "skipped", "missing_file", "off"]);

function patchState(bundle) {
  const patches = patchEntries(bundle);
  if (!patches.length) return "unknown";
  const statuses = new Set(patches.map((patch) => patch.status));
  if (statuses.has("drifted")) return "drifted";
  if (patches.some((patch) => ["failed", "unmatched", "pattern_not_found"].includes(patch.status)
    || /(?:^|_)(?:error|mismatch)(?::|$)/.test(patch.status))) return "failed";
  if (statuses.has("pending")) return "pending";
  if (patches.every((patch) => BENIGN_STATUSES.has(patch.status))) {
    // Real hosts legitimately skip patches for files they do not ship (na/missing_file/off).
    // Only call such a mix "applied" when at least one patch is applied, or every patch is na.
    return patches.some((patch) => patch.status === "applied" || patch.status === "already"
      || patch.status === "na") ? "applied" : "unknown";
  }
  return "unknown";
}

function hostId(bundle) {
  return String(bundle?.hostId || bundle?.host?.id || "missing");
}

/** Compare two diagnostics bundles or recorded snapshots without retaining host paths. */
export function diffDrift(previous, current) {
  const from = previous ? patchState(previous) : null;
  const to = patchState(current);
  const previousPatches = new Map(patchEntries(previous).map((patch) => [String(patch.id), patch]));
  const currentPatches = new Map(patchEntries(current).map((patch) => [String(patch.id), patch]));
  const changedPatches = [];

  for (const [id, patch] of currentPatches) {
    const before = previousPatches.get(id);
    if (!before) {
      changedPatches.push({ id: patch.id, name: patch.name, from: null, to: patch.status });
    } else if (before.status !== patch.status) {
      changedPatches.push({ id: patch.id, name: patch.name, from: before.status, to: patch.status });
    }
  }
  for (const [id, patch] of previousPatches) {
    if (!currentPatches.has(id)) {
      changedPatches.push({ id: patch.id, name: patch.name, from: patch.status, to: null });
    }
  }

  const sameHost = !previous || hostId(previous) === hostId(current);
  const changed = !previous || !sameHost || from !== to || changedPatches.length > 0;
  const transition = !previous
    ? "initial"
    : !sameHost
      ? "host-changed"
      : from === to && changedPatches.length === 0
        ? "unchanged"
        : `${from}-to-${to}`;

  return { from, to, transition, changed, changedPatches };
}

/** Read valid records in chronological order, bounded to the newest limit entries. */
export function readDriftHistory(dshHome, limit = DEFAULT_HISTORY_LIMIT) {
  if (!dshHome) return [];
  const count = Number.isFinite(Number(limit)) ? Math.max(0, Math.floor(Number(limit))) : DEFAULT_HISTORY_LIMIT;
  if (count === 0) return [];
  let text;
  try {
    text = fs.readFileSync(historyPath(dshHome), "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const records = [];
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const record = JSON.parse(line);
      if (record?.schemaVersion === SCHEMA_VERSION && typeof record.hostId === "string") records.push(record);
    } catch {
      // A malformed line must not hide older or newer valid observations.
    }
  }
  return records.slice(-count);
}

function lockOwnerPid(content) {
  // Accept legacy pid-only locks, but require a complete, readable owner token.
  const match = /^(\d+)(?::[^\s]+)?\r?\n?$/.exec(content);
  if (!match) return null;
  const pid = Number(match[1]);
  return Number.isSafeInteger(pid) && pid > 0 ? pid : null;
}

function lockOwnerAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // EPERM still proves that the owner exists. Only ESRCH proves it is dead.
    return error.code !== "ESRCH";
  }
}

function lockRecoveryError(message, lock, cause) {
  return new Error(
    `${message} at ${lock}. Refusing to remove it automatically; confirm no drift writer is active, then remove the lock manually and retry.`,
    cause === undefined ? undefined : { cause },
  );
}

function acquireHistoryLock(file) {
  const lock = `${file}.lock`;
  const deadline = Date.now() + HISTORY_LOCK_WAIT_MS;
  const waitBuffer = new Int32Array(new SharedArrayBuffer(4));
  for (;;) {
    const nonce = randomBytes(8).toString("hex");
    const token = `${process.pid}:${nonce}\n`;
    const temp = `${lock}.${process.pid}.${Date.now()}.${nonce}.tmp`;
    let fd;
    let tempCreated = false;
    let linked = false;
    try {
      fd = fs.openSync(temp, "wx", 0o600);
      tempCreated = true;
      fs.writeFileSync(fd, token, { encoding: "utf8" });
      fs.closeSync(fd);
      fd = undefined;
      try {
        fs.linkSync(temp, lock);
        linked = true;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch { /* ignore */ }
      }
      if (tempCreated) {
        try { fs.unlinkSync(temp); } catch { /* writing failed, or the link still needs its temp source */ }
      }
    }
    if (linked) return { path: lock, token };

    let content;
    try {
      content = fs.readFileSync(lock, "utf8");
    } catch (lockError) {
      if (lockError.code === "ENOENT") continue;
      if (["EPERM", "EBUSY"].includes(lockError.code) && Date.now() < deadline) {
        Atomics.wait(waitBuffer, 0, 0, 10);
        continue;
      }
      throw lockRecoveryError(
        `Unable to read drift history lock (${lockError.code || lockError.message})`,
        lock,
        lockError,
      );
    }
    const pid = lockOwnerPid(content);
    if (pid === null) {
      throw lockRecoveryError("Invalid drift history lock (expected a positive pid and owner token)", lock);
    }
    if (!lockOwnerAlive(pid)) {
      throw lockRecoveryError(`Stale drift history lock (owner PID ${pid} is not running)`, lock);
    }
    if (Date.now() >= deadline) throw new Error("Timed out waiting for drift history lock");
    Atomics.wait(waitBuffer, 0, 0, 10);
  }
}

function withHistoryLock(dshHome, fn) {
  const file = historyPath(dshHome);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = acquireHistoryLock(file);
  try {
    return fn(file);
  } finally {
    try {
      if (fs.readFileSync(lock.path, "utf8") === lock.token) fs.unlinkSync(lock.path);
    } catch {
      // Never remove a missing, replaced, or unreadable lock owned by someone else.
    }
  }
}

function atomicAppend(dshHome, record) {
  const file = historyPath(dshHome);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let existing = "";
  try {
    existing = fs.readFileSync(file, "utf8");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
    // Only a missing history starts a new file; other read failures are not appendable.
  }
  const records = [];
  for (const line of existing.split(/\r?\n/)) {
    if (!line.trim()) continue;
    try {
      const entry = JSON.parse(line);
      if (entry?.schemaVersion === SCHEMA_VERSION && typeof entry.hostId === "string") records.push(entry);
    } catch {
      // Match readDriftHistory: malformed lines are not observations.
    }
  }
  records.push(record);
  if (records.length > HISTORY_RECORD_LIMIT) records.splice(0, records.length - HISTORY_RECORD_LIMIT);
  let text = records.map((entry) => `${JSON.stringify(entry)}\n`).join("");
  while (Buffer.byteLength(text, "utf8") > HISTORY_BYTE_LIMIT && records.length > 1) {
    records.shift();
    text = records.map((entry) => `${JSON.stringify(entry)}\n`).join("");
  }
  if (Buffer.byteLength(text, "utf8") > HISTORY_BYTE_LIMIT) {
    throw new RangeError("Drift history record exceeds the 2 MiB limit");
  }
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`;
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
    try {
      fs.unlinkSync(temp);
    } catch {
      // Rename already consumed the temp file, or writing failed before creation.
    }
  }
}

/** Persist one selected-host observation and its diff from the previous same-host record. */
export function recordDriftSnapshot(dshHome, diagnostics, options = {}) {
  if (typeof dshHome !== "string" || !dshHome.trim()) {
    throw new TypeError("dshHome is required for drift history");
  }
  if (!diagnostics || typeof diagnostics !== "object") {
    throw new TypeError("diagnostics bundle is required");
  }

  const id = hostId(diagnostics);
  const safeHost = redactDiagnostics({
    surface: diagnostics.host?.surface || "unknown",
    version: diagnostics.host?.version || "",
    target: diagnostics.host?.target || "",
  });
  const record = {
    schemaVersion: SCHEMA_VERSION,
    recordedAt: new Date().toISOString(),
    hostId: id,
    host: safeHost,
    state: patchState(diagnostics),
    status: String(diagnostics.summary?.status || "unknown"),
    patches: patchEntries(diagnostics),
    summary: {
      patches: { ...(diagnostics.summary?.patches || {}) },
    },
    diff: null,
  };
  if (options.reapplyResult !== undefined) {
    record.reapplyResult = redactDiagnostics({
      host: diagnostics.host || {},
      reapplyResult: options.reapplyResult,
    }).reapplyResult;
  }
  const safeRecord = redactDiagnostics({
    host: diagnostics.host || {},
    record,
  }).record;
  return withHistoryLock(dshHome, () => {
    const previous = readDriftHistory(dshHome, Number.MAX_SAFE_INTEGER)
      .filter((entry) => entry.hostId === id)
      .at(-1) || null;
    safeRecord.diff = redactDiagnostics({
      host: diagnostics.host || {},
      diff: diffDrift(previous, diagnostics),
    }).diff;
    atomicAppend(dshHome, safeRecord);
    return safeRecord;
  });
}

/** Render a concise, path-free view of the newest selected-host observations. */
export function formatDriftHistory(records) {
  const history = Array.isArray(records) ? records : [];
  if (!history.length) return "dsh-purge drift: no history";
  const latest = history[history.length - 1];
  const patches = latest.summary?.patches || {};
  const lines = [
    `dsh-purge drift: ${String(latest.state || "unknown").toUpperCase()} (selected host)`,
    `host: ${latest.hostId} ${latest.host?.surface || "unknown"}${latest.host?.version ? ` ${latest.host.version}` : ""}`,
    `change: ${latest.diff?.from || "none"} -> ${latest.diff?.to || latest.state || "unknown"} (${latest.diff?.transition || "unknown"})`,
    `patches: ${patches.applied || 0} applied, ${patches.pending || 0} pending, ${patches.drifted || 0} drifted, ${patches.failed || 0} failed`,
  ];
  if (latest.reapplyResult) {
    lines.push(`reapply: ok=${latest.reapplyResult.ok === true}${latest.reapplyResult.error ? ` (${latest.reapplyResult.error})` : ""}`);
  }
  lines.push(`history: ${history.length} record(s)`);
  return lines.join("\n");
}

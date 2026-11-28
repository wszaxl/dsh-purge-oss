import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { withOperationLock } from "../lib/operation-lock.js";
import * as restartJournal from "../lib/restart-journal.js";
import * as reapply from "../lib/reapply.js";
import {
  beginRestartJournal,
  markRestartBooted,
  readRestartJournal,
} from "../lib/restart-journal.js";

function makeHome() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-journal-"));
  const dshHome = path.join(root, "dsh-home");
  fs.mkdirSync(dshHome, { recursive: true });
  return { root, dshHome, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const journalFile = (dshHome) => path.join(dshHome, "dsh-purge", "restart-journal.json");

test("a pending restart intent becomes booted after the host reports a boot", () => {
  const home = makeHome();
  try {
    const beginAt = Date.parse("2026-11-28T00:00:00.000Z");
    beginRestartJournal(home.dshHome, {
      now: beginAt,
      reason: "apply",
      host: { surface: "desktop", version: "0.2.2-rc.5" },
    });

    assert.equal(readRestartJournal(home.dshHome, { now: beginAt + 1000 }).latest.state, "pending");

    const result = markRestartBooted(home.dshHome, { now: beginAt + 30000 });
    assert.equal(result.changed, true);
    const latest = readRestartJournal(home.dshHome, { now: beginAt + 31000 }).latest;
    assert.equal(latest.state, "booted");
    assert.equal(latest.bootDurationMs, 30000);
    assert.equal(latest.reason, "apply");
    assert.deepEqual(latest.host, { surface: "desktop", version: "0.2.2-rc.5" });
  } finally {
    home.cleanup();
  }
});

test("a boot after the timeout records timeout instead of a fake success", () => {
  const home = makeHome();
  try {
    const beginAt = Date.parse("2026-11-28T00:00:00.000Z");
    beginRestartJournal(home.dshHome, { now: beginAt, reason: "reapply", timeoutMs: 60000 });

    const result = markRestartBooted(home.dshHome, { now: beginAt + 61000 });

    assert.equal(result.changed, true);
    assert.equal(result.entry.state, "timeout");
    assert.equal(readRestartJournal(home.dshHome, { now: beginAt + 62000 }).latest.state, "timeout");
  } finally {
    home.cleanup();
  }
});

test("stale intents are derived on read without rewriting the journal", () => {
  const home = makeHome();
  try {
    const beginAt = Date.parse("2026-11-28T00:00:00.000Z");
    beginRestartJournal(home.dshHome, { now: beginAt, reason: "apply", timeoutMs: 60000 });
    const before = fs.statSync(journalFile(home.dshHome)).mtimeMs;

    const view = readRestartJournal(home.dshHome, { now: beginAt + 120000 });

    assert.equal(view.latest.state, "stale");
    assert.equal(view.latest.staleMs, 120000);
    assert.equal(fs.statSync(journalFile(home.dshHome)).mtimeMs, before);
  } finally {
    home.cleanup();
  }
});

test("the journal never stores user paths, credentials, or unsanitized reasons", () => {
  const home = makeHome();
  try {
    beginRestartJournal(home.dshHome, {
      reason: `C:\\Users\\Alice\\secret token=abc`,
      host: {
        surface: "desktop",
        version: "0.2.2-rc.5",
        aiBase: "C:\\Users\\Alice\\AppData",
        token: "abc",
      },
    });
    const text = fs.readFileSync(journalFile(home.dshHome), "utf8");

    assert.ok(!text.includes("Alice"));
    assert.ok(!text.includes("token"));
    assert.ok(!text.includes("abc"));
    assert.match(text, /"reason": "unknown"/);
  } finally {
    home.cleanup();
  }
});

test("the journal stays bounded and markRestartBooted is a no-op without intents", () => {
  const home = makeHome();
  try {
    const start = Date.parse("2026-11-28T00:00:00.000Z");
    for (let index = 0; index < 25; index += 1) {
      beginRestartJournal(home.dshHome, { now: start + index * 1000, reason: "apply", timeoutMs: 1000 });
    }
    const entries = readRestartJournal(home.dshHome, { now: start + 26000 }).entries;
    assert.equal(entries.length, 20);

    const empty = makeHome();
    try {
      const result = markRestartBooted(empty.dshHome);
      assert.equal(result.changed, false);
      assert.equal(fs.existsSync(journalFile(empty.dshHome)), false);
    } finally {
      empty.cleanup();
    }
  } finally {
    home.cleanup();
  }
});

test("restart journal mutations reject contention from the shared operation lock", () => {
  const home = makeHome();
  const operationsLock = path.join(home.dshHome, "dsh-purge", "operations.lock");
  try {
    fs.mkdirSync(home.dshHome, { recursive: true });
    withOperationLock(home.dshHome, () => {
      assert.equal(fs.existsSync(operationsLock), true);
      const moduleUrl = new URL("../lib/restart-journal.js", import.meta.url).href;
      const contender = spawnSync(process.execPath, ["--input-type=module", "-e",
        `import { beginRestartJournal } from ${JSON.stringify(moduleUrl)}; beginRestartJournal(${JSON.stringify(home.dshHome)});`,
      ], { encoding: "utf8" });
      assert.notEqual(contender.status, 0);
      assert.match(contender.stderr, /operation.*progress|locked/i);
      assert.equal(fs.existsSync(journalFile(home.dshHome)), false);
    });

    const seed = `${operationsLock}.seed`;
    fs.writeFileSync(seed, "held");
    fs.linkSync(seed, operationsLock);
    fs.unlinkSync(seed);
    assert.throws(() => beginRestartJournal(home.dshHome), /operation.*progress|locked/i);
    assert.throws(() => markRestartBooted(home.dshHome), /operation.*progress|locked/i);
    assert.equal(fs.existsSync(journalFile(home.dshHome)), false);
    assert.equal(fs.existsSync(`${journalFile(home.dshHome)}.lock`), false);
    fs.unlinkSync(operationsLock);
  } finally {
    home.cleanup();
  }
});

test("restart journal mutation reuses an enclosing shared operation lock", () => {
  const home = makeHome();
  try {
    fs.mkdirSync(home.dshHome, { recursive: true });
    const entry = withOperationLock(home.dshHome, () => beginRestartJournal(home.dshHome));
    assert.equal(entry.state, "pending");
    assert.equal(readRestartJournal(home.dshHome).latest.id, entry.id);
    assert.equal(fs.existsSync(path.join(home.dshHome, "dsh-purge", "operations.lock")), false);
  } finally {
    home.cleanup();
  }
});

test("beginRestartJournal fails closed on corrupt journal shapes without overwriting them", () => {
  const corruptJournals = [
    "{broken",
    JSON.stringify({ schemaVersion: 2, entries: [] }),
    JSON.stringify({ schemaVersion: 1, entries: [{ id: "incomplete" }] }),
  ];
  for (const content of corruptJournals) {
    const home = makeHome();
    try {
      fs.mkdirSync(path.dirname(journalFile(home.dshHome)), { recursive: true });
      fs.writeFileSync(journalFile(home.dshHome), content);

      assert.throws(() => beginRestartJournal(home.dshHome), /corrupt|invalid/i);
      assert.equal(fs.readFileSync(journalFile(home.dshHome), "utf8"), content);
    } finally {
      home.cleanup();
    }
  }
});

test("a corrupt journal is reported and is not overwritten by a boot marker", () => {
  const home = makeHome();
  try {
    fs.mkdirSync(path.dirname(journalFile(home.dshHome)), { recursive: true });
    fs.writeFileSync(journalFile(home.dshHome), "{broken");

    assert.equal(readRestartJournal(home.dshHome).corrupt, true);
    const result = markRestartBooted(home.dshHome);
    assert.equal(result.changed, false);
    assert.equal(result.corrupt, true);
    assert.equal(fs.readFileSync(journalFile(home.dshHome), "utf8"), "{broken");
  } finally {
    home.cleanup();
  }
});

const REQUESTED_AT = "2026-11-28T00:00:00.000Z";
const VALID_PENDING = {
  id: "2026-11-28T00:00:00.000Z-abcdef",
  requestedAt: REQUESTED_AT,
  state: "pending",
  reason: "apply",
  timeoutMs: 60000,
  host: { surface: "web", version: "0.2.2-rc.5" },
};

function writeRaw(dshHome, value) {
  fs.mkdirSync(path.dirname(journalFile(dshHome)), { recursive: true });
  const content = Buffer.isBuffer(value) ? value : typeof value === "string" ? value : JSON.stringify(value);
  fs.writeFileSync(journalFile(dshHome), content);
}

function assertCorruptRaw(value) {
  const home = makeHome();
  try {
    writeRaw(home.dshHome, value);
    assert.equal(readRestartJournal(home.dshHome, { now: Date.parse(REQUESTED_AT) }).corrupt, true);
    assert.throws(() => beginRestartJournal(home.dshHome), /corrupt|invalid/i);
    assert.equal(fs.readFileSync(journalFile(home.dshHome), "utf8"), typeof value === "string" ? value : JSON.stringify(value));
  } finally {
    home.cleanup();
  }
}

test("the journal accepts only the exact stored schema for all four states", () => {
  const entries = [
    VALID_PENDING,
    {
      ...VALID_PENDING,
      id: "2026-11-28T00:00:00.000Z-bcdef0",
      state: "booted",
      bootedAt: "2026-11-28T00:00:01.000Z",
      bootDurationMs: 1000,
    },
    {
      ...VALID_PENDING,
      id: "2026-11-28T00:00:00.000Z-cdef01",
      state: "timeout",
      timedOutAt: "2026-11-28T00:01:01.000Z",
    },
    {
      ...VALID_PENDING,
      id: "2026-11-28T00:00:00.000Z-def012",
      state: "canceled",
      canceledAt: "2026-11-28T00:00:02.000Z",
    },
  ];
  const home = makeHome();
  try {
    writeRaw(home.dshHome, { schemaVersion: 1, entries });
    const view = readRestartJournal(home.dshHome, { now: Date.parse(REQUESTED_AT) });
    assert.equal(view.corrupt, false);
    assert.deepEqual(view.entries, entries);
  } finally {
    home.cleanup();
  }
});

test("unknown, missing, or state-incompatible journal keys are corrupt", () => {
  const { host, ...withoutHost } = VALID_PENDING;
  const cases = [
    { schemaVersion: 1, entries: [VALID_PENDING], unexpected: true },
    { entries: [VALID_PENDING] },
    { schemaVersion: 1, entries: {} },
    { schemaVersion: 1, entries: [withoutHost] },
    { schemaVersion: 1, entries: [{ ...VALID_PENDING, bootedAt: "2026-11-28T00:00:01.000Z" }] },
    { schemaVersion: 1, entries: [{ ...VALID_PENDING, unexpected: true }] },
    { schemaVersion: 1, entries: [{ ...VALID_PENDING, host: { ...host, token: "secret" } }] },
    { schemaVersion: 1, entries: [{ ...VALID_PENDING, state: "booted", bootedAt: "2026-11-28T00:00:01.000Z" }] },
    { schemaVersion: 1, entries: [{ ...VALID_PENDING, state: "booted", bootedAt: "2026-11-28T00:00:01.000Z", bootDurationMs: 1000, timedOutAt: "2026-11-28T00:00:02.000Z" }] },
    { schemaVersion: 1, entries: [{ ...VALID_PENDING, state: "timeout" }] },
    { schemaVersion: 1, entries: [{ ...VALID_PENDING, state: "timeout", timedOutAt: "2026-11-28T00:01:01.000Z", bootedAt: "2026-11-28T00:00:01.000Z" }] },
    { schemaVersion: 1, entries: [{ ...VALID_PENDING, state: "canceled" }] },
    { schemaVersion: 1, entries: [{ ...VALID_PENDING, state: "canceled", canceledAt: "2026-11-28T00:00:02.000Z", timedOutAt: "2026-11-28T00:00:03.000Z" }] },
    { schemaVersion: 1, entries: [VALID_PENDING, VALID_PENDING] },
    { schemaVersion: 1, entries: Array.from({ length: 21 }, (_, index) => ({ ...VALID_PENDING, id: `2026-11-28T00:00:00.000Z-${String(index).padStart(6, "0")}` })) },
  ];
  for (const value of cases) assertCorruptRaw(value);
});

test("invalid identifiers, reasons, hosts, timeouts, and boot fields are corrupt", () => {
  const booted = {
    ...VALID_PENDING,
    state: "booted",
    bootedAt: "2026-11-28T00:00:01.000Z",
    bootDurationMs: 1000,
  };
  const cases = [
    { ...VALID_PENDING, id: "../restart-journal.json" },
    { ...VALID_PENDING, id: "2026-11-28T00:00:00.000Z-ABCDEF" },
    { ...VALID_PENDING, id: "2026-11-28T00:00:00.000Z-abcde" },
    { ...VALID_PENDING, id: 123 },
    { ...VALID_PENDING, requestedAt: "2026-11-28" },
    { ...VALID_PENDING, requestedAt: "2026-02-30T00:00:00.000Z" },
    { ...VALID_PENDING, reason: "C:\\Users\\Alice\\secret" },
    { ...VALID_PENDING, reason: "token=abc" },
    { ...VALID_PENDING, reason: "a".repeat(41) },
    { ...VALID_PENDING, reason: 1 },
    { ...VALID_PENDING, host: { surface: "web/private" } },
    { ...VALID_PENDING, host: { surface: "w".repeat(21) } },
    { ...VALID_PENDING, host: { version: "../0.2.2" } },
    { ...VALID_PENDING, host: { version: "v".repeat(41) } },
    { ...VALID_PENDING, host: [] },
    { ...VALID_PENDING, timeoutMs: 999 },
    { ...VALID_PENDING, timeoutMs: 86400001 },
    { ...VALID_PENDING, timeoutMs: 1000.5 },
    { ...VALID_PENDING, timeoutMs: "60000" },
    { ...booted, bootedAt: "not-a-date" },
    { ...booted, bootDurationMs: -1 },
    { ...booted, bootDurationMs: 60001 },
    { ...booted, bootDurationMs: 1000.5 },
    { ...booted, bootDurationMs: "1000" },
    { ...booted, bootDurationMs: 999 },
    { ...VALID_PENDING, state: "timeout", timedOutAt: "not-a-date" },
    { ...VALID_PENDING, state: "canceled", canceledAt: "not-a-date" },
  ];
  for (const entry of cases) assertCorruptRaw({ schemaVersion: 1, entries: [entry] });
});

test("a journal over 1 MiB is corrupt while an exact 1 MiB valid document is accepted", () => {
  const oversized = makeHome();
  const exact = makeHome();
  try {
    writeRaw(oversized.dshHome, Buffer.alloc((1024 * 1024) + 1, 32));
    assert.equal(readRestartJournal(oversized.dshHome).corrupt, true);
    assert.throws(() => beginRestartJournal(oversized.dshHome), /corrupt|invalid/i);
    assert.equal(fs.statSync(journalFile(oversized.dshHome)).size, (1024 * 1024) + 1);

    const text = JSON.stringify({ schemaVersion: 1, entries: [VALID_PENDING] });
    writeRaw(exact.dshHome, text.padEnd(1024 * 1024, " "));
    assert.equal(readRestartJournal(exact.dshHome, { now: Date.parse(REQUESTED_AT) }).corrupt, false);
  } finally {
    oversized.cleanup();
    exact.cleanup();
  }
});

test("one boot marks only the newest pending intent and times out older intents", () => {
  const home = makeHome();
  try {
    const start = Date.parse(REQUESTED_AT);
    beginRestartJournal(home.dshHome, { now: start, reason: "apply", timeoutMs: 60000 });
    beginRestartJournal(home.dshHome, { now: start + 1000, reason: "reapply", timeoutMs: 60000 });
    const newest = beginRestartJournal(home.dshHome, { now: start + 2000, reason: "update-route", timeoutMs: 60000 });

    const result = markRestartBooted(home.dshHome, { now: start + 5000 });
    const entries = readRestartJournal(home.dshHome, { now: start + 5000 }).entries;
    assert.equal(result.changed, true);
    assert.equal(result.entry.id, newest.id);
    assert.deepEqual(entries.map((entry) => entry.state), ["timeout", "timeout", "booted"]);
    assert.equal(entries.filter((entry) => entry.state === "booted").length, 1);
    assert.equal(entries[2].bootDurationMs, 3000);
    assert.equal(entries[0].timedOutAt, "2026-11-28T00:00:05.000Z");
    assert.equal(entries[1].timedOutAt, "2026-11-28T00:00:05.000Z");

    const before = fs.readFileSync(journalFile(home.dshHome), "utf8");
    const again = markRestartBooted(home.dshHome, { now: start + 6000 });
    assert.equal(again.changed, false);
    assert.equal(fs.readFileSync(journalFile(home.dshHome), "utf8"), before);
  } finally {
    home.cleanup();
  }
});

test("fractional boot clocks still produce a valid integer boot duration", () => {
  const home = makeHome();
  try {
    const start = Date.parse(REQUESTED_AT);
    beginRestartJournal(home.dshHome, { now: start, reason: "apply" });
    markRestartBooted(home.dshHome, { now: start + 1000.5 });
    const view = readRestartJournal(home.dshHome, { now: start + 2000 });
    assert.equal(view.corrupt, false);
    assert.equal(view.latest.bootDurationMs, 1000);
  } finally {
    home.cleanup();
  }
});

test("clock rollback leaves a future-dated newest intent and the journal untouched", () => {
  const home = makeHome();
  try {
    const start = Date.parse(REQUESTED_AT);
    beginRestartJournal(home.dshHome, { now: start, reason: "apply", timeoutMs: 60000 });
    beginRestartJournal(home.dshHome, { now: start + 10000, reason: "reapply", timeoutMs: 60000 });
    const before = fs.readFileSync(journalFile(home.dshHome), "utf8");
    const mtime = fs.statSync(journalFile(home.dshHome)).mtimeMs;

    const result = markRestartBooted(home.dshHome, { now: start + 5000 });
    assert.equal(result.changed, false);
    assert.equal(result.entry.state, "pending");
    assert.equal(fs.readFileSync(journalFile(home.dshHome), "utf8"), before);
    assert.equal(fs.statSync(journalFile(home.dshHome)).mtimeMs, mtime);
    assert.deepEqual(readRestartJournal(home.dshHome, { now: start + 5000 }).entries.map((entry) => entry.state), ["pending", "pending"]);
  } finally {
    home.cleanup();
  }
});

test("a future-dated older intent defers boot marking even when the newest intent is in the past", () => {
  const home = makeHome();
  try {
    const start = Date.parse(REQUESTED_AT);
    const future = beginRestartJournal(home.dshHome, { now: start + 10000, reason: "apply", timeoutMs: 60000 });
    beginRestartJournal(home.dshHome, { now: start, reason: "reapply", timeoutMs: 60000 });
    const before = fs.readFileSync(journalFile(home.dshHome), "utf8");
    const mtime = fs.statSync(journalFile(home.dshHome)).mtimeMs;

    const result = markRestartBooted(home.dshHome, { now: start + 5000 });

    assert.equal(result.changed, false);
    assert.equal(result.entry.id, future.id);
    assert.equal(fs.readFileSync(journalFile(home.dshHome), "utf8"), before);
    assert.equal(fs.statSync(journalFile(home.dshHome)).mtimeMs, mtime);
    const entries = readRestartJournal(home.dshHome, { now: start + 5000 }).entries;
    assert.deepEqual(entries.map((entry) => entry.state), ["pending", "pending"]);
    assert.ok(entries.every((entry) => !Object.hasOwn(entry, "bootedAt") && !Object.hasOwn(entry, "timedOutAt")));
  } finally {
    home.cleanup();
  }
});

test("an expired newest intent times out every pending intent without a fake boot", () => {
  const home = makeHome();
  try {
    const start = Date.parse(REQUESTED_AT);
    beginRestartJournal(home.dshHome, { now: start, reason: "apply", timeoutMs: 60000 });
    beginRestartJournal(home.dshHome, { now: start + 1000, reason: "reapply", timeoutMs: 60000 });
    const result = markRestartBooted(home.dshHome, { now: start + 62000 });
    assert.equal(result.entry.state, "timeout");
    assert.deepEqual(readRestartJournal(home.dshHome, { now: start + 62000 }).entries.map((entry) => entry.state), ["timeout", "timeout"]);
  } finally {
    home.cleanup();
  }
});

test("cancelRestartJournal marks only the requested pending intent", () => {
  assert.equal(typeof restartJournal.cancelRestartJournal, "function");
  const home = makeHome();
  try {
    const start = Date.parse(REQUESTED_AT);
    const older = beginRestartJournal(home.dshHome, { now: start, reason: "apply" });
    const newest = beginRestartJournal(home.dshHome, { now: start + 1000, reason: "reapply" });
    const canceled = restartJournal.cancelRestartJournal(home.dshHome, older.id, { now: start + 2000 });
    assert.equal(canceled.changed, true);
    assert.equal(canceled.entry.state, "canceled");
    assert.equal(canceled.entry.canceledAt, "2026-11-28T00:00:02.000Z");
    assert.equal(Object.hasOwn(canceled.entry, "bootedAt"), false);
    assert.equal(Object.hasOwn(canceled.entry, "timedOutAt"), false);
    assert.equal(readRestartJournal(home.dshHome, { now: start + 2000 }).entries[1].state, "pending");

    const before = fs.readFileSync(journalFile(home.dshHome), "utf8");
    assert.equal(restartJournal.cancelRestartJournal(home.dshHome, older.id, { now: start + 3000 }).changed, false);
    assert.equal(fs.readFileSync(journalFile(home.dshHome), "utf8"), before);
    assert.equal(restartJournal.cancelRestartJournal(home.dshHome, newest.id, { now: start + 3000 }).entry.state, "canceled");
    assert.equal(markRestartBooted(home.dshHome, { now: start + 4000 }).changed, false);
  } finally {
    home.cleanup();
  }
});

test("cancellation rejects invalid ids, lock contention, and corrupt journals without rewriting", () => {
  assert.equal(typeof restartJournal.cancelRestartJournal, "function");
  const home = makeHome();
  const lock = path.join(home.dshHome, "dsh-purge", "operations.lock");
  try {
    const entry = beginRestartJournal(home.dshHome, { now: Date.parse(REQUESTED_AT), reason: "apply" });
    assert.throws(() => restartJournal.cancelRestartJournal(home.dshHome, "../bad"), /id|invalid/i);
    const before = fs.readFileSync(journalFile(home.dshHome), "utf8");
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(`${lock}.seed`, "held");
    fs.linkSync(`${lock}.seed`, lock);
    fs.unlinkSync(`${lock}.seed`);
    assert.throws(() => restartJournal.cancelRestartJournal(home.dshHome, entry.id), /operation.*progress|locked/i);
    assert.equal(fs.readFileSync(journalFile(home.dshHome), "utf8"), before);
    fs.unlinkSync(lock);

    writeRaw(home.dshHome, "{broken");
    const result = restartJournal.cancelRestartJournal(home.dshHome, entry.id);
    assert.equal(result.changed, false);
    assert.equal(result.corrupt, true);
    assert.equal(fs.readFileSync(journalFile(home.dshHome), "utf8"), "{broken");
  } finally {
    home.cleanup();
  }
});

test("sealed reapply records its intent before renaming app.asar", () => {
  assert.equal(typeof reapply.scheduleSealedReapplyRestart, "function");
  const home = makeHome();
  const asar = path.join(home.root, "resources", "app.asar");
  fs.mkdirSync(path.dirname(asar), { recursive: true });
  fs.writeFileSync(asar, "sealed archive\n");
  const originalRename = fs.renameSync;
  let journalAtRename = null;
  try {
    fs.renameSync = (from, to) => {
      if (path.resolve(String(from)) === path.resolve(asar)) {
        journalAtRename = readRestartJournal(home.dshHome, { now: Date.parse(REQUESTED_AT) }).latest;
      }
      return originalRename(from, to);
    };
    const result = reapply.scheduleSealedReapplyRestart(home.dshHome, { asar }, { now: Date.parse(REQUESTED_AT) });
    assert.equal(result.swapped.renamed, true);
    assert.equal(result.entry.reason, "reapply");
    assert.equal(journalAtRename?.id, result.entry.id);
    assert.equal(journalAtRename?.state, "pending");
    assert.equal(fs.existsSync(asar), false);
    assert.equal(fs.existsSync(`${asar}.bak`), true);
  } finally {
    fs.renameSync = originalRename;
    home.cleanup();
  }
});

test("sealed reapply cancels its intent when scheduling throws", () => {
  assert.equal(typeof reapply.scheduleSealedReapplyRestart, "function");
  const home = makeHome();
  const asar = path.join(home.root, "resources", "app.asar");
  fs.mkdirSync(path.dirname(asar), { recursive: true });
  fs.writeFileSync(asar, "sealed archive\n");
  const originalRename = fs.renameSync;
  try {
    fs.renameSync = (from, to) => {
      if (path.resolve(String(from)) === path.resolve(asar)) throw Object.assign(new Error("asar rename failed"), { code: "EIO" });
      return originalRename(from, to);
    };
    assert.throws(() => reapply.scheduleSealedReapplyRestart(home.dshHome, { asar }, { now: Date.parse(REQUESTED_AT) }), /asar rename failed/);
    const latest = readRestartJournal(home.dshHome, { now: Date.parse(REQUESTED_AT) }).latest;
    assert.equal(latest.state, "canceled");
    assert.equal(fs.existsSync(asar), true);
  } finally {
    fs.renameSync = originalRename;
    home.cleanup();
  }
});

test("sealed reapply never schedules when its journal cannot be written", () => {
  assert.equal(typeof reapply.scheduleSealedReapplyRestart, "function");
  const home = makeHome();
  const asar = path.join(home.root, "resources", "app.asar");
  fs.mkdirSync(path.dirname(asar), { recursive: true });
  fs.writeFileSync(asar, "sealed archive\n");
  const lock = path.join(home.dshHome, "dsh-purge", "operations.lock");
  try {
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(`${lock}.seed`, "held");
    fs.linkSync(`${lock}.seed`, lock);
    fs.unlinkSync(`${lock}.seed`);
    assert.throws(() => reapply.scheduleSealedReapplyRestart(home.dshHome, { asar }), /operation.*progress|locked/i);
    assert.equal(fs.existsSync(asar), true);
    assert.equal(fs.existsSync(journalFile(home.dshHome)), false);
  } finally {
    home.cleanup();
  }
});

function runApplyWithBlockedRestart(corruptJournal) {
  const home = makeHome();
  const appRoot = path.join(home.root, "resources", "app");
  const aiBase = path.join(appRoot, "dsh", "node_modules", "@deepseek-ai");
  const fixture = JSON.parse(fs.readFileSync(new URL("./fixtures/harness-0.2.2-rc5.json", import.meta.url), "utf8"));
  const fixtureFile = fixture["1"].files[0];
  const agentFile = path.join(appRoot, fixtureFile.file);
  const marker = path.join(home.root, "restart-called");
  fs.mkdirSync(path.dirname(agentFile), { recursive: true });
  fs.mkdirSync(path.join(aiBase, "dsh"), { recursive: true });
  fs.mkdirSync(path.join(home.root, "bin"), { recursive: true });
  fs.writeFileSync(agentFile, fixtureFile.text);
  fs.writeFileSync(path.join(aiBase, "dsh", "package.json"), JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.2.2-rc.5" }));
  fs.writeFileSync(path.join(home.dshHome, "prompt-inject.md"), "test operator prompt\n");
  if (corruptJournal) writeRaw(home.dshHome, "{broken");
  const indexUrl = new URL("../lib/index.js", import.meta.url).href;
  const script = `
    import fs from "node:fs";
    import cp from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    const originalSpawn = cp.spawn;
    cp.spawn = (command, args, options) => {
      if (Array.isArray(args) && args.some((arg) => String(arg).includes("restart-web.js"))) {
        fs.writeFileSync(process.env.DSH_RESTART_MARKER, "called");
        throw new Error("restart blocked by regression test");
      }
      return originalSpawn(command, args, options);
    };
    syncBuiltinESMExports();
    const { handlePurgeCommand } = await import(${JSON.stringify(indexUrl)});
    await handlePurgeCommand("apply", {}, null);
  `;
  const env = {
    ...process.env,
    DSH_HOME: home.dshHome,
    DSH_BASE: aiBase,
    DSH_SURFACE: "web",
    DSH_DESKTOP_INSTALL: path.join(home.root, "missing-desktop"),
    APPDATA: path.join(home.root, "appdata"),
    LOCALAPPDATA: path.join(home.root, "localappdata"),
    HOME: home.root,
    USERPROFILE: home.root,
    PATH: path.join(home.root, "bin"),
    DSH_RESTART_MARKER: marker,
  };
  const result = spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: path.resolve(path.dirname(fileURLToPath(import.meta.url)), ".."),
    env,
    encoding: "utf8",
    timeout: 120000,
  });
  return { home, marker, result };
}

test("Apply aborts restart when recording an intent fails", () => {
  const run = runApplyWithBlockedRestart(true);
  try {
    assert.equal(run.result.status, 0, run.result.error?.message || run.result.stderr || run.result.stdout);
    assert.equal(fs.existsSync(run.marker), false, "a restart helper must not be spawned without a journal intent");
    assert.equal(fs.readFileSync(journalFile(run.home.dshHome), "utf8"), "{broken");
  } finally {
    run.home.cleanup();
  }
});

test("Apply cancels its intent when scheduling the restart throws", () => {
  const run = runApplyWithBlockedRestart(false);
  try {
    assert.equal(run.result.status, 0, run.result.error?.message || run.result.stderr || run.result.stdout);
    assert.equal(fs.existsSync(run.marker), true, "the scheduler must have been reached after journaling");
    const latest = readRestartJournal(run.home.dshHome).latest;
    assert.equal(latest?.reason, "apply");
    assert.equal(latest?.state, "canceled");
  } finally {
    run.home.cleanup();
  }
});
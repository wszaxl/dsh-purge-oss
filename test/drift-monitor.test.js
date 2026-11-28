import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawn, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

async function loadDriftMonitor() {
  try {
    return await import("../lib/drift-monitor.js");
  } catch (error) {
    assert.fail(`drift monitor is missing or cannot load: ${error.message}`);
  }
}

function diagnosticsFixture({
  hostId = "host-a",
  surface = "web",
  version = "0.2.2-rc.5",
  statuses = { 1: "applied", 2: "applied" },
  dshHome = "/tmp/dsh-home",
} = {}) {
  const patches = Object.entries(statuses).map(([id, status]) => ({
    id: Number(id),
    name: `patch-${id}`,
    layer: "host",
    status,
    optional: false,
  }));
  const tally = { applied: 0, pending: 0, drifted: 0, failed: 0 };
  for (const patch of patches) {
    if (patch.status === "applied" || patch.status === "already") tally.applied += 1;
    if (patch.status === "pending") tally.pending += 1;
    if (patch.status === "drifted") tally.drifted += 1;
    if (["failed", "unmatched", "pattern_not_found"].includes(patch.status)) tally.failed += 1;
  }
  return {
    schemaVersion: 1,
    scope: "selected-host",
    createdAt: "2026-11-28T00:00:00.000Z",
    host: { id: hostId, surface, aiBase: "/tmp/private-host", dshHome, version },
    checks: [],
    patches,
    summary: {
      scope: "selected-host",
      status: tally.drifted || tally.pending || tally.failed ? "degraded" : "healthy",
      patches: tally,
    },
  };
}

function withTempHome(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-drift-test-"));
  try {
    return fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
}

async function withTempHomeAsync(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-drift-async-test-"));
  try {
    return await fn(root);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = path.join(repoRoot, "bin", "dsh-purge.js");
const ISOLATED_ENV_KEYS = [
  "PATH", "HOME", "USERPROFILE", "DSH_HOME", "DSH_BASE", "DSH_SURFACE",
  "DSH_DESKTOP_INSTALL", "APPDATA", "LOCALAPPDATA",
];

async function withIsolatedHostEnv(values, fn) {
  const previous = Object.fromEntries(ISOLATED_ENV_KEYS.map((key) => [key, process.env[key]]));
  try {
    Object.assign(process.env, values);
    const core = await import("../lib/core.js");
    core.resetPathMemo();
    core.clearDesktopLocateCache();
    return await fn(core);
  } finally {
    for (const key of ISOLATED_ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    const core = await import("../lib/core.js");
    core.resetPathMemo();
    core.clearDesktopLocateCache();
  }
}

function isolatedHostValues(root) {
  const dshHome = path.join(root, "dsh-home");
  const binDir = path.join(root, "bin");
  const hostRoot = path.join(root, "host");
  fs.mkdirSync(dshHome, { recursive: true });
  fs.mkdirSync(binDir, { recursive: true });
  fs.mkdirSync(hostRoot, { recursive: true });
  return {
    dshHome,
    hostRoot,
    values: {
      PATH: binDir,
      HOME: root,
      USERPROFILE: root,
      DSH_HOME: dshHome,
      DSH_BASE: path.join(hostRoot, "missing-ai-base"),
      DSH_SURFACE: "web",
      DSH_DESKTOP_INSTALL: path.join(hostRoot, "missing-desktop"),
      APPDATA: path.join(root, "appdata"),
      LOCALAPPDATA: path.join(root, "localappdata"),
    },
  };
}

function treeSnapshot(root) {
  const out = {};
  function walk(dir, prefix = "") {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(file, relative);
      else if (entry.isFile()) out[relative] = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
    }
  }
  walk(root);
  return out;
}

function historyPath(dshHome) {
  return path.join(dshHome, "dsh-purge", "drift-history.jsonl");
}

test("first snapshot is an atomic JSONL record with schema version and host id", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const bundle = diagnosticsFixture({ dshHome });
    const snapshot = drift.recordDriftSnapshot(dshHome, bundle);

    assert.equal(snapshot.schemaVersion, 1);
    assert.equal(snapshot.hostId, "host-a");
    assert.equal(snapshot.state, "applied");
    assert.equal(snapshot.diff.transition, "initial");
    assert.ok(Number.isFinite(Date.parse(snapshot.recordedAt)));
    assert.equal(snapshot.host.surface, "web");
    assert.equal(snapshot.host.version, "0.2.2-rc.5");
    assert.equal("aiBase" in snapshot.host, false);
    assert.equal("dshHome" in snapshot.host, false);
    assert.equal(JSON.stringify(snapshot).includes("/tmp/private-host"), false);

    const lines = fs.readFileSync(historyPath(dshHome), "utf8").trim().split("\n");
    assert.equal(lines.length, 1);
    assert.deepEqual(JSON.parse(lines[0]), snapshot);
    assert.deepEqual(drift.readDriftHistory(dshHome), [snapshot]);
  });
});

test("unchanged snapshot records an unchanged transition", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const first = drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    const second = drift.recordDriftSnapshot(dshHome, diagnosticsFixture());

    assert.equal(second.diff.transition, "unchanged");
    assert.equal(second.diff.changed, false);
    assert.equal(second.diff.from, "applied");
    assert.equal(second.diff.to, "applied");
    assert.equal(drift.readDriftHistory(dshHome).length, 2);
    assert.equal(first.hostId, second.hostId);
  });
});

test("applied to drifted transition identifies the changed patch", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    const snapshot = drift.recordDriftSnapshot(dshHome, diagnosticsFixture({
      statuses: { 1: "applied", 2: "drifted" },
    }));

    assert.equal(snapshot.state, "drifted");
    assert.equal(snapshot.diff.from, "applied");
    assert.equal(snapshot.diff.to, "drifted");
    assert.equal(snapshot.diff.transition, "applied-to-drifted");
    assert.equal(snapshot.diff.changed, true);
    assert.deepEqual(snapshot.diff.changedPatches, [{
      id: 2,
      name: "patch-2",
      from: "applied",
      to: "drifted",
    }]);
  });
});

test("drifted to applied transition records recovery", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ statuses: { 1: "drifted" } }));
    const snapshot = drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ statuses: { 1: "applied" } }));

    assert.equal(snapshot.state, "applied");
    assert.equal(snapshot.diff.transition, "drifted-to-applied");
    assert.deepEqual(snapshot.diff.changedPatches, [{
      id: 1,
      name: "patch-1",
      from: "drifted",
      to: "applied",
    }]);
  });
});

test("history limit returns the newest records in chronological order", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    for (let index = 1; index <= 4; index += 1) {
      drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ version: `0.2.2-rc.${index}` }));
    }

    const bounded = drift.readDriftHistory(dshHome, 2);
    assert.deepEqual(bounded.map((entry) => entry.host.version), ["0.2.2-rc.3", "0.2.2-rc.4"]);
    assert.deepEqual(drift.readDriftHistory(dshHome, 0), []);
    assert.deepEqual(drift.readDriftHistory(path.join(dshHome, "missing")), []);
  });
});

test("transitions are isolated by host id", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ hostId: "host-a" }));
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture({
      hostId: "host-b",
      statuses: { 1: "drifted" },
    }));
    const snapshot = drift.recordDriftSnapshot(dshHome, diagnosticsFixture({
      hostId: "host-a",
      statuses: { 1: "drifted" },
    }));

    assert.equal(snapshot.diff.transition, "applied-to-drifted");
    assert.equal(snapshot.diff.from, "applied");
  });
});

test("same-host transition survives more than a page of another host's history", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ hostId: "host-a" }));
    for (let index = 0; index < 55; index += 1) {
      drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ hostId: "host-b" }));
    }
    const snapshot = drift.recordDriftSnapshot(dshHome, diagnosticsFixture({
      hostId: "host-a",
      statuses: { 1: "drifted" },
    }));
    assert.equal(snapshot.diff.transition, "applied-to-drifted");
    assert.equal(snapshot.diff.from, "applied");
  });
});

test("history reader skips malformed lines and unsupported schemas", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const snapshot = drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    fs.appendFileSync(historyPath(dshHome), "not-json\n{\"schemaVersion\":99,\"hostId\":\"host-a\"}\n");

    assert.deepEqual(drift.readDriftHistory(dshHome), [snapshot]);
  });
});

test("failed atomic replacement leaves the prior history intact and removes temp files", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    const before = fs.readFileSync(historyPath(dshHome), "utf8");
    const originalRename = fs.renameSync;
    fs.renameSync = () => {
      throw new Error("simulated rename failure");
    };
    try {
      assert.throws(() => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()), /simulated rename failure/);
    } finally {
      fs.renameSync = originalRename;
    }

    assert.equal(fs.readFileSync(historyPath(dshHome), "utf8"), before);
    const files = fs.readdirSync(path.dirname(historyPath(dshHome)));
    assert.deepEqual(files, ["drift-history.jsonl"]);
  });
});

test("transient lock read errors are retried before failing closed", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const lock = `${historyPath(dshHome)}.lock`;
    fs.mkdirSync(path.dirname(lock), { recursive: true });
    fs.writeFileSync(lock, `${process.pid}:controlled-owner\n`);
    const originalRead = fs.readFileSync;
    let lockReads = 0;
    fs.readFileSync = (file, ...args) => {
      if (String(file) === lock) {
        lockReads += 1;
        if (lockReads === 1) throw Object.assign(new Error("simulated transient lock share violation"), { code: "EPERM" });
        if (lockReads === 2) fs.unlinkSync(lock);
      }
      return originalRead(file, ...args);
    };
    try {
      assert.doesNotThrow(() => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()));
      assert.equal(drift.readDriftHistory(dshHome).length, 1);
    } finally {
      fs.readFileSync = originalRead;
    }
  });
});

test("concurrent processes do not lose atomic JSONL appends", async () => {
  const drift = await loadDriftMonitor();
  await withTempHomeAsync(async (dshHome) => {
    const moduleUrl = new URL("../lib/drift-monitor.js", import.meta.url).href;
    const script = `
      const fs = await import("node:fs");
      const originalRead = fs.default.readFileSync;
      fs.default.readFileSync = (file, ...args) => {
        const text = originalRead(file, ...args);
        if (String(file).endsWith("drift-history.jsonl")) {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100);
        }
        return text;
      };
      const { recordDriftSnapshot } = await import(process.env.DSH_DRIFT_MODULE);
      const index = process.argv[1];
      recordDriftSnapshot(process.argv[2], {
        host: { id: "host-concurrent", surface: "web", version: "0.2.2-" + index },
        patches: [{ id: 1, name: "patch-1", status: "applied" }],
        summary: { status: "healthy", patches: { applied: 1 } },
      });
    `;
    const children = Array.from({ length: 4 }, (_, index) => new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ["--input-type=module", "-e", script, String(index + 1), dshHome], {
        cwd: repoRoot,
        env: { ...process.env, DSH_DRIFT_MODULE: moduleUrl },
        stdio: ["ignore", "ignore", "pipe"],
      });
      let stderr = "";
      child.stderr.on("data", (chunk) => { stderr += chunk; });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve();
        else reject(new Error(`concurrent writer ${index + 1} failed (${code}): ${stderr}`));
      });
    }));
    await Promise.all(children);

    const history = drift.readDriftHistory(dshHome);
    assert.equal(history.length, 4);
    assert.deepEqual(new Set(history.map((entry) => entry.host.version)), new Set([
      "0.2.2-1", "0.2.2-2", "0.2.2-3", "0.2.2-4",
    ]));
  });
});

test("missing host is unknown rather than applied", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const snapshot = drift.recordDriftSnapshot(dshHome, diagnosticsFixture({
      hostId: "missing",
      statuses: {},
    }));
    assert.equal(snapshot.state, "unknown");
  });
});

test("reapply result is recorded with private paths redacted", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const snapshot = drift.recordDriftSnapshot(
      dshHome,
      diagnosticsFixture({ dshHome }),
      { reapplyResult: { ok: false, error: `failed under ${dshHome}` } },
    );

    assert.equal(snapshot.reapplyResult.ok, false);
    assert.equal(snapshot.reapplyResult.error.includes(dshHome), false);
    assert.match(snapshot.reapplyResult.error, /<DSH_HOME>|<USER_PATH>/);
    assert.equal(fs.readFileSync(historyPath(dshHome), "utf8").includes(dshHome), false);
  });
});

test("snapshot metadata is redacted before persistence", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const bundle = diagnosticsFixture({ dshHome });
    bundle.patches[0].name = `private patch under ${dshHome} token=abc123`;
    const snapshot = drift.recordDriftSnapshot(dshHome, bundle);
    const stored = fs.readFileSync(historyPath(dshHome), "utf8");
    assert.equal(stored.includes(dshHome), false);
    assert.equal(stored.includes("abc123"), false);
    assert.equal(snapshot.patches[0].name.includes(dshHome), false);
  });
});

test("recording rejects a missing DSH_HOME instead of writing relative storage", async () => {
  const drift = await loadDriftMonitor();
  assert.throws(() => drift.recordDriftSnapshot("", diagnosticsFixture()), /dshHome/i);
});

test("autoReapplyOnDrift defaults false and normalizes boolean strings", async () => {
  const { normalizeConfig } = await import("../lib/index.js");
  assert.equal(normalizeConfig({}).autoReapplyOnDrift, false);
  assert.equal(normalizeConfig({ autoReapplyOnDrift: true }).autoReapplyOnDrift, true);
  assert.equal(normalizeConfig({ autoReapplyOnDrift: "false" }).autoReapplyOnDrift, false);
  assert.equal(normalizeConfig({ autoReapplyOnDrift: "true" }).autoReapplyOnDrift, true);
});

test("settle observation records drift without reapplying by default", async () => {
  const drift = await loadDriftMonitor();
  const { observeSettleDrift } = await import("../lib/index.js");
  assert.equal(typeof observeSettleDrift, "function");
  await withTempHomeAsync(async (dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ dshHome }));
    let calls = 0;
    const result = await observeSettleDrift({}, {
      dshHome,
      diagnostics: diagnosticsFixture({ dshHome, statuses: { 1: "drifted" } }),
      reapply: () => { calls += 1; },
    });

    assert.equal(calls, 0);
    assert.equal(result.reapplied, false);
    assert.equal(drift.readDriftHistory(dshHome).at(-1).diff.transition, "applied-to-drifted");
  });
});

test("enabled drift recovery reapplies once and records the result", async () => {
  const drift = await loadDriftMonitor();
  const { observeSettleDrift } = await import("../lib/index.js");
  await withTempHomeAsync(async (dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ dshHome }));
    let calls = 0;
    let optionsSeen;
    const result = await observeSettleDrift({ autoReapplyOnDrift: true }, {
      dshHome,
      diagnostics: diagnosticsFixture({ dshHome, statuses: { 1: "drifted" } }),
      afterDiagnostics: diagnosticsFixture({ dshHome }),
      reapply: (options) => {
        calls += 1;
        optionsSeen = options;
        return { ok: true, applied: 1, failed: 0 };
      },
    });

    assert.equal(calls, 1);
    assert.equal(optionsSeen.scheduleSwap, false);
    assert.equal(optionsSeen.recordDrift, false);
    assert.equal(result.reapplied, true);
    const history = drift.readDriftHistory(dshHome);
    assert.deepEqual(history.map((entry) => entry.diff.transition), [
      "initial",
      "applied-to-drifted",
      "drifted-to-applied",
    ]);
    assert.equal(history.at(-1).reapplyResult.ok, true);
  });
});

test("a still-drifted result is not reapplied again without a new transition", async () => {
  const drift = await loadDriftMonitor();
  const { observeSettleDrift } = await import("../lib/index.js");
  await withTempHomeAsync(async (dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ dshHome }));
    const drifted = diagnosticsFixture({ dshHome, statuses: { 1: "drifted" } });
    let calls = 0;
    const options = {
      dshHome,
      diagnostics: drifted,
      afterDiagnostics: drifted,
      reapply: () => {
        calls += 1;
        return { ok: false, error: "still drifted" };
      },
    };
    await observeSettleDrift({ autoReapplyOnDrift: true }, options);
    await observeSettleDrift({ autoReapplyOnDrift: true }, options);

    assert.equal(calls, 1);
    const history = drift.readDriftHistory(dshHome);
    assert.equal(history.at(-1).diff.transition, "unchanged");
    assert.equal(history.find((entry) => entry.reapplyResult)?.reapplyResult.ok, false);
  });
});

test("a later applied to drifted transition reapplies again", async () => {
  const drift = await loadDriftMonitor();
  const { observeSettleDrift } = await import("../lib/index.js");
  await withTempHomeAsync(async (dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ dshHome }));
    const drifted = diagnosticsFixture({ dshHome, statuses: { 1: "drifted" } });
    let calls = 0;
    const options = {
      dshHome,
      diagnostics: drifted,
      afterDiagnostics: diagnosticsFixture({ dshHome }),
      reapply: () => {
        calls += 1;
        return { ok: true };
      },
    };
    await observeSettleDrift({ autoReapplyOnDrift: true }, options);
    await observeSettleDrift({ autoReapplyOnDrift: true }, options);
    assert.equal(calls, 2);
  });
});

test("sealed desktop settle records drift but does not reapply", async () => {
  const drift = await loadDriftMonitor();
  const { observeSettleDrift } = await import("../lib/index.js");
  await withTempHomeAsync(async (dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ dshHome }));
    let calls = 0;
    const result = await observeSettleDrift({ autoReapplyOnDrift: true }, {
      dshHome,
      diagnostics: diagnosticsFixture({ dshHome, statuses: { 1: "drifted" } }),
      scope: { surface: "desktop", sealed: true },
      reapply: () => { calls += 1; },
    });
    assert.equal(calls, 0);
    assert.equal(result.reapplied, false);
    assert.equal(result.snapshot.state, "drifted");
  });
});

test("direct reapply records its outcome even when no host is available", async () => {
  const drift = await loadDriftMonitor();
  const reapply = await import("../lib/reapply.js");
  await withTempHomeAsync(async (root) => {
    const dshHome = path.join(root, "dsh-home");
    const binDir = path.join(root, "bin");
    fs.mkdirSync(dshHome, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });
    await withIsolatedHostEnv({
      PATH: binDir,
      HOME: root,
      USERPROFILE: root,
      DSH_HOME: dshHome,
      DSH_BASE: path.join(root, "missing-ai-base"),
      DSH_SURFACE: "web",
      DSH_DESKTOP_INSTALL: path.join(root, "missing-desktop"),
      APPDATA: path.join(root, "appdata"),
      LOCALAPPDATA: path.join(root, "localappdata"),
    }, async () => {
      const result = await reapply.reapplyInstalled({ scheduleSwap: false });
      assert.equal(result.ok, false);
      const history = drift.readDriftHistory(dshHome);
      assert.equal(history.length, 1);
      assert.equal(history[0].hostId, "missing");
      assert.equal(history[0].reapplyResult.ok, false);
    });
  });
});

test("CLI --drift --json records selected-host history without touching host files", async () => {
  const drift = await loadDriftMonitor();
  await withTempHomeAsync(async (root) => {
    const { dshHome, hostRoot, values } = isolatedHostValues(root);
    fs.writeFileSync(path.join(hostRoot, "host-marker.txt"), "unchanged\n");
    const before = treeSnapshot(hostRoot);
    const result = spawnSync(process.execPath, [cliPath, "--drift", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, ...values },
    });

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, "");
    const payload = JSON.parse(result.stdout);
    assert.equal(payload.schemaVersion, 1);
    assert.equal(payload.scope, "selected-host");
    assert.equal(payload.hostId, "missing");
    assert.equal(payload.snapshots.length, 1);
    assert.equal(payload.snapshots[0].state, "unknown");
    assert.deepEqual(treeSnapshot(hostRoot), before);
    assert.deepEqual(fs.readdirSync(dshHome), ["dsh-purge"]);
    assert.equal(drift.readDriftHistory(dshHome).length, 1);
  });
});

test("CLI --drift defaults to concise text", async () => {
  await withTempHomeAsync(async (root) => {
    const { values } = isolatedHostValues(root);
    const result = spawnSync(process.execPath, [cliPath, "--drift"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: { ...process.env, ...values },
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /dsh-purge drift: UNKNOWN \(selected host\)/);
    assert.match(result.stdout, /change: none -> unknown \(initial\)/);
  });
});

test("CLI help exposes --drift", () => {
  const result = spawnSync(process.execPath, [cliPath, "--help"], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /--drift \[--json\]/);
});

test("/purge drift records history and help advertises it", async () => {
  const drift = await loadDriftMonitor();
  const { handlePurgeCommand } = await import("../lib/index.js");
  await withTempHomeAsync(async (root) => {
    const { dshHome, hostRoot, values } = isolatedHostValues(root);
    fs.writeFileSync(path.join(hostRoot, "host-marker.txt"), "unchanged\n");
    const before = treeSnapshot(hostRoot);
    await withIsolatedHostEnv(values, async () => {
      const result = await handlePurgeCommand("drift", {}, null);
      assert.equal(result.kind, "success");
      assert.match(result.text, /dsh-purge drift: UNKNOWN \(selected host\)/);
      const help = await handlePurgeCommand("help", {}, null);
      assert.match(help.text, /\/purge drift/);
    });
    assert.equal(drift.readDriftHistory(dshHome).length, 1);
    assert.deepEqual(treeSnapshot(hostRoot), before);
  });
});

function runFailingDrift(json) {
  const failureHome = path.join(os.tmpdir(), "dsh-purge-drift-failure", "Private User");
  const script = `
    process.argv = [process.execPath, process.env.DSH_DRIFT_CLI, "--drift"${json ? ', "--json"' : ""}];
    const path = await import("node:path");
    const normalize = path.default.normalize;
    path.default.normalize = (value) => {
      if (String(value).includes("dsh-purge-drift-failure")) {
        throw new Error(process.env.DSH_DRIFT_FAILURE_MESSAGE);
      }
      return normalize(value);
    };
    await import("file:///" + process.env.DSH_DRIFT_CLI.replace(/\\\\/g, "/"));
  `;
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: repoRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      DSH_HOME: failureHome,
      DSH_DRIFT_CLI: cliPath,
      DSH_DRIFT_FAILURE_MESSAGE: `collection failed with flag true at "${failureHome}"`,
    },
  });
}

test("CLI --drift --json redacts collection errors and exits 1", () => {
  const result = runFailingDrift(true);
  assert.equal(result.status, 1);
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.schemaVersion, 1);
  assert.equal(payload.scope, "selected-host");
  assert.equal(typeof payload.error, "string");
  assert.equal(result.stdout.includes("Private User"), false);
  assert.equal(result.stderr, "");
});

test("CLI --drift text redacts collection errors and exits 1", () => {
  const result = runFailingDrift(false);
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /\[dsh-purge\] error:/);
  assert.equal(result.stderr.includes("Private User"), false);
});

function ioError(code) {
  return Object.assign(new Error(`simulated ${code}`), { code });
}

function seedHistory(dshHome, records) {
  fs.mkdirSync(path.dirname(historyPath(dshHome)), { recursive: true });
  fs.writeFileSync(historyPath(dshHome), records.map((record) => JSON.stringify(record)).join("\n") + "\n");
}

function validRecord(hostId, version = "0.2.2-rc.5", extra = {}) {
  return {
    schemaVersion: 1,
    recordedAt: "2026-11-28T00:00:00.000Z",
    hostId,
    host: { surface: "web", version },
    state: "applied",
    status: "healthy",
    patches: [{ id: 1, name: "patch-1", status: "applied" }],
    summary: { patches: { applied: 1 } },
    diff: null,
    ...extra,
  };
}

test("locked writes physically retain only the newest 1000 records", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    seedHistory(dshHome, [
      validRecord("host-a"),
      ...Array.from({ length: 1000 }, (_, index) => validRecord("host-b", `0.2.2-${index}`)),
    ]);
    const snapshot = drift.recordDriftSnapshot(dshHome, diagnosticsFixture({
      hostId: "host-a",
      statuses: { 1: "drifted" },
    }));

    const lines = fs.readFileSync(historyPath(dshHome), "utf8").trim().split("\n");
    assert.equal(lines.length, 1000);
    const records = lines.map((line) => JSON.parse(line));
    assert.equal(records[0].hostId, "host-b");
    assert.equal(records[0].host.version, "0.2.2-1");
    assert.equal(records.at(-1).hostId, "host-a");
    assert.equal(snapshot.diff.transition, "applied-to-drifted", "previous same-host state must be computed before trimming");
    assert.deepEqual(drift.readDriftHistory(dshHome, Number.MAX_SAFE_INTEGER), records);
  });
});

test("locked writes trim oldest records to keep history under 2 MiB", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const old = validRecord("host-old", "0.2.2-old", {
      patches: [{ id: 1, name: "x".repeat(1_500_000), status: "applied" }],
    });
    seedHistory(dshHome, [old]);
    const bundle = diagnosticsFixture({ version: "0.2.2-newer", statuses: {} });
    bundle.patches.push({ id: 2, name: "y".repeat(700_000), status: "off" });
    drift.recordDriftSnapshot(dshHome, bundle);

    const bytes = fs.statSync(historyPath(dshHome)).size;
    assert.ok(bytes <= 2 * 1024 * 1024, `history is ${bytes} bytes`);
    const records = drift.readDriftHistory(dshHome, Number.MAX_SAFE_INTEGER);
    assert.deepEqual(records.map((entry) => entry.host.version), ["0.2.2-newer"]);
    assert.equal(records[0].state, "unknown");
  });
});

test("history reads propagate EACCES, EIO, and unexpected errors", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    for (const code of ["EACCES", "EIO", "EPERM"]) {
      const originalRead = fs.readFileSync;
      const failure = ioError(code);
      fs.readFileSync = (file, ...args) => {
        if (String(file) === historyPath(dshHome)) throw failure;
        return originalRead(file, ...args);
      };
      try {
        assert.throws(() => drift.readDriftHistory(dshHome), (error) => error === failure);
      } finally {
        fs.readFileSync = originalRead;
      }
    }
  });
});

test("append propagates history read failures without replacing prior history", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    const before = fs.readFileSync(historyPath(dshHome), "utf8");
    for (const code of ["EACCES", "EIO"]) {
      const originalRead = fs.readFileSync;
      const failure = ioError(code);
      fs.readFileSync = (file, ...args) => {
        if (String(file) === historyPath(dshHome)) throw failure;
        return originalRead(file, ...args);
      };
      try {
        assert.throws(() => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()), (error) => error === failure);
      } finally {
        fs.readFileSync = originalRead;
      }
      assert.equal(fs.readFileSync(historyPath(dshHome), "utf8"), before);
    }
  });
});

test("append propagates temp write failures and preserves prior history", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    const before = fs.readFileSync(historyPath(dshHome), "utf8");
    const originalOpen = fs.openSync;
    const originalWrite = fs.writeFileSync;
    const openPaths = new Map();
    const failure = ioError("ENOSPC");
    fs.openSync = (...args) => {
      const fd = originalOpen(...args);
      openPaths.set(fd, String(args[0]));
      return fd;
    };
    fs.writeFileSync = (file, ...args) => {
      const openPath = typeof file === "number" ? openPaths.get(file) : "";
      if (openPath.startsWith(historyPath(dshHome)) && !openPath.startsWith(historyLockPath(dshHome))) {
        throw failure;
      }
      return originalWrite(file, ...args);
    };
    try {
      assert.throws(() => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()), (error) => error === failure);
    } finally {
      fs.writeFileSync = originalWrite;
      fs.openSync = originalOpen;
    }
    assert.equal(fs.readFileSync(historyPath(dshHome), "utf8"), before);
    assert.deepEqual(fs.readdirSync(path.dirname(historyPath(dshHome))), ["drift-history.jsonl"]);
  });
});

test("history temp file is fsynced before rename", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    const before = fs.readFileSync(historyPath(dshHome), "utf8");
    const originalFsync = fs.fsyncSync;
    const originalRename = fs.renameSync;
    const calls = [];
    fs.fsyncSync = (fd) => {
      calls.push("fsync");
      return originalFsync(fd);
    };
    fs.renameSync = (...args) => {
      calls.push("rename");
      return originalRename(...args);
    };
    try {
      drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    } finally {
      fs.fsyncSync = originalFsync;
      fs.renameSync = originalRename;
    }
    assert.deepEqual(calls, ["fsync", "rename"]);
    assert.equal(drift.readDriftHistory(dshHome).length, 2);
    assert.notEqual(fs.readFileSync(historyPath(dshHome), "utf8"), before);
  });
});

test("fsync failure preserves prior history and removes the temp file", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    const before = fs.readFileSync(historyPath(dshHome), "utf8");
    const originalFsync = fs.fsyncSync;
    const failure = ioError("EIO");
    fs.fsyncSync = () => { throw failure; };
    try {
      assert.throws(() => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()), (error) => error === failure);
    } finally {
      fs.fsyncSync = originalFsync;
    }
    assert.equal(fs.readFileSync(historyPath(dshHome), "utf8"), before);
    assert.deepEqual(fs.readdirSync(path.dirname(historyPath(dshHome))), ["drift-history.jsonl"]);
  });
});

test("patch entries retain optional metadata without treating ambiguous states as ready", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const cases = [
      ["applied", false, "applied"],
      ["already", false, "applied"],
      ["na", false, "applied"],
      ["skipped", true, "unknown"],
      ["missing_file", true, "unknown"],
      ["skipped", false, "unknown"],
      ["missing_file", false, "unknown"],
      ["off", false, "unknown"],
    ];
    for (const [status, optional, expected] of cases) {
      const bundle = diagnosticsFixture({ statuses: { 1: status } });
      bundle.patches[0].optional = optional;
      const snapshot = drift.recordDriftSnapshot(dshHome, bundle);
      assert.equal(snapshot.state, expected, `${status} optional=${optional}`);
      assert.equal(snapshot.patches[0].optional, optional);
      assert.equal(drift.readDriftHistory(dshHome).at(-1).patches[0].optional, optional);
    }
  });
});

test("a real host mix of applied and benign skips is applied, not unknown", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const snapshot = drift.recordDriftSnapshot(dshHome, diagnosticsFixture({
      statuses: {
        1: "applied",
        2: "applied",
        3: "na",
        4: "missing_file",
        5: "skipped",
        6: "off",
      },
    }));
    assert.equal(snapshot.state, "applied");
    assert.equal(snapshot.diff.to, "applied");
  });
});

test("only benign skip statuses without any applied patch stay unknown", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const snapshot = drift.recordDriftSnapshot(dshHome, diagnosticsFixture({
      statuses: { 1: "missing_file", 2: "skipped", 3: "off" },
    }));
    assert.equal(snapshot.state, "unknown");
  });
});

test("a pending patch keeps a mixed host out of applied", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const snapshot = drift.recordDriftSnapshot(dshHome, diagnosticsFixture({
      statuses: { 1: "applied", 2: "na", 3: "missing_file", 4: "pending" },
    }));
    assert.equal(snapshot.state, "pending");
  });
});

function historyLockPath(dshHome) {
  return `${historyPath(dshHome)}.lock`;
}

test("history lock content includes a unique pid and random token", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const originalRename = fs.renameSync;
    let content;
    fs.renameSync = (...args) => {
      content = fs.readFileSync(historyLockPath(dshHome), "utf8");
      return originalRename(...args);
    };
    try {
      drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    } finally {
      fs.renameSync = originalRename;
    }
    assert.match(content, new RegExp(`^${process.pid}:[a-f0-9]{8,}\\n$`));
    assert.equal(fs.existsSync(historyLockPath(dshHome)), false);
  });
});

test("history lock is published atomically by hard-linking a complete temp file", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const originalLink = fs.linkSync;
    const publications = [];
    fs.linkSync = (temp, destination) => {
      if (String(destination) === historyLockPath(dshHome)) {
        publications.push({
          temp: String(temp),
          content: fs.readFileSync(temp, "utf8"),
          finalExists: fs.existsSync(historyLockPath(dshHome)),
        });
      }
      return originalLink(temp, destination);
    };
    try {
      drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    } finally {
      fs.linkSync = originalLink;
    }

    assert.equal(publications.length, 1);
    assert.notEqual(publications[0].temp, historyLockPath(dshHome));
    assert.equal(publications[0].finalExists, false, "partial lock content must never be visible");
    assert.match(publications[0].content, new RegExp(`^${process.pid}:[a-f0-9]{8,}\\n$`));
    assert.deepEqual(fs.readdirSync(path.dirname(historyPath(dshHome))), ["drift-history.jsonl"]);
  });
});

test("lock contention cleans temp files and retries after the owner releases", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    fs.mkdirSync(path.dirname(historyPath(dshHome)), { recursive: true });
    fs.writeFileSync(historyLockPath(dshHome), `${process.pid}:other-owner\n`);
    const originalLink = fs.linkSync;
    const tempPaths = [];
    const tokens = [];
    let attempts = 0;
    fs.linkSync = (temp, destination) => {
      if (String(destination) !== historyLockPath(dshHome)) return originalLink(temp, destination);
      tempPaths.push(String(temp));
      attempts += 1;
      const content = fs.readFileSync(temp, "utf8");
      tokens.push(content);
      assert.match(content, new RegExp(`^${process.pid}:[a-f0-9]{8,}\\n$`));
      if (attempts === 1) {
        fs.unlinkSync(historyLockPath(dshHome));
        throw ioError("EEXIST");
      }
      return originalLink(temp, destination);
    };
    try {
      drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    } finally {
      fs.linkSync = originalLink;
    }

    assert.equal(attempts, 2);
    assert.equal(new Set(tempPaths).size, 2, "each acquisition attempt needs a unique temp path");
    assert.equal(new Set(tokens).size, 2, "each acquisition attempt needs a unique owner token");
    assert.equal(drift.readDriftHistory(dshHome).length, 1);
    assert.deepEqual(fs.readdirSync(path.dirname(historyPath(dshHome))), ["drift-history.jsonl"]);
  });
});

test("lock temp open collisions do not delete a temp file owned by another attempt", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    fs.mkdirSync(path.dirname(historyPath(dshHome)), { recursive: true });
    const originalOpen = fs.openSync;
    let collisionPath;
    fs.openSync = (...args) => {
      const file = String(args[0]);
      if (file.startsWith(historyLockPath(dshHome)) && file !== historyLockPath(dshHome) && !collisionPath) {
        collisionPath = file;
        fs.writeFileSync(file, "other-attempt\n");
      }
      return originalOpen(...args);
    };
    try {
      assert.throws(
        () => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()),
        (error) => error.code === "EEXIST",
      );
    } finally {
      fs.openSync = originalOpen;
    }

    assert.equal(fs.readFileSync(collisionPath, "utf8"), "other-attempt\n");
    assert.equal(fs.existsSync(historyLockPath(dshHome)), false);
    assert.equal(fs.existsSync(historyPath(dshHome)), false);
    assert.deepEqual(fs.readdirSync(path.dirname(historyPath(dshHome))), [path.basename(collisionPath)]);
  });
});

test("lock temp write failures never publish a partial lock and clean temp files", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const originalOpen = fs.openSync;
    const originalWrite = fs.writeFileSync;
    const openPaths = new Map();
    const failure = ioError("ENOSPC");
    fs.openSync = (...args) => {
      const fd = originalOpen(...args);
      openPaths.set(fd, String(args[0]));
      return fd;
    };
    fs.writeFileSync = (file, ...args) => {
      const openPath = typeof file === "number" ? openPaths.get(file) : "";
      if (openPath.startsWith(historyLockPath(dshHome))) throw failure;
      return originalWrite(file, ...args);
    };
    try {
      assert.throws(() => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()), (error) => error === failure);
    } finally {
      fs.writeFileSync = originalWrite;
      fs.openSync = originalOpen;
    }

    const lockTempPaths = [...openPaths.values()].filter((file) => file.startsWith(historyLockPath(dshHome)));
    assert.equal(lockTempPaths.length, 1);
    assert.notEqual(lockTempPaths[0], historyLockPath(dshHome));
    assert.equal(fs.existsSync(historyLockPath(dshHome)), false);
    assert.equal(fs.existsSync(historyPath(dshHome)), false);
    assert.deepEqual(fs.readdirSync(path.dirname(historyPath(dshHome))), []);
  });
});

test("lock link failures preserve the existing lock and clean temp files", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    fs.mkdirSync(path.dirname(historyPath(dshHome)), { recursive: true });
    const content = `${process.pid}:other-owner\n`;
    fs.writeFileSync(historyLockPath(dshHome), content);
    const originalLink = fs.linkSync;
    const failure = ioError("EIO");
    fs.linkSync = (temp, destination) => {
      if (String(destination) === historyLockPath(dshHome)) throw failure;
      return originalLink(temp, destination);
    };
    try {
      assert.throws(() => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()), (error) => error === failure);
    } finally {
      fs.linkSync = originalLink;
    }

    assert.equal(fs.readFileSync(historyLockPath(dshHome), "utf8"), content);
    assert.equal(fs.existsSync(historyPath(dshHome)), false);
    assert.deepEqual(fs.readdirSync(path.dirname(historyPath(dshHome))), ["drift-history.jsonl.lock"]);
  });
});

test("stale lock owned by a dead pid fails closed and remains for manual recovery", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const child = spawnSync(process.execPath, ["-e", "process.exit(0)"], { encoding: "utf8" });
    assert.equal(child.status, 0, child.stderr);
    assert.equal(typeof child.pid, "number");
    fs.mkdirSync(path.dirname(historyPath(dshHome)), { recursive: true });
    const content = `${child.pid}:deadbeef\n`;
    fs.writeFileSync(historyLockPath(dshHome), content);
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(historyLockPath(dshHome), old, old);

    assert.throws(
      () => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()),
      (error) => /Stale drift history lock/.test(error.message)
        && /remove.*manually/i.test(error.message)
        && error.message.includes(String(child.pid)),
    );
    assert.equal(fs.readFileSync(historyLockPath(dshHome), "utf8"), content);
    assert.equal(fs.existsSync(historyPath(dshHome)), false);
    assert.deepEqual(fs.readdirSync(path.dirname(historyPath(dshHome))), ["drift-history.jsonl.lock"]);
  });
});

test("unreadable existing locks fail closed without being deleted", async () => {
  const drift = await loadDriftMonitor();
  for (const code of ["EACCES", "EIO"]) {
    withTempHome((dshHome) => {
      fs.mkdirSync(path.dirname(historyPath(dshHome)), { recursive: true });
      const content = `${process.pid}:unreadable-owner\n`;
      fs.writeFileSync(historyLockPath(dshHome), content);
      const originalRead = fs.readFileSync;
      const failure = ioError(code);
      fs.readFileSync = (file, ...args) => {
        if (String(file) === historyLockPath(dshHome)) throw failure;
        return originalRead(file, ...args);
      };
      try {
        assert.throws(
          () => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()),
          (error) => /Unable to read drift history lock/.test(error.message)
            && error.message.includes(code)
            && /remove.*manually/i.test(error.message)
            && error.cause === failure,
        );
      } finally {
        fs.readFileSync = originalRead;
      }
      assert.equal(fs.readFileSync(historyLockPath(dshHome), "utf8"), content);
      assert.equal(fs.existsSync(historyPath(dshHome)), false);
      assert.deepEqual(fs.readdirSync(path.dirname(historyPath(dshHome))), ["drift-history.jsonl.lock"]);
    });
  }
});

test("empty and invalid existing locks fail closed and remain for manual recovery", async () => {
  const drift = await loadDriftMonitor();
  for (const content of ["", "not-a-lock\n", "0:owner\n", "-1:owner\n", "12:bad token\n"]) {
    withTempHome((dshHome) => {
      fs.mkdirSync(path.dirname(historyPath(dshHome)), { recursive: true });
      fs.writeFileSync(historyLockPath(dshHome), content);

      assert.throws(
        () => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()),
        (error) => /Invalid drift history lock/.test(error.message)
          && /remove.*manually/i.test(error.message)
          && error.message.includes(historyLockPath(dshHome)),
      );
      assert.equal(fs.readFileSync(historyLockPath(dshHome), "utf8"), content);
      assert.equal(fs.existsSync(historyPath(dshHome)), false);
      assert.deepEqual(fs.readdirSync(path.dirname(historyPath(dshHome))), ["drift-history.jsonl.lock"]);
    });
  }
});

test("live lock owner times out without being evicted solely by age", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    fs.mkdirSync(path.dirname(historyPath(dshHome)), { recursive: true });
    const content = `${process.pid}:live-owner\n`;
    fs.writeFileSync(historyLockPath(dshHome), content);
    const old = new Date(Date.now() - 60000);
    fs.utimesSync(historyLockPath(dshHome), old, old);
    const started = Date.now();

    assert.throws(() => drift.recordDriftSnapshot(dshHome, diagnosticsFixture()), /Timed out waiting for drift history lock/);
    assert.ok(Date.now() - started >= 4500, "live owner must get the full acquisition timeout");
    assert.equal(fs.readFileSync(historyLockPath(dshHome), "utf8"), content);
    assert.equal(fs.existsSync(historyPath(dshHome)), false);
  });
});

test("history writer does not release a replacement lock owned by another token", async () => {
  const drift = await loadDriftMonitor();
  withTempHome((dshHome) => {
    const originalRename = fs.renameSync;
    const replacement = `${process.pid}:replacement-owner\n`;
    fs.renameSync = (...args) => {
      const result = originalRename(...args);
      fs.writeFileSync(historyLockPath(dshHome), replacement);
      return result;
    };
    try {
      drift.recordDriftSnapshot(dshHome, diagnosticsFixture());
    } finally {
      fs.renameSync = originalRename;
    }
    assert.equal(fs.readFileSync(historyLockPath(dshHome), "utf8"), replacement);
    assert.equal(drift.readDriftHistory(dshHome).length, 1);
  });
});

test("failed post-reapply diagnostics record an indeterminate bundle instead of false recovery", async () => {
  const drift = await loadDriftMonitor();
  const { observeSettleDrift } = await import("../lib/index.js");
  await withTempHomeAsync(async (dshHome) => {
    drift.recordDriftSnapshot(dshHome, diagnosticsFixture({ dshHome }));
    const result = await observeSettleDrift({ autoReapplyOnDrift: true }, {
      dshHome,
      diagnostics: diagnosticsFixture({ dshHome, statuses: { 1: "drifted" } }),
      reapply: () => ({ ok: true, applied: 1, failed: 0 }),
      get afterDiagnostics() {
        throw ioError("EIO");
      },
    });

    assert.equal(result.result.ok, true);
    assert.equal(result.reapplied, true);
    const history = drift.readDriftHistory(dshHome);
    assert.deepEqual(history.map((entry) => entry.diff.transition), [
      "initial",
      "applied-to-drifted",
      "drifted-to-unknown",
    ]);
    const after = history.at(-1);
    assert.equal(after.hostId, "host-a");
    assert.equal(after.state, "unknown");
    assert.deepEqual(after.patches, []);
    assert.equal(after.reapplyResult.ok, true);
    assert.notEqual(after.state, "applied");
  });
});

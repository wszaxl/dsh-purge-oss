import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as core from "../lib/core.js";

const coreUrl = new URL("../lib/core.js", import.meta.url).href;

function tempRoot(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeMirror(root) {
  const home = path.join(root, "state");
  const base = path.join(
    home,
    "dsh-purge",
    "snapshots",
    "20260101T000000Z-deadbeef",
    "files",
    "host-0123456789abcdef",
    "node_modules",
    "@deepseek-ai",
  );
  fs.mkdirSync(path.join(base, "dsh-agent-instructions", "lib"), { recursive: true });
  return { home, base };
}

function cleanEnv(overrides) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(path|home|userprofile|dsh_home|dsh_base|dsh_purge_deep_aibase_scan)$/i.test(key)) continue;
    env[key] = value;
  }
  return { ...env, ...overrides };
}

function runProbe(script, env) {
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { env, encoding: "utf8" });
  return JSON.parse(out);
}

test("dsh-purge state paths are recognized without swallowing siblings", () => {
  const root = tempRoot("dsh-aibase-state-");
  try {
    const { home, base } = makeMirror(root);
    const sibling = path.join(home, "dsh-purge-old", "node_modules", "@deepseek-ai");
    fs.mkdirSync(sibling, { recursive: true });

    assert.equal(core.isDshPurgeStatePath(base, home), true);
    assert.equal(core.isDshPurgeStatePath(path.join(home, "dsh-purge"), home), true);
    assert.equal(core.isDshPurgeStatePath(sibling, home), false);
    assert.equal(core.isDshPurgeStatePath(path.join(root, "elsewhere"), home), false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("enumeratePatchAiBases never adopts a snapshot mirror via DSH_BASE", () => {
  const root = tempRoot("dsh-aibase-env-");
  try {
    const { home, base } = makeMirror(root);
    const bases = runProbe(
      `import * as core from ${JSON.stringify(coreUrl)}; process.stdout.write(JSON.stringify(core.enumeratePatchAiBases({ discover: false })));`,
      cleanEnv({ DSH_HOME: home, DSH_BASE: base }),
    );

    assert.ok(Array.isArray(bases));
    assert.equal(
      bases.some((candidate) => core.isDshPurgeStatePath(candidate, home)),
      false,
      `state mirror leaked into hosts: ${bases.join(", ")}`,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("deep host scan never descends into dsh-purge state", () => {
  const root = tempRoot("dsh-aibase-deep-");
  try {
    const { home, base } = makeMirror(root);
    assert.equal(core.isDshPurgeStatePath(base, home), true);

    const result = runProbe(
      `import * as core from ${JSON.stringify(coreUrl)}; process.stdout.write(JSON.stringify({ hit: core.findAiBase() }));`,
      cleanEnv({
        DSH_HOME: home,
        HOME: root,
        USERPROFILE: root,
        LOCALAPPDATA: root,
        ProgramFiles: path.join(root, "pf"),
        "ProgramFiles(x86)": path.join(root, "pf86"),
        DSH_PURGE_DEEP_AIBASE_SCAN: "1",
        PATH: process.platform === "win32" ? "C:\\Windows\\System32" : "/usr/bin:/bin",
      }),
    );

    assert.equal(
      result.hit !== null && core.isDshPurgeStatePath(result.hit, home),
      false,
      `deep scan adopted dsh-purge state as a host: ${result.hit}`,
    );
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
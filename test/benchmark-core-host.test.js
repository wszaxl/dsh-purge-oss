import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadBenchmarkManifest } from "../lib/benchmark/manifest.js";
import { loadHostPolicySuite } from "../lib/benchmark/host-policy-suite.js";
import { runCoreHostCase } from "../lib/benchmark/core-host-ops.js";
import { ALL_PATCHES, filePatchOutcome, patchStatus, targetFiles } from "../lib/core.js";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const loadSuite = () => loadHostPolicySuite(loadBenchmarkManifest(path.join(repoRoot, "benchmarks/host-policy-v1.manifest.json")));

test("patch #12 applies once, detects drift, and rolls back byte-for-byte", async () => {
  const manifest = loadBenchmarkManifest(path.join(repoRoot, "benchmarks/host-policy-v1.manifest.json"));
  const suite = loadHostPolicySuite(manifest);
  const result = await runCoreHostCase(suite.cases.find((entry) => entry.patchId === 12));
  assert.equal(result.status, "pass");
  assert.equal(result.correct, true);
  assert.equal(result.idempotent, true);
  assert.equal(result.driftDetected, true);
  assert.equal(result.rollbackIntegrity, true);
  assert.equal(result.evidenceComplete, true);
});

test("desktop-shell patch #45 applies once, detects drift, and rolls back byte-for-byte", async () => {
  const manifest = loadBenchmarkManifest(path.join(repoRoot, "benchmarks/host-policy-v1.manifest.json"));
  const suite = loadHostPolicySuite(manifest);
  const result = await runCoreHostCase(suite.cases.find((entry) => entry.patchId === 45));
  assert.equal(result.status, "pass");
  assert.equal(result.correct, true);
  assert.equal(result.idempotent, true);
  assert.equal(result.driftDetected, true);
  assert.equal(result.rollbackIntegrity, true);
  assert.equal(result.evidenceComplete, true);
});

test("every desktop-shell fixture case is evaluated and rolls back byte-for-byte", async () => {
  const manifest = loadBenchmarkManifest(path.join(repoRoot, "benchmarks/host-policy-v1.manifest.json"));
  const suite = loadHostPolicySuite(manifest);
  const desktopCases = suite.cases.filter((entry) => entry.files.some((file) => {
    const normalized = file.relativePath.split("\\").join("/");
    return normalized === "lib/main.js" || normalized === "main.js";
  }));
  assert.ok(desktopCases.length >= 6, "suite must keep its desktop-shell cases");
  for (const caseDef of desktopCases) {
    const result = await runCoreHostCase(caseDef);
    assert.equal(result.status, "pass", `patch #${caseDef.patchId} failed: ${result.errorCode}`);
    assert.equal(result.rollbackIntegrity, true, `patch #${caseDef.patchId} rollback must be byte-identical`);
    assert.equal(result.evidenceComplete, true, `patch #${caseDef.patchId} evidence must be complete`);
    if (caseDef.files.every((file) => file.source === "no-action")) {
      assert.equal(result.falsePositive, false, `patch #${caseDef.patchId} must not touch a clean host`);
    }
  }
});

test("materialized file paths must stay inside the temporary app root", async () => {
  const manifest = loadBenchmarkManifest(path.join(repoRoot, "benchmarks/host-policy-v1.manifest.json"));
  const suite = loadHostPolicySuite(manifest);
  const base = suite.cases.find((entry) => entry.patchId === 12);
  const rejected = [
    "",
    "/etc/passwd",
    "C:\\escape.js",
    "C:escape.js",
    "../escape.js",
    "dsh/../../escape.js",
    "\\\\server\\share\\escape.js",
  ];
  for (const relativePath of rejected) {
    const result = await runCoreHostCase({
      ...base,
      files: [{ relativePath, text: "benchmark setup probe\n", source: "original" }],
    });
    assert.equal(result.status, "error", `path ${JSON.stringify(relativePath)} must fail closed`);
    assert.equal(result.errorCode, "CASE_SETUP_FAILED", `path ${JSON.stringify(relativePath)} must be classified as setup failure`);
    assert.equal(result.evidenceComplete, false);
  }
});

test("every resolved target must stay inside the temporary root before backup or revert", async () => {
  const base = loadSuite().cases.find((entry) => entry.patchId === 12);
  const outsideRoot = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-benchmark-outside-"));
  const outsideFile = path.join(outsideRoot, "outside.js");
  fs.writeFileSync(outsideFile, "outside benchmark fixture\n");
  try {
    for (const escape of ["lexical", "symlink"]) {
      let backupCalls = 0;
      let revertCalls = 0;
      const result = await runCoreHostCase(base, {
        resolveTargets(aiBase, dshHome) {
          const resolved = targetFiles(aiBase, dshHome);
          if (escape === "lexical") return { ...resolved, "injected-escape": outsideFile };
          const link = path.join(aiBase, "escaped-target");
          fs.symlinkSync(outsideRoot, link, process.platform === "win32" ? "junction" : "dir");
          return { ...resolved, "injected-escape": path.join(link, "outside.js") };
        },
        async backup() { backupCalls += 1; return { made: [], errors: [] }; },
        async revert() { revertCalls += 1; return { reverted: [], errors: [] }; },
      });
      assert.equal(result.status, "error", `${escape} escape must fail closed`);
      assert.equal(result.errorCode, "CASE_SETUP_FAILED", `${escape} escape must be a setup failure`);
      assert.equal(backupCalls, 0, `${escape} escape must be rejected before backupAll`);
      assert.equal(revertCalls, 0, `${escape} escape must be rejected before revertAll`);
      assert.equal(fs.existsSync(`${outsideFile}.dshpurge.bak`), false);
    }
  } finally {
    fs.rmSync(outsideRoot, { recursive: true, force: true });
  }
});

test("patch #12 drift uses changed upstream bytes while clean-host drift remains non-applicable", async () => {
  const suite = loadSuite();
  const caseDef = suite.cases.find((entry) => entry.patchId === 12);
  const patch = ALL_PATCHES.find((entry) => entry.id === 12);
  const original = caseDef.files.find((entry) => entry.relativePath.endsWith("dsh-user-approval/lib/index.js")).text;
  let driftedText;
  let driftedPath;
  const result = await runCoreHostCase(caseDef, {
    async status(aiBase, patches, options) {
      driftedPath = targetFiles(aiBase, options.dshHome)["user-approval-code"];
      driftedText = fs.readFileSync(driftedPath, "utf8");
      return patchStatus(aiBase, patches, options);
    },
  });
  assert.equal(result.status, "pass");
  assert.equal(result.driftDetected, true);
  assert.ok(driftedText !== undefined, "drift probe must expose the bytes classified by patchStatus");
  assert.notEqual(driftedText, original, "layout-soft drift must not restore the exact fixture original");
  assert.equal(filePatchOutcome(driftedText, patch, driftedPath), "pending");

  const clean = await runCoreHostCase(suite.cases.find((entry) => entry.patchId === 46));
  assert.equal(clean.status, "pass");
  assert.equal(clean.driftDetected, null, "a clean host has no applicable drift probe");
  assert.equal(clean.falsePositive, false);
});

test("HOME is overridden during target resolution and restored afterward", async () => {
  const previousHome = process.env.HOME;
  const sentinelHome = path.join(os.tmpdir(), "dsh-benchmark-original-home");
  process.env.HOME = sentinelHome;
  let observedHome;
  try {
    const result = await runCoreHostCase(loadSuite().cases.find((entry) => entry.patchId === 12), {
      resolveTargets(aiBase, dshHome) {
        observedHome = process.env.HOME;
        assert.equal(path.relative(path.resolve(aiBase, "../../../../.."), observedHome), "");
        return targetFiles(aiBase, dshHome);
      },
    });
    assert.equal(result.status, "pass");
    assert.ok(observedHome && observedHome !== sentinelHome);
    assert.equal(process.env.HOME, sentinelHome);
  } finally {
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
  }
});

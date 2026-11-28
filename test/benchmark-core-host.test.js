import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadBenchmarkManifest } from "../lib/benchmark/manifest.js";
import { loadHostPolicySuite } from "../lib/benchmark/host-policy-suite.js";
import { runCoreHostCase } from "../lib/benchmark/core-host-ops.js";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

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

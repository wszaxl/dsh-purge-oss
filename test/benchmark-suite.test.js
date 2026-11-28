import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ALL_PATCHES } from "../lib/core.js";
import { loadBenchmarkManifest } from "../lib/benchmark/manifest.js";
import { loadHostPolicySuite } from "../lib/benchmark/host-policy-suite.js";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

test("suite contains every patch in stable numeric order", () => {
  const manifest = loadBenchmarkManifest(path.join(repoRoot, "benchmarks/host-policy-v1.manifest.json"));
  const suite = loadHostPolicySuite(manifest);
  assert.equal(suite.caseCount, 86);
  assert.deepEqual(suite.cases.map((entry) => entry.patchId), ALL_PATCHES.map((patch) => patch.id).sort((a, b) => a - b));
  assert.match(suite.suiteDigest, /^[a-f0-9]{64}$/);
  for (const entry of suite.cases) {
    assert.ok(entry.files.length > 0);
    for (const file of entry.files) {
      assert.equal(path.isAbsolute(file.relativePath), false);
      assert.equal(path.win32.isAbsolute(file.relativePath), false);
      assert.ok(!file.relativePath.split(/[\\/]/).includes(".."));
    }
  }
});

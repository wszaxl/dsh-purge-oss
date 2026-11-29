import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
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

function fixtureWithFirstPatchFiles(files) {
  return Object.fromEntries(ALL_PATCHES.map((patch) => [String(patch.id), {
    files: patch.id === ALL_PATCHES[0].id ? files : [{ file: `patch-${patch.id}.txt`, text: patch.id === ALL_PATCHES[0].id ? "" : "fixture", source: "original" }],
  }]));
}

for (const scenario of [
  { name: "drive-relative paths", files: [{ file: "C:outside.txt", text: "", source: "original" }], pattern: /drive-relative/i },
  { name: "duplicate normalized paths", files: [
    { file: "nested/file.txt", text: "one", source: "original" },
    { file: "nested\\file.txt", text: "two", source: "derived" },
  ], pattern: /duplicate.*normalized|normalized.*duplicate/i },
]) {
  test(`suite rejects ${scenario.name}`, () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-benchmark-suite-"));
    try {
      const fixturePath = path.join(root, "fixture.json");
      fs.writeFileSync(fixturePath, JSON.stringify(fixtureWithFirstPatchFiles(scenario.files)));
      assert.throws(() => loadHostPolicySuite({ fixturePath }), scenario.pattern);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
}

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadBenchmarkManifest, stable, verifyBenchmarkManifest } from "../lib/benchmark/manifest.js";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

test("manifest pins the 86-patch fixture and computes a stable digest", () => {
  const manifest = loadBenchmarkManifest(path.join(repoRoot, "benchmarks/host-policy-v1.manifest.json"));
  const fixture = fs.readFileSync(path.join(repoRoot, manifest.fixture));
  assert.equal(manifest.suiteId, "host-policy-v1");
  assert.equal(manifest.suiteVersion, "1.0.0");
  assert.equal(manifest.repetitions, 3);
  assert.equal(manifest.seed, 20261128);
  assert.equal(manifest.fixtureSha256, createHash("sha256").update(fixture).digest("hex"));
  assert.match(manifest.digest, /^[a-f0-9]{64}$/);
});

test("manifest rejects unknown keys and fixture hash drift", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-benchmark-manifest-"));
  try {
    const file = path.join(root, "manifest.json");
    fs.writeFileSync(file, JSON.stringify({ schemaVersion: 1, surprise: true }));
    assert.throws(() => loadBenchmarkManifest(file), /unknown key/i);

    const source = JSON.parse(fs.readFileSync(path.join(repoRoot, "benchmarks/host-policy-v1.manifest.json"), "utf8"));
    source.fixtureSha256 = "0".repeat(64);
    fs.writeFileSync(file, JSON.stringify(source));
    assert.throws(() => loadBenchmarkManifest(file), /fixture.*sha256|hash.*mismatch/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("manifest rejects non-canonical fixture paths, repetitions, and seeds", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-benchmark-manifest-constants-"));
  try {
    const source = JSON.parse(fs.readFileSync(path.join(repoRoot, "benchmarks/host-policy-v1.manifest.json"), "utf8"));
    const file = path.join(root, "manifest.json");
    const scenarios = [
      { name: "fixture path", mutate: (value) => { value.fixture = "test/fixtures/../fixtures/harness-0.2.2-rc5.json"; }, pattern: /canonical fixture/i },
      { name: "repetitions", mutate: (value) => { value.repetitions = 2; }, pattern: /repetitions/i },
      { name: "seed", mutate: (value) => { value.seed = 1; }, pattern: /seed/i },
    ];
    for (const scenario of scenarios) {
      const value = structuredClone(source);
      scenario.mutate(value);
      fs.writeFileSync(file, JSON.stringify(value));
      assert.throws(() => loadBenchmarkManifest(file), scenario.pattern, scenario.name);
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("verifyBenchmarkManifest accepts the canonical manifest and rejects digest drift", () => {
  const manifest = loadBenchmarkManifest(path.join(repoRoot, "benchmarks/host-policy-v1.manifest.json"));
  assert.equal(verifyBenchmarkManifest(manifest), true);
  const drifted = { ...manifest, digest: "0".repeat(64) };
  assert.throws(() => verifyBenchmarkManifest(drifted), /digest changed/i);
});

test("stable serialization is independent of object key order", () => {
  const ordered = { suiteId: "host-policy-v1", nested: { a: [3, { x: 1, y: 2 }], z: 1 }, list: [{ a: 1, b: 2 }] };
  const shuffled = { list: [{ b: 2, a: 1 }], nested: { z: 1, a: [3, { y: 2, x: 1 }] }, suiteId: "host-policy-v1" };
  assert.equal(stable(ordered), stable(shuffled));
  assert.equal(stable(ordered), '{"list":[{"a":1,"b":2}],"nested":{"a":[3,{"x":1,"y":2}],"z":1},"suiteId":"host-policy-v1"}');
  assert.notEqual(stable([1, 2]), stable([2, 1]));
});

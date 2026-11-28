import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadBenchmarkManifest } from "../lib/benchmark/manifest.js";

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
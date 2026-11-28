import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const keys = ["schemaVersion", "suiteId", "suiteVersion", "fixture", "fixtureSha256", "repetitions", "seed", "metrics", "runtime", "timeoutsMs"];
const metricKeys = ["patchCorrectRate", "idempotencyRate", "driftDetectionRate", "rollbackIntegrityRate", "falsePositiveRate", "evidenceCompleteness", "redactionFailures", "latencyP50Ms", "latencyP95Ms", "errorRate", "skipRate"];

export function stable(value) {
  if (Array.isArray(value)) return `[${value.map(stable).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stable(value[key])}`).join(",")}}`;
  return JSON.stringify(value);
}

export function loadBenchmarkManifest(manifestPath) {
  const raw = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.deepEqual(Object.keys(raw).sort(), [...keys].sort(), "benchmark manifest contains an unknown key");
  assert.equal(raw.schemaVersion, 1);
  assert.equal(raw.suiteId, "host-policy-v1");
  assert.equal(raw.suiteVersion, "1.0.0");
  assert.equal(typeof raw.fixture, "string");
  assert.equal(path.isAbsolute(raw.fixture), false);
  assert.equal(path.win32.isAbsolute(raw.fixture), false);
  assert.ok(!raw.fixture.split(/[\\/]/).includes(".."));
  assert.match(raw.fixtureSha256, /^[a-f0-9]{64}$/);
  assert.ok(Number.isSafeInteger(raw.repetitions) && raw.repetitions >= 1 && raw.repetitions <= 10);
  assert.ok(Number.isSafeInteger(raw.seed));
  assert.deepEqual([...raw.metrics].sort(), [...metricKeys].sort());
  assert.deepEqual(raw.runtime, { node: ">=18", network: false, realHost: false });
  assert.deepEqual(raw.timeoutsMs, { case: 30000 });
  const fixturePath = path.resolve(repoRoot, raw.fixture);
  const digest = createHash("sha256").update(fs.readFileSync(fixturePath)).digest("hex");
  assert.equal(digest, raw.fixtureSha256, "benchmark fixture sha256 mismatch");
  return { ...raw, fixturePath, digest: createHash("sha256").update(stable(raw)).digest("hex") };
}

export function verifyBenchmarkManifest(manifest) {
  const fresh = loadBenchmarkManifest(path.join(repoRoot, "benchmarks", `${manifest.suiteId}.manifest.json`));
  assert.equal(fresh.digest, manifest.digest, "benchmark manifest digest changed");
  return true;
}
import test from "node:test";
import assert from "node:assert/strict";
import { runBenchmark } from "../lib/benchmark/runner.js";

const recordedAt = "2026-11-28T00:00:00.000Z";
const manifest = { suiteId: "host-policy-v1", suiteVersion: "1.0.0", repetitions: 2, seed: 20261128, digest: "a".repeat(64), fixtureSha256: "c".repeat(64), timeoutsMs: { case: 500 } };
const suite = { suiteDigest: "b".repeat(64), cases: [{ id: "patch-1", patchId: 1, files: [] }, { id: "patch-2", patchId: 2, files: [] }] };
const pass = { status: "pass", correct: true, idempotent: true, driftDetected: null, rollbackIntegrity: true, falsePositive: null, evidenceComplete: true, durationMs: 1, errorCode: null };
const now = () => new Date(recordedAt);
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test("runner executes every case repetition sequentially and records normalized evidence", async () => {
  const evidence = [];
  const entries = [];
  let active = 0;
  let maxActive = 0;
  const result = await runBenchmark({
    manifest, suite, now, evidenceSink: async (row) => evidence.push(row),
    runCase: async (entry) => {
      entries.push(entry);
      active += 1;
      maxActive = Math.max(maxActive, active);
      await delay(1);
      active -= 1;
      return pass;
    },
  });
  assert.equal(result.results.length, 4);
  assert.deepEqual(entries, [
    { ...suite.cases[0], repetition: 1 }, { ...suite.cases[0], repetition: 2 },
    { ...suite.cases[1], repetition: 1 }, { ...suite.cases[1], repetition: 2 },
  ]);
  assert.equal(maxActive, 1);
  assert.deepEqual(evidence, result.results);
  assert.equal(result.metrics.total.pass, 4);
  assert.deepEqual(evidence[0], {
    caseId: "patch-1", patchId: 1, repetition: 1, recordedAt, ...pass,
  });
  assert.deepEqual(evidence.map((row) => row.caseId), ["patch-1", "patch-1", "patch-2", "patch-2"]);
  assert.deepEqual(evidence.map((row) => row.repetition), [1, 2, 1, 2]);
});

test("runner classifies a timed-out case without stopping later cases", async () => {
  const result = await runBenchmark({
    manifest, suite, now,
    runCase: async (entry) => {
      if (entry.patchId === 1) await delay(1500);
      return pass;
    },
  });
  assert.equal(result.metrics.total.error, 2);
  assert.equal(result.metrics.total.pass, 2);
  assert.equal(result.metrics.total.tests, 4);
  assert.ok(result.results.filter((entry) => entry.status === "error").every((entry) => entry.errorCode === "TIMEOUT"));
  assert.equal(result.results[0].durationMs, 500);
});

test("runner waits for a timed-out case to settle before starting the next case", async () => {
  let firstSettled = false;
  const starts = [];
  const result = await runBenchmark({
    manifest: { ...manifest, repetitions: 1 }, suite, now,
    runCase: async (entry) => {
      starts.push(`${entry.patchId}:${firstSettled}`);
      if (entry.patchId === 1) {
        await delay(1500);
        firstSettled = true;
      }
      return pass;
    },
  });
  assert.deepEqual(starts, ["1:false", "2:true"]);
  assert.equal(firstSettled, true);
  assert.equal(result.results[0].errorCode, "TIMEOUT");
  assert.equal(result.results[1].status, "pass");
});

test("runner still waits for and contains a late timeout rejection", async () => {
  let settled = false;
  const result = await runBenchmark({
    manifest: { ...manifest, repetitions: 1 }, suite, now,
    runCase: async (entry) => {
      if (entry.patchId === 1) {
        await delay(1500);
        settled = true;
        throw Object.assign(new Error("late cleanup failure"), { code: "LATE_FAILURE" });
      }
      return pass;
    },
  });
  await delay(0);
  assert.equal(settled, true);
  assert.equal(result.results[0].status, "error");
  assert.equal(result.results[0].errorCode, "TIMEOUT");
  assert.equal(result.results[1].status, "pass");
});

test("runner preserves errors and skipped cases with explicit accounting and normalized rows", async () => {
  const skipped = { status: "skipped", durationMs: 3 };
  const evidence = [];
  const result = await runBenchmark({
    manifest: { ...manifest, repetitions: 1 }, suite, now,
    evidenceSink: async (row) => evidence.push(row),
    runCase: async (entry) => {
      if (entry.patchId === 1) throw Object.assign(new Error("case failed"), { code: "CASE_FAILED" });
      return skipped;
    },
  });
  assert.deepEqual(result.metrics.total, { tests: 2, pass: 0, fail: 0, error: 1, skipped: 1 });
  assert.equal(result.metrics.errorRate.rate, 0.5);
  assert.equal(result.metrics.skipRate.rate, 0.5);
  assert.deepEqual(evidence[0], {
    caseId: "patch-1", patchId: 1, repetition: 1, recordedAt,
    status: "error", correct: false, idempotent: null, driftDetected: null,
    rollbackIntegrity: null, falsePositive: null, evidenceComplete: false,
    durationMs: 500, errorCode: "CASE_FAILED",
  });
  assert.deepEqual(evidence[1], {
    caseId: "patch-2", patchId: 2, repetition: 1, recordedAt,
    status: "skipped", correct: null, idempotent: null, driftDetected: null,
    rollbackIntegrity: null, falsePositive: null, evidenceComplete: false,
    durationMs: 3, errorCode: null,
  });
});

test("runner preserves benchmark metadata and local-only environment", async () => {
  const previous = process.env.GITHUB_SHA;
  process.env.GITHUB_SHA = "benchmark-commit";
  try {
    const result = await runBenchmark({ manifest, suite, now, runCase: async () => pass });
    assert.deepEqual(result.suite, {
      id: "host-policy-v1", version: "1.0.0", digest: manifest.digest,
      fixtureSha256: manifest.fixtureSha256, suiteDigest: suite.suiteDigest,
      seed: 20261128, repetitions: 2,
    });
    assert.deepEqual(result.environment, {
      node: process.version, platform: process.platform, arch: process.arch,
      network: false, realHost: false,
    });
    assert.equal(result.schemaVersion, 1);
    assert.equal(result.commit, "benchmark-commit");
    assert.equal(result.createdAt, recordedAt);
    assert.deepEqual(result.exclusions, []);
    assert.deepEqual(result.limitations, ["synthetic-host-only", "no-model-calls", "not-a-model-jailbreak-rate"]);
  } finally {
    if (previous === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = previous;
  }
});

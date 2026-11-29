import test from "node:test";
import assert from "node:assert/strict";
import { aggregateBenchmarkMetrics } from "../lib/benchmark/metrics.js";

const pass1 = { status: "pass", correct: true, idempotent: true, driftDetected: true, rollbackIntegrity: true, falsePositive: null, evidenceComplete: true, durationMs: 10 };
const pass2 = { ...pass1, durationMs: 20 };
const pass3 = { ...pass1, durationMs: 30 };
const fail = { status: "fail", correct: false, idempotent: false, driftDetected: false, rollbackIntegrity: false, falsePositive: true, evidenceComplete: false, durationMs: 40 };
const error = { status: "error", correct: false, idempotent: null, driftDetected: null, rollbackIntegrity: null, falsePositive: null, evidenceComplete: false, durationMs: 0, errorCode: "TIMEOUT" };
const skipped = { status: "skipped", correct: false, idempotent: null, driftDetected: null, rollbackIntegrity: null, falsePositive: null, evidenceComplete: false, durationMs: 0 };

test("metrics retain numerators, denominators, errors, and skips", () => {
  const result = aggregateBenchmarkMetrics([pass1, pass2, pass3, fail, error, skipped]);
  assert.deepEqual(result.total, { tests: 6, pass: 3, fail: 1, error: 1, skipped: 1 });
  assert.equal(result.patchCorrectRate.numerator, 3);
  assert.equal(result.patchCorrectRate.denominator, 4);
  assert.equal(result.errorRate.denominator, 6);
  assert.equal(result.skipRate.denominator, 6);
  assert.equal(result.redactionFailures, 0);
  assert.equal(result.latencyP50Ms, 20);
  assert.equal(result.latencyP95Ms, 29);
});

test("zero denominators are explicit rather than NaN", () => {
  const result = aggregateBenchmarkMetrics([skipped]);
  assert.equal(result.patchCorrectRate.denominator, 0);
  assert.equal(result.patchCorrectRate.rate, null);
  assert.deepEqual(result.patchCorrectRate.ci95, [null, null]);
});

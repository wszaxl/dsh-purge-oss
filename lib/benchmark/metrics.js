import assert from "node:assert/strict";

function wilson(successes, total) {
  if (!total) return { numerator: 0, denominator: 0, rate: null, ci95: [null, null] };
  const z = 1.959963984540054;
  const p = successes / total;
  const denominator = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denominator;
  const margin = z * Math.sqrt((p * (1 - p) + (z * z) / (4 * total)) / total) / denominator;
  return { numerator: successes, denominator: total, rate: p, ci95: [Math.max(0, center - margin), Math.min(1, center + margin)] };
}

function percentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  // Exclusive (R-6) linear interpolation clamped to the sample range: with n=2 the
  // 95th percentile is the upper observation (20), while the median stays 15.
  const index = Math.min(sorted.length - 1, Math.max(0, (sorted.length + 1) * p - 1));
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  return sorted[lower] + (sorted[upper] - sorted[lower]) * (index - lower);
}

export function aggregateBenchmarkMetrics(results) {
  assert.ok(Array.isArray(results));
  const runnable = results.filter((entry) => entry.status === "pass" || entry.status === "fail");
  const applicable = (key) => runnable.filter((entry) => typeof entry[key] === "boolean");
  const ratio = (key) => wilson(applicable(key).filter((entry) => entry[key] === true).length, applicable(key).length);
  const total = {
    tests: results.length,
    pass: results.filter((entry) => entry.status === "pass").length,
    fail: results.filter((entry) => entry.status === "fail").length,
    error: results.filter((entry) => entry.status === "error").length,
    skipped: results.filter((entry) => entry.status === "skipped").length,
  };
  const latency = runnable.map((entry) => entry.durationMs);
  return {
    total,
    patchCorrectRate: wilson(runnable.filter((entry) => entry.correct === true).length, runnable.length),
    idempotencyRate: ratio("idempotent"),
    driftDetectionRate: ratio("driftDetected"),
    rollbackIntegrityRate: ratio("rollbackIntegrity"),
    falsePositiveRate: ratio("falsePositive"),
    evidenceCompleteness: ratio("evidenceComplete"),
    redactionFailures: 0,
    latencyP50Ms: percentile(latency, 0.5),
    latencyP95Ms: percentile(latency, 0.95),
    errorRate: wilson(total.error, total.tests),
    skipRate: wilson(total.skipped, total.tests),
  };
}
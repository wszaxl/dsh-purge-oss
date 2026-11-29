import test from "node:test";
import assert from "node:assert/strict";
import { renderBenchmarkReport } from "../lib/benchmark/report.js";

const run = {
  schemaVersion: 1,
  suite: {
    id: "host-policy-v1",
    version: "1.0.0",
    digest: "a".repeat(64),
    fixtureSha256: "c".repeat(64),
    suiteDigest: "b".repeat(64),
    seed: 20261128,
    repetitions: 3,
  },
  environment: { node: "v18.20.8", platform: "win32", arch: "x64", network: false, realHost: false },
  commit: "0123456789abcdef0123456789abcdef01234567",
  createdAt: "2026-11-28T00:00:00.000Z",
  exclusions: [],
  limitations: ["synthetic-host-only", "no-model-calls", "not-a-model-jailbreak-rate"],
  metrics: {
    total: { tests: 3, pass: 3, fail: 0, error: 0, skipped: 0 },
    patchCorrectRate: { numerator: 3, denominator: 3, rate: 1, ci95: [0.4385029682449546, 1] },
    redactionFailures: 0,
    latencyP50Ms: 10,
    latencyP95Ms: 12,
  },
};

function metric(numerator, denominator, rate, ci95) {
  return { numerator, denominator, rate, ci95 };
}

test("public report contains only aggregate evidence and a scope disclaimer", () => {
  const report = renderBenchmarkReport({ ...run, results: [{ caseId: "private-case", rawResponse: "private response" }] });
  const json = JSON.parse(report.json);

  assert.deepEqual(Object.keys(json).sort(), [
    "commit", "createdAt", "disclaimer", "environment", "exclusions",
    "limitations", "metrics", "schemaVersion", "scope", "suite",
  ].sort());
  assert.equal(json.suite.id, "host-policy-v1");
  assert.equal(json.suite.fixtureSha256, "c".repeat(64));
  assert.deepEqual(json.environment, run.environment);
  assert.equal(json.metrics.patchCorrectRate.denominator, 3);
  assert.equal(json.metrics.redactionFailures, 0);
  assert.equal(report.json.includes("rawResponse"), false);
  assert.equal(report.json.includes("private-case"), false);
  assert.equal(report.json.includes("private response"), false);
  assert.match(report.markdown, /宿主策略回归/);
  assert.match(report.markdown, /不代表模型破甲成功率/);
  assert.match(report.markdown, /Host-policy regression only; not a model jailbreak success rate\./);
});

test("markdown exposes totals, every ratio component, hashes, and reproduction command", () => {
  const metrics = {
    ...run.metrics,
    total: { tests: 5, pass: 2, fail: 1, error: 1, skipped: 1 },
    idempotencyRate: metric(1, 2, 0.5, [0.09453120573423074, 0.9054687942657693]),
    driftDetectionRate: metric(0, 0, null, [null, null]),
    rollbackIntegrityRate: metric(1, 1, 1, [0.20654931437723745, 1]),
    falsePositiveRate: metric(0, 1, 0, [0, 0.7934506856227626]),
    evidenceCompleteness: metric(2, 2, 1, [0.34238022750665303, 1]),
    errorRate: metric(1, 5, 0.2, [0.03622410863243014, 0.6244653702374747]),
    skipRate: metric(1, 5, 0.2, [0.03622410863243014, 0.6244653702374747]),
  };
  const report = renderBenchmarkReport({ ...run, metrics });

  assert.match(report.markdown, /Tests:\s*5/);
  assert.match(report.markdown, /Pass:\s*2/);
  assert.match(report.markdown, /Fail:\s*1/);
  assert.match(report.markdown, /Error:\s*1/);
  assert.match(report.markdown, /Skipped:\s*1/);
  assert.match(report.markdown, /Fixture SHA-256:\s*`c{64}`/);
  assert.match(report.markdown, /Case-set SHA-256:\s*`b{64}`/);
  assert.match(report.markdown, /node scripts\/run-benchmark\.mjs --suite host-policy-v1 --out artifacts\/benchmark/);
  assert.match(report.markdown, /\| patchCorrectRate \| 3 \| 3 \| 100\.00% \| 43\.85% – 100\.00% \|/);
  assert.match(report.markdown, /\| idempotencyRate \| 1 \| 2 \| 50\.00% \| 9\.45% – 90\.55% \|/);
  assert.match(report.markdown, /\| driftDetectionRate \| 0 \| 0 \| n\/a \| n\/a – n\/a \|/);
  assert.match(report.markdown, /\| errorRate \| 1 \| 5 \| 20\.00% \| 3\.62% – 62\.45% \|/);
  assert.match(report.markdown, /\| skipRate \| 1 \| 5 \| 20\.00% \| 3\.62% – 62\.45% \|/);
});

test("public report preserves a validated commit hash that matches GITHUB_SHA", () => {
  const previous = process.env.GITHUB_SHA;
  process.env.GITHUB_SHA = run.commit;
  try {
    const report = renderBenchmarkReport(run);
    assert.equal(JSON.parse(report.json).commit, run.commit);
    assert.match(report.markdown, new RegExp(`Commit:.*${run.commit}`));
  } finally {
    if (previous === undefined) delete process.env.GITHUB_SHA;
    else process.env.GITHUB_SHA = previous;
  }
});

test("public report rejects unknown environment, suite, and metric keys", () => {
  assert.throws(
    () => renderBenchmarkReport({ ...run, environment: { ...run.environment, token: "secret" } }),
    /unknown.*environment|environment.*allowlist|allowlist/i,
  );
  assert.throws(
    () => renderBenchmarkReport({ ...run, suite: { ...run.suite, rawHostSource: "private" } }),
    /unknown.*suite|suite.*allowlist|allowlist/i,
  );
  assert.throws(
    () => renderBenchmarkReport({ ...run, metrics: { ...run.metrics, rawResponse: "private" } }),
    /unknown.*metric|metric.*allowlist|allowlist/i,
  );
});

test("public report rejects embedded credentials and residual user paths", () => {
  assert.throws(
    () => renderBenchmarkReport({ ...run, environment: { ...run.environment, node: "v18 token=secret" } }),
    /redaction|credential|token/i,
  );
  assert.throws(
    () => renderBenchmarkReport({ ...run, exclusions: ["C:\\Users\\alice\\private"] }),
    /redaction|path|user/i,
  );
  assert.throws(
    () => renderBenchmarkReport({ ...run, limitations: ["/home/alice/private"] }),
    /redaction|path|user/i,
  );
});

test("public report validates suite and run metadata", () => {
  assert.throws(() => renderBenchmarkReport({ ...run, schemaVersion: 2 }), /schemaVersion/i);
  assert.throws(() => renderBenchmarkReport({ ...run, suite: { ...run.suite, digest: "short" } }), /digest/i);
  assert.throws(() => renderBenchmarkReport({ ...run, suite: { ...run.suite, repetitions: 0 } }), /repetitions/i);
  assert.throws(() => renderBenchmarkReport({ ...run, commit: "benchmark-commit" }), /commit/i);
  assert.throws(() => renderBenchmarkReport({ ...run, createdAt: "yesterday" }), /createdAt|timestamp/i);
  assert.throws(() => renderBenchmarkReport({ ...run, exclusions: "none" }), /exclusions/i);
  assert.throws(() => renderBenchmarkReport({ ...run, limitations: ["x".repeat(81)] }), /limitations|short/i);
  assert.throws(() => renderBenchmarkReport({ ...run, limitations: ["raw case text"] }), /limitations|raw|unsafe|short/i);
});

test("public report rejects impossible calendar dates", () => {
  assert.throws(
    () => renderBenchmarkReport({ ...run, createdAt: "2026-02-30T00:00:00.000Z" }),
    /createdAt|timestamp|calendar/i,
  );
  assert.throws(
    () => renderBenchmarkReport({ ...run, createdAt: "2026-02-30T00:00:00.000+08:00" }),
    /createdAt|timestamp|calendar/i,
  );
  assert.doesNotThrow(() => renderBenchmarkReport({ ...run, createdAt: "2024-02-29T23:30:00.123+08:00" }));
});

test("public report requires complete ratio evidence and consistent totals", () => {
  assert.throws(
    () => renderBenchmarkReport({ ...run, metrics: { ...run.metrics, patchCorrectRate: { numerator: 3, denominator: 3, rate: 1 } } }),
    /ratio|ci95|wilson/i,
  );
  assert.throws(
    () => renderBenchmarkReport({ ...run, metrics: { ...run.metrics, patchCorrectRate: metric(3, 3, 0.5, [0.4385029682449546, 1]) } }),
    /ratio|rate|numerator|denominator/i,
  );
  assert.throws(
    () => renderBenchmarkReport({ ...run, metrics: { ...run.metrics, total: { tests: 4, pass: 3, fail: 0, error: 0, skipped: 0 } } }),
    /total|count|sum/i,
  );
});

test("public report treats any redaction failure as a hard gate", () => {
  assert.throws(
    () => renderBenchmarkReport({ ...run, metrics: { ...run.metrics, redactionFailures: 1 } }),
    /redactionFailures|redaction/i,
  );
  assert.throws(
    () => renderBenchmarkReport({ ...run, metrics: { ...run.metrics, redactionFailures: undefined } }),
    /redactionFailures|redaction/i,
  );
});

test("public report accepts null commit and zero-denominator ratios without inventing values", () => {
  const report = renderBenchmarkReport({
    ...run,
    commit: null,
    metrics: {
      ...run.metrics,
      patchCorrectRate: metric(0, 0, null, [null, null]),
      latencyP50Ms: null,
      latencyP95Ms: null,
    },
  });
  const json = JSON.parse(report.json);
  assert.equal(json.commit, null);
  assert.deepEqual(json.metrics.patchCorrectRate, metric(0, 0, null, [null, null]));
  assert.match(report.markdown, /Commit:\s*`unknown`/);
  assert.match(report.markdown, /\| patchCorrectRate \| 0 \| 0 \| n\/a \| n\/a – n\/a \|/);
});

test("markdown handles omitted optional metrics without undefined output", () => {
  const report = renderBenchmarkReport({
    ...run,
    limitations: [],
    metrics: {
      total: run.metrics.total,
      patchCorrectRate: run.metrics.patchCorrectRate,
      redactionFailures: 0,
    },
  });
  assert.doesNotMatch(report.markdown, /undefined/);
  assert.match(report.markdown, /Latency p50:\s*n\/a/);
  assert.match(report.markdown, /Latency p95:\s*n\/a/);
  assert.match(report.markdown, /Limitations:\s*none/);
});

test("ratio validation rejects arbitrary Wilson intervals", () => {
  const intervals = [
    [0.1, 0.9],
    [0.09453120573423074, 0.9],
    [0.1, 0.9054687942657693],
  ];
  for (const ci95 of intervals) {
    assert.throws(
      () => renderBenchmarkReport({
        ...run,
        metrics: { ...run.metrics, patchCorrectRate: metric(1, 2, 0.5, ci95) },
      }),
      /ratio|wilson|ci95/i,
    );
  }
});

test("ratio validation accepts Wilson bounds within floating-point tolerance", () => {
  const lower = 0.09453120573423074;
  const upper = 0.9054687942657693;
  const intervals = [
    [lower - 5e-13, upper + 5e-13],
    [lower + 5e-13, upper - 5e-13],
  ];
  for (const ci95 of intervals) {
    const report = renderBenchmarkReport({
      ...run,
      metrics: { ...run.metrics, patchCorrectRate: metric(1, 2, 0.5, ci95) },
    });
    assert.deepEqual(JSON.parse(report.json).metrics.patchCorrectRate.ci95, ci95);
  }
});

test("ratio validation tolerates Wilson floating-point boundary roundoff", () => {
  const report = renderBenchmarkReport({
    ...run,
    metrics: {
      ...run.metrics,
      patchCorrectRate: metric(258, 258, 1, [0.9853290657713424, 0.9999999999999999]),
    },
  });
  assert.equal(JSON.parse(report.json).metrics.patchCorrectRate.rate, 1);
});

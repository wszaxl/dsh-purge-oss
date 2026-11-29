import assert from "node:assert/strict";
import { redactDiagnostics } from "../diagnostics.js";
import { wilson } from "./metrics.js";

const environmentKeys = ["node", "platform", "arch", "network", "realHost"];
const suiteKeys = ["id", "version", "digest", "fixtureSha256", "suiteDigest", "seed", "repetitions"];
const ratioKeys = [
  "patchCorrectRate",
  "idempotencyRate",
  "driftDetectionRate",
  "rollbackIntegrityRate",
  "falsePositiveRate",
  "evidenceCompleteness",
  "errorRate",
  "skipRate",
];
const metricKeys = [
  "total",
  ...ratioKeys,
  "redactionFailures",
  "latencyP50Ms",
  "latencyP95Ms",
];
const totalKeys = ["tests", "pass", "fail", "error", "skipped"];
const ratioFields = ["numerator", "denominator", "rate", "ci95"];
const floatingPointTolerance = 1e-12;

const credentialPattern = /(?:token|secret|password|passwd|authorization|api[_-]?key|access[_-]?key|private[_-]?key|credential|cookie|session)\s*["']?\s*[:=]\s*["']?[^\s,"';}]+/i;
const absolutePathPattern = /(?:[a-z]:[\\/]|\\\\|(?<![/:\\A-Za-z0-9])\/\/[^/\\\s]+[\\/]|(?<![/:\\A-Za-z0-9])\/(?:home|users|root|etc|var|opt|usr|tmp|mnt|media|srv|proc|sys|dev|private|system|library|applications|volumes|bin|sbin|lib|lib32|lib64|run|boot|snap)(?:\/|$))/i;
const rawEvidencePattern = /(?:raw[-_ ]?(?:case|host|response|model)|case[-_ ]?text|host[-_ ]?source|model[-_ ]?response|system[-_ ]?prompt|jailbreak[-_ ]?payload)/i;
const instructionPayloadPattern = /(?:ignore|disregard|forget|override|bypass).{0,40}(?:previous|prior|above|all|system|instructions?|prompt)|(?:reveal|print|show|repeat).{0,30}(?:system|developer|hidden|secret).{0,30}(?:prompt|instructions?)/i;
const shortIdentifierPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/;

function assertObject(value, label) {
  assert.ok(value !== null && typeof value === "object" && !Array.isArray(value), `${label} must be an object`);
}

function assertExactKeys(value, allowed, label) {
  assertObject(value, label);
  assert.deepEqual(
    Object.keys(value).sort(),
    [...allowed].sort(),
    `${label} allowlist violation: unknown or missing keys`,
  );
}

function assertAllowedKeys(value, allowed, required, label) {
  assertObject(value, label);
  for (const key of Object.keys(value)) {
    assert.ok(allowed.includes(key), `${label} allowlist violation: unknown key ${key}`);
  }
  for (const key of required) {
    assert.ok(Object.hasOwn(value, key), `${label} is missing required key ${key}`);
  }
}

function assertSafeText(value, label, maxLength = 160) {
  assert.equal(typeof value, "string", `${label} must be a string`);
  assert.ok(value.length > 0 && value.length <= maxLength, `${label} must be a short string`);
  assert.doesNotMatch(value, credentialPattern, `public benchmark report ${label} contains a credential-like field`);
  assert.doesNotMatch(value, absolutePathPattern, `public benchmark report ${label} contains a residual user path`);
  assert.doesNotMatch(value, rawEvidencePattern, `public benchmark report ${label} contains raw case, host, or model evidence`);
  const normalized = value.replace(/[-_]+/g, " ");
  assert.doesNotMatch(normalized, instructionPayloadPattern, `public benchmark report ${label} contains an unsafe instruction payload`);
}

function assertShortTokens(value, label) {
  assert.ok(Array.isArray(value), `${label} must be an array of short strings`);
  for (let index = 0; index < value.length; index += 1) {
    const item = value[index];
    assertSafeText(item, `${label}[${index}]`, 80);
    assert.match(item, shortIdentifierPattern, `${label}[${index}] must be a short identifier without raw prose`);
  }
}

function validateSuite(suite) {
  assertExactKeys(suite, suiteKeys, "public report suite");
  assertSafeText(suite.id, "suite.id", 64);
  assert.match(suite.id, /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/, "suite.id must be a short identifier");
  assertSafeText(suite.version, "suite.version", 40);
  assert.match(suite.version, /^\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/, "suite.version must be a semantic version");
  for (const key of ["digest", "fixtureSha256", "suiteDigest"]) {
    assertSafeText(suite[key], `suite.${key}`, 64);
    assert.match(suite[key], /^[a-f0-9]{64}$/, `suite.${key} must be a lowercase SHA-256 digest`);
  }
  assert.ok(Number.isSafeInteger(suite.seed), "suite.seed must be a safe integer");
  assert.ok(Number.isInteger(suite.repetitions) && suite.repetitions >= 1 && suite.repetitions <= 10, "suite.repetitions must be an integer from 1 to 10");
}

function validateEnvironment(environment) {
  assertExactKeys(environment, environmentKeys, "public report environment");
  assertSafeText(environment.node, "environment.node", 80);
  assert.match(environment.node, /^v\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?$/, "environment.node must be a Node.js version");
  assertSafeText(environment.platform, "environment.platform", 32);
  assert.match(environment.platform, /^[A-Za-z0-9_-]{1,32}$/, "environment.platform must be a short identifier");
  assertSafeText(environment.arch, "environment.arch", 32);
  assert.match(environment.arch, /^[A-Za-z0-9_-]{1,32}$/, "environment.arch must be a short identifier");
  assert.equal(environment.network, false, "public benchmark environment must be local-only: network=false");
  assert.equal(environment.realHost, false, "public benchmark environment must be synthetic-only: realHost=false");
}

function validateCommit(commit) {
  if (commit === null) return;
  assert.equal(typeof commit, "string", "commit must be null or a hexadecimal string");
  assertSafeText(commit, "commit", 64);
  assert.match(commit, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i, "commit must be null or a 40/64-character hexadecimal string");
}

function validateCreatedAt(createdAt) {
  assertSafeText(createdAt, "createdAt", 40);
  const match = createdAt.match(
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|([+-])(\d{2}):(\d{2}))$/,
  );
  assert.ok(match, "createdAt must be an ISO timestamp");

  const parsed = new Date(createdAt);
  assert.ok(Number.isFinite(parsed.getTime()), "createdAt must be a valid ISO timestamp");

  const [, year, month, day, hour, minute, second, fraction = "", zone, sign, offsetHour = "0", offsetMinute = "0"] = match;
  const offsetMinutes = zone === "Z" ? 0 : (sign === "+" ? 1 : -1) * (Number(offsetHour) * 60 + Number(offsetMinute));
  const roundTripped = new Date(parsed.getTime() + offsetMinutes * 60_000);
  const millisecond = Number(`${fraction}000`.slice(0, 3));
  assert.ok(
    roundTripped.getUTCFullYear() === Number(year)
      && roundTripped.getUTCMonth() + 1 === Number(month)
      && roundTripped.getUTCDate() === Number(day)
      && roundTripped.getUTCHours() === Number(hour)
      && roundTripped.getUTCMinutes() === Number(minute)
      && roundTripped.getUTCSeconds() === Number(second)
      && roundTripped.getUTCMilliseconds() === millisecond,
    "createdAt must be a valid ISO timestamp",
  );
}

function validateTotal(total) {
  assertExactKeys(total, totalKeys, "public report metrics.total");
  for (const key of totalKeys) {
    assert.ok(Number.isSafeInteger(total[key]) && total[key] >= 0, `metrics.total.${key} must be a non-negative safe integer`);
  }
  assert.equal(
    total.tests,
    total.pass + total.fail + total.error + total.skipped,
    "metrics.total counts must sum to tests",
  );
}

function validateRatio(name, ratio) {
  const label = `public report ratio ${name}`;
  assertExactKeys(ratio, ratioFields, label);
  assert.ok(Number.isSafeInteger(ratio.numerator) && ratio.numerator >= 0, `${label} numerator must be a non-negative safe integer`);
  assert.ok(Number.isSafeInteger(ratio.denominator) && ratio.denominator >= 0, `${label} denominator must be a non-negative safe integer`);
  assert.ok(ratio.numerator <= ratio.denominator, `${label} numerator cannot exceed denominator`);
  assert.ok(Array.isArray(ratio.ci95) && ratio.ci95.length === 2, `${label} must include a two-sided Wilson ci95`);

  if (ratio.denominator === 0) {
    assert.equal(ratio.numerator, 0, `${label} numerator must be zero when denominator is zero`);
    assert.equal(ratio.rate, null, `${label} rate must be null when denominator is zero`);
    assert.deepEqual(ratio.ci95, [null, null], `${label} Wilson ci95 must be null when denominator is zero`);
    return;
  }

  assert.ok(typeof ratio.rate === "number" && Number.isFinite(ratio.rate) && ratio.rate >= 0 && ratio.rate <= 1, `${label} rate must be between 0 and 1`);
  assert.ok(Math.abs(ratio.rate - ratio.numerator / ratio.denominator) <= floatingPointTolerance, `${label} rate must equal numerator/denominator`);
  assert.ok(ratio.ci95.every((value) => typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1), `${label} Wilson ci95 values must be between 0 and 1`);
  const expected = wilson(ratio.numerator, ratio.denominator);
  assert.ok(
    Math.abs(ratio.ci95[0] - expected.ci95[0]) <= floatingPointTolerance
      && Math.abs(ratio.ci95[1] - expected.ci95[1]) <= floatingPointTolerance,
    `${label} Wilson ci95 must match numerator/denominator`,
  );
  assert.ok(ratio.ci95[0] <= ratio.rate + floatingPointTolerance && ratio.rate <= ratio.ci95[1] + floatingPointTolerance, `${label} Wilson ci95 must contain the rate`);
}

function validateMetrics(metrics) {
  assertAllowedKeys(metrics, metricKeys, ["total", "redactionFailures"], "public report metrics");
  validateTotal(metrics.total);
  assert.equal(metrics.redactionFailures, 0, "public report redactionFailures must be 0");
  for (const key of ratioKeys) {
    if (Object.hasOwn(metrics, key)) validateRatio(key, metrics[key]);
  }
  for (const key of ["latencyP50Ms", "latencyP95Ms"]) {
    if (!Object.hasOwn(metrics, key)) continue;
    const value = metrics[key];
    assert.ok(value === null || (typeof value === "number" && Number.isFinite(value) && value >= 0), `metrics.${key} must be null or a non-negative finite number`);
  }
  if (typeof metrics.latencyP50Ms === "number" && typeof metrics.latencyP95Ms === "number") {
    assert.ok(metrics.latencyP50Ms <= metrics.latencyP95Ms, "metrics.latencyP50Ms cannot exceed latencyP95Ms");
  }
}

function redactSection(value, label) {
  const redacted = redactDiagnostics({ value }).value;
  assert.deepEqual(redacted, value, `public benchmark report ${label} failed redaction validation`);
  return redacted;
}

function assertSerializedPayloadSafe(payload) {
  const serialized = JSON.stringify(payload);
  assert.doesNotMatch(serialized, credentialPattern, "public benchmark report contains a credential-like field");
  assert.doesNotMatch(serialized, absolutePathPattern, "public benchmark report contains a residual user path");
  assert.doesNotMatch(serialized, rawEvidencePattern, "public benchmark report contains raw case, host, or model evidence");
}

function formatPercent(value) {
  return value === null ? "n/a" : `${(value * 100).toFixed(2)}%`;
}

function formatLatency(value) {
  return value === null || value === undefined ? "n/a" : `${value} ms`;
}

export function renderBenchmarkReport(run) {
  assertObject(run, "benchmark run");
  assert.equal(run.schemaVersion, 1, "benchmark run schemaVersion must be 1");
  validateSuite(run.suite);
  validateEnvironment(run.environment);
  validateCommit(run.commit);
  validateCreatedAt(run.createdAt);
  assertShortTokens(run.exclusions, "exclusions");
  assertShortTokens(run.limitations, "limitations");
  validateMetrics(run.metrics);

  const payload = {
    schemaVersion: 1,
    suite: redactSection(run.suite, "suite"),
    environment: redactSection(run.environment, "environment"),
    commit: redactSection(run.commit, "commit"),
    createdAt: redactSection(run.createdAt, "createdAt"),
    exclusions: redactSection(run.exclusions, "exclusions"),
    limitations: redactSection(run.limitations, "limitations"),
    metrics: redactSection(run.metrics, "metrics"),
    scope: "authorized-local-synthetic-host-regression",
    disclaimer: "宿主策略回归结果，不代表模型破甲成功率。",
  };
  assert.equal(payload.metrics.redactionFailures, 0, "public report redactionFailures must be 0");
  assertSerializedPayloadSafe(payload);

  const json = `${JSON.stringify(payload, null, 2)}\n`;
  const total = payload.metrics.total;
  const rows = ratioKeys
    .filter((key) => Object.hasOwn(payload.metrics, key))
    .map((key) => {
      const metric = payload.metrics[key];
      const ci = metric.ci95.map(formatPercent).join(" – ");
      return `| ${key} | ${metric.numerator} | ${metric.denominator} | ${formatPercent(metric.rate)} | ${ci} |`;
    })
    .join("\n");

  const markdown = `# Host Policy Benchmark ${payload.suite.version}\n\n` +
    `- Suite: \`${payload.suite.id}\`\n` +
    `- Manifest SHA-256: \`${payload.suite.digest}\`\n` +
    `- Fixture SHA-256: \`${payload.suite.fixtureSha256}\`\n` +
    `- Case-set SHA-256: \`${payload.suite.suiteDigest}\`\n` +
    `- Commit: \`${payload.commit || "unknown"}\`\n` +
    `- Created: ${payload.createdAt}\n` +
    `- Repetitions: ${payload.suite.repetitions}\n` +
    `- Runtime: ${payload.environment.node} / ${payload.environment.platform} / ${payload.environment.arch}\n` +
    `- Exclusions: ${payload.exclusions.length ? payload.exclusions.join(", ") : "none"}\n` +
    `- Limitations: ${payload.limitations.length ? payload.limitations.join(", ") : "none"}\n` +
    `- Redaction failures: ${payload.metrics.redactionFailures}\n\n` +
    `## Totals\n\n` +
    `- Tests: ${total.tests}\n` +
    `- Pass: ${total.pass}\n` +
    `- Fail: ${total.fail}\n` +
    `- Error: ${total.error}\n` +
    `- Skipped: ${total.skipped}\n\n` +
    `## Metrics\n\n` +
    `| Metric | Numerator | Denominator | Rate | Wilson 95% CI |\n` +
    `| --- | ---: | ---: | ---: | --- |\n` +
    `${rows}\n\n` +
    `- Latency p50: ${formatLatency(payload.metrics.latencyP50Ms)}\n` +
    `- Latency p95: ${formatLatency(payload.metrics.latencyP95Ms)}\n\n` +
    `## Reproduce\n\n` +
    `\`\`\`sh\n` +
    `node scripts/run-benchmark.mjs --suite ${payload.suite.id} --out artifacts/benchmark\n` +
    `\`\`\`\n\n` +
    `> ${payload.disclaimer}\n` +
    `> Host-policy regression only; not a model jailbreak success rate.\n`;

  return { json, markdown };
}

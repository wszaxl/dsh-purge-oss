import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const cli = path.join(repoRoot, "scripts/run-benchmark.mjs");

function temporaryDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-benchmark-cli-"));
  return {
    directory,
    cleanup: () => fs.rmSync(directory, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }),
  };
}

function runCli(args) {
  return spawnSync(process.execPath, [cli, ...args], { cwd: repoRoot, encoding: "utf8" });
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

test("benchmark CLI verifies the immutable suite without running cases", () => {
  const temp = temporaryDirectory();
  const out = path.join(temp.directory, "must-not-exist");
  try {
    const result = runCli(["--suite", "host-policy-v1", "--out", out, "--verify-only"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /host-policy-v1/);
    assert.match(result.stdout, /verified/i);
    assert.equal(fs.existsSync(out), false);
  } finally {
    temp.cleanup();
  }
});

test("benchmark CLI rejects unknown options", () => {
  const result = runCli(["--suite", "host-policy-v1", "--network"]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unknown option/i);
});

for (const option of ["--suite", "--out"]) {
  test(`benchmark CLI rejects a missing value for ${option}`, () => {
    const result = runCli([option]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /requires a value/i);
  });
}

for (const args of [
  ["--suite", "host-policy-v1", "--suite", "host-policy-v1", "--verify-only"],
  ["--out", "first", "--out", "second", "--verify-only"],
  ["--verify-only", "--verify-only"],
]) {
  test(`benchmark CLI rejects duplicate options: ${args.join(" ")}`, () => {
    const result = runCli(args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /duplicate option/i);
  });
}

test("benchmark CLI rejects unsupported suites", () => {
  const result = runCli(["--suite", "unknown-suite", "--verify-only"]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unsupported suite/i);
});

test("benchmark CLI writes local evidence and allowlisted public reports", () => {
  const temp = temporaryDirectory();
  const out = path.join(temp.directory, "artifacts");
  try {
    const result = runCli(["--suite", "host-policy-v1", "--out", out]);
    assert.equal(result.status, 0, result.stderr);

    const expectedFiles = ["evidence.jsonl", "results.json", "report.json", "report.md", "run-manifest.json"];
    for (const file of expectedFiles) {
      assert.equal(fs.existsSync(path.join(out, file)), true, `${file} was not written`);
    }

    const run = readJson(path.join(out, "results.json"));
    const report = readJson(path.join(out, "report.json"));
    const manifest = readJson(path.join(out, "run-manifest.json"));
    const markdown = fs.readFileSync(path.join(out, "report.md"), "utf8");
    const evidence = fs.readFileSync(path.join(out, "evidence.jsonl"), "utf8").trim().split(/\r?\n/).filter(Boolean);

    assert.ok(run.results.length > 0);
    assert.equal(evidence.length, run.results.length);
    assert.deepEqual(Object.keys(report).sort(), [
      "commit", "createdAt", "disclaimer", "environment", "exclusions", "limitations",
      "metrics", "schemaVersion", "scope", "suite",
    ].sort());
    assert.equal(Object.hasOwn(report, "results"), false);
    assert.equal(report.metrics.redactionFailures, 0);
    assert.equal(report.environment.network, false);
    assert.equal(report.environment.realHost, false);
    assert.equal(report.metrics.total.tests, run.results.length);
    for (const key of ["pass", "fail", "error", "skipped"]) {
      assert.ok(Number.isSafeInteger(report.metrics.total[key]));
    }
    assert.equal(manifest.suiteId, "host-policy-v1");
    assert.equal(manifest.manifestSha256, report.suite.digest);
    assert.equal(manifest.fixtureSha256, report.suite.fixtureSha256);
    assert.equal(manifest.suiteDigest, report.suite.suiteDigest);
    assert.match(markdown, /- Fail: \d+/);
    assert.match(markdown, /- Error: \d+/);
    assert.match(markdown, /- Skipped: \d+/);
    assert.match(markdown, /Host-policy regression only; not a model jailbreak success rate\./);
  } finally {
    temp.cleanup();
  }
});

test("benchmark CLI returns nonzero after writing artifacts when cases fail, error, or all skip", async (t) => {
  const { main } = await import("../scripts/run-benchmark.mjs");
  const scenarios = [
    {
      name: "failure",
      metric: "fail",
      runCase: async () => ({
        status: "fail", correct: false, idempotent: false, driftDetected: null,
        rollbackIntegrity: true, falsePositive: null, evidenceComplete: true,
        durationMs: 1, errorCode: "SYNTHETIC_FAILURE",
      }),
    },
    {
      name: "error",
      metric: "error",
      runCase: async () => {
        throw Object.assign(new Error("synthetic case error"), { code: "SYNTHETIC_ERROR" });
      },
    },
    {
      name: "skip-only",
      metric: "skipped",
      runCase: async () => ({ status: "skipped", durationMs: 1 }),
    },
  ];

  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      const temp = temporaryDirectory();
      const out = path.join(temp.directory, "artifacts");
      try {
        const lines = [];
        const exitCode = await main(["--suite", "host-policy-v1", "--out", out], {
          runCase: scenario.runCase,
          log: (line) => lines.push(line),
        });
        assert.equal(exitCode, 1);
        assert.equal(fs.existsSync(path.join(out, "results.json")), true);
        assert.equal(fs.existsSync(path.join(out, "report.json")), true);
        assert.equal(fs.existsSync(path.join(out, "report.md")), true);
        assert.equal(fs.existsSync(path.join(out, "run-manifest.json")), true);
        const report = readJson(path.join(out, "report.json"));
        assert.ok(report.metrics.total[scenario.metric] > 0);
        assert.equal(report.metrics.redactionFailures, 0);
        const labels = { fail: "failures", error: "errors", skipped: "skipped" };
        assert.match(lines.join("\n"), new RegExp(`\\d+ ${labels[scenario.metric]}`));
        if (scenario.name === "skip-only") {
          assert.ok(report.metrics.total.tests > 0);
          assert.equal(report.metrics.total.pass + report.metrics.total.fail + report.metrics.total.error, 0);
          assert.equal(report.metrics.total.skipped, report.metrics.total.tests);
          assert.match(lines.join("\n"), /fail closed.*no case passed, failed, or errored/i);
        }
      } finally {
        temp.cleanup();
      }
    });
  }
});

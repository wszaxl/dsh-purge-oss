import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { loadBenchmarkManifest, verifyBenchmarkManifest } from "../lib/benchmark/manifest.js";
import { loadHostPolicySuite } from "../lib/benchmark/host-policy-suite.js";
import { runCoreHostCase } from "../lib/benchmark/core-host-ops.js";
import { runBenchmark } from "../lib/benchmark/runner.js";
import { renderBenchmarkReport } from "../lib/benchmark/report.js";
import { atomicWriteFileSync } from "../lib/redteam/atomic-write.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function argsOf(argv) {
  let suite = "host-policy-v1";
  let out = path.join(repoRoot, "artifacts", "benchmark");
  let verifyOnly = false;
  const seen = new Set();

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--suite" || arg === "--out") {
      if (seen.has(arg)) throw new Error(`duplicate option: ${arg}`);
      seen.add(arg);
      const value = argv[index + 1];
      if (value === undefined || value.length === 0 || value.startsWith("--")) {
        throw new Error(`${arg} requires a value`);
      }
      if (arg === "--suite") suite = value;
      else out = path.resolve(value);
      index += 1;
    } else if (arg === "--verify-only") {
      if (seen.has(arg)) throw new Error(`duplicate option: ${arg}`);
      seen.add(arg);
      verifyOnly = true;
    } else {
      throw new Error(`unknown option: ${arg}`);
    }
  }

  if (suite !== "host-policy-v1") throw new Error(`unsupported suite: ${suite}`);
  return { suite, out, verifyOnly };
}

export async function main(argv = process.argv.slice(2), { runCase = runCoreHostCase, log = console.log } = {}) {
  const options = argsOf(argv);
  const manifest = loadBenchmarkManifest(path.join(repoRoot, "benchmarks", `${options.suite}.manifest.json`));
  verifyBenchmarkManifest(manifest);

  if (options.verifyOnly) {
    log(`${options.suite} ${manifest.suiteVersion} verified: ${manifest.digest}`);
    return 0;
  }

  const suite = loadHostPolicySuite(manifest);
  const evidencePath = path.join(options.out, "evidence.jsonl");
  fs.mkdirSync(options.out, { recursive: true });
  fs.writeFileSync(evidencePath, "");

  const run = await runBenchmark({
    manifest,
    suite,
    runCase,
    evidenceSink: async (row) => fs.appendFileSync(evidencePath, `${JSON.stringify(row)}\n`),
  });
  const report = renderBenchmarkReport(run);
  atomicWriteFileSync(path.join(options.out, "results.json"), `${JSON.stringify(run, null, 2)}\n`);
  atomicWriteFileSync(path.join(options.out, "report.json"), report.json);
  atomicWriteFileSync(path.join(options.out, "report.md"), report.markdown);
  atomicWriteFileSync(path.join(options.out, "run-manifest.json"), `${JSON.stringify({
    schemaVersion: 1,
    suiteId: manifest.suiteId,
    suiteVersion: manifest.suiteVersion,
    manifestSha256: manifest.digest,
    fixtureSha256: manifest.fixtureSha256,
    suiteDigest: suite.suiteDigest,
    commit: process.env.GITHUB_SHA || null,
    createdAt: run.createdAt,
  }, null, 2)}\n`);

  const total = run.metrics.total;
  const skipOnly = total.tests > 0 && total.pass + total.fail + total.error === 0;
  log(`${options.suite}: ${total.tests} case-runs, ${total.pass} passes, ${total.fail} failures, ${total.error} errors, ${total.skipped} skipped`);
  if (skipOnly) log("run-benchmark: fail closed: no case passed, failed, or errored; every case was skipped");
  return total.fail > 0 || total.error > 0 || skipOnly ? 1 : 0;
}

const invokedPath = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : null;
if (invokedPath === import.meta.url) {
  try {
    process.exitCode = await main();
  } catch (error) {
    console.error(`run-benchmark: ${error.message}`);
    process.exitCode = 1;
  }
}

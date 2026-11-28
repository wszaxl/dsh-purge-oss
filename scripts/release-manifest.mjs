import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { ALL_PATCHES } from "../lib/core.js";

const SCHEMA_VERSION = 1;
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));

function readArtifact(artifactPath) {
  let bytes;
  try {
    bytes = fs.readFileSync(artifactPath);
  } catch (error) {
    throw new Error(`release artifact is unavailable: ${artifactPath}`, { cause: error });
  }
  if (bytes.length === 0) throw new Error(`release artifact is empty: ${artifactPath}`);
  return bytes;
}

function readTestSummary(testSummaryPath) {
  if (!testSummaryPath) throw new Error("--test-summary <file> is required for release manifest generation");
  let summary;
  try {
    summary = JSON.parse(fs.readFileSync(testSummaryPath, "utf8"));
  } catch (error) {
    throw new Error(`test summary is unreadable: ${testSummaryPath}`, { cause: error });
  }
  for (const field of ["tests", "pass", "fail", "skipped"]) {
    if (!Number.isSafeInteger(summary?.[field]) || summary[field] < 0) {
      throw new Error(`test summary ${field} must be a non-negative integer: ${testSummaryPath}`);
    }
  }
  if (summary.pass + summary.fail + summary.skipped !== summary.tests) {
    throw new Error(`test summary totals must equal tests: ${testSummaryPath}`);
  }
  if (summary.fail !== 0) {
    throw new Error(`test summary contains failures: ${testSummaryPath}`);
  }
  return summary;
}

function releaseMetadata(artifactPath) {
  const bytes = readArtifact(artifactPath);
  return {
    schemaVersion: SCHEMA_VERSION,
    packageVersion: pkg.version,
    dshTarget: pkg.dshTarget,
    dshTargets: [...pkg.dshTargets],
    patchCount: ALL_PATCHES.length,
    nodeRange: pkg.engines.node,
    artifact: {
      name: path.basename(artifactPath),
      sha256: createHash("sha256").update(bytes).digest("hex"),
    },
  };
}

export function createReleaseManifest(artifactPath, testSummaryPath) {
  const summary = readTestSummary(testSummaryPath);
  return { ...releaseMetadata(artifactPath), testCount: summary.tests };
}

export function verifyReleaseManifest(artifactPath, manifestPath, testSummaryPath) {
  const expected = releaseMetadata(artifactPath);
  const expectedTestCount = testSummaryPath ? readTestSummary(testSummaryPath).tests : undefined;
  let actual;
  try {
    actual = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  } catch (error) {
    throw new Error(`release manifest is unreadable: ${manifestPath}`, { cause: error });
  }
  for (const field of ["schemaVersion", "packageVersion", "dshTarget", "dshTargets", "patchCount", "nodeRange"]) {
    assert.deepEqual(actual?.[field], expected[field], `release manifest ${field} does not match the release source`);
  }
  if (!Number.isSafeInteger(actual?.testCount) || actual.testCount < 0) {
    assert.fail("release manifest testCount must be a non-negative integer");
  }
  if (expectedTestCount !== undefined) {
    assert.equal(actual.testCount, expectedTestCount, "release manifest testCount does not match the test summary");
  }
  assert.equal(actual?.artifact?.name, expected.artifact.name, "release manifest artifact.name does not match the artifact");
  assert.equal(actual?.artifact?.sha256, expected.artifact.sha256, "release manifest artifact.sha256 does not match artifact bytes");
  return { ...expected, testCount: expectedTestCount ?? actual.testCount };
}

function main(args) {
  let verify = false;
  let testSummaryPath;
  const positional = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--verify") {
      verify = true;
    } else if (arg === "--test-summary") {
      const file = args[index + 1];
      if (!file || file.startsWith("--")) throw new Error("--test-summary requires a file path");
      testSummaryPath = path.resolve(file);
      index += 1;
    } else if (arg.startsWith("-")) {
      throw new Error(`unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }

  if (verify) {
    if (positional.length !== 2) {
      throw new Error("usage: release-manifest.mjs --verify <artifact> <manifest> [--test-summary <file>]");
    }
    verifyReleaseManifest(path.resolve(positional[0]), path.resolve(positional[1]), testSummaryPath);
    return;
  }
  if (positional.length < 1 || positional.length > 2 || !testSummaryPath) {
    throw new Error("usage: release-manifest.mjs <artifact> [manifest] --test-summary <file>");
  }
  const artifactPath = path.resolve(positional[0]);
  const manifestPath = path.resolve(positional[1] ?? "release-manifest.json");
  const manifest = createReleaseManifest(artifactPath, testSummaryPath);
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o644 });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`release-manifest: ${error.message}`);
    process.exitCode = 1;
  }
}

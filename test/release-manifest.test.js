import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ALL_PATCHES } from "../lib/core.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const script = path.join(repoRoot, "scripts", "release-manifest.mjs");
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));

function makeArtifact() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-manifest-"));
  const artifact = path.join(root, `dsh-purge-${pkg.version}.zip`);
  const manifest = path.join(root, `dsh-purge-${pkg.version}.manifest.json`);
  const summary = path.join(root, "test-summary.json");
  const bytes = Buffer.from("PK\x03\x04controlled release artifact\n");
  fs.writeFileSync(artifact, bytes);
  fs.writeFileSync(summary, `${JSON.stringify({ tests: 3, pass: 2, fail: 0, skipped: 1 })}\n`);
  return { root, artifact, manifest, summary, bytes, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

function run(args, cwd = repoRoot) {
  return spawnSync(process.execPath, [script, ...args], { cwd, encoding: "utf8" });
}

function generate(host, manifest = host.manifest) {
  return run([host.artifact, manifest, "--test-summary", host.summary], host.root);
}

test("release manifest records current package, catalog, Node range, test count, artifact name, and sha256", () => {
  const host = makeArtifact();
  try {
    const result = generate(host);
    assert.equal(result.status, 0, result.stderr);
    const manifest = JSON.parse(fs.readFileSync(host.manifest, "utf8"));
    assert.deepEqual(manifest, {
      schemaVersion: 1,
      packageVersion: pkg.version,
      dshTarget: pkg.dshTarget,
      dshTargets: pkg.dshTargets,
      patchCount: ALL_PATCHES.length,
      nodeRange: pkg.engines.node,
      testCount: 3,
      artifact: {
        name: path.basename(host.artifact),
        sha256: createHash("sha256").update(host.bytes).digest("hex"),
      },
    });
    assert.equal(manifest.patchCount, 86);
  } finally {
    host.cleanup();
  }
});

test("release manifest defaults to release-manifest.json in the working directory", () => {
  const host = makeArtifact();
  try {
    const result = generate(host, "release-manifest.json");
    assert.equal(result.status, 0, result.stderr);
    const output = path.join(host.root, "release-manifest.json");
    assert.equal(JSON.parse(fs.readFileSync(output, "utf8")).testCount, 3);
    assert.equal(fs.existsSync(host.manifest), false);
  } finally {
    host.cleanup();
  }
});

test("release manifest generation requires a readable test summary", () => {
  const host = makeArtifact();
  try {
    fs.unlinkSync(host.summary);
    const result = run([host.artifact, host.manifest]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /test summary|test-summary/i);
    assert.equal(fs.existsSync(host.manifest), false);
  } finally {
    host.cleanup();
  }
});

test("release manifest verification rejects stale package metadata", () => {
  const host = makeArtifact();
  try {
    assert.equal(generate(host).status, 0);
    const manifest = JSON.parse(fs.readFileSync(host.manifest, "utf8"));
    manifest.packageVersion = "0.0.0-stale";
    fs.writeFileSync(host.manifest, JSON.stringify(manifest));

    const result = run(["--verify", host.artifact, host.manifest]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /packageVersion/i);
  } finally {
    host.cleanup();
  }
});

test("release manifest verification rejects a missing testCount", () => {
  const host = makeArtifact();
  try {
    assert.equal(generate(host).status, 0);
    const manifest = JSON.parse(fs.readFileSync(host.manifest, "utf8"));
    delete manifest.testCount;
    fs.writeFileSync(host.manifest, JSON.stringify(manifest));

    const result = run(["--verify", host.artifact, host.manifest]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /testCount/i);
  } finally {
    host.cleanup();
  }
});

test("release manifest verification rejects testCount that differs from the test summary", () => {
  const host = makeArtifact();
  try {
    assert.equal(generate(host).status, 0);
    fs.writeFileSync(host.summary, JSON.stringify({ tests: 4, pass: 3, fail: 0, skipped: 1 }));

    const result = run(["--verify", host.artifact, host.manifest, "--test-summary", host.summary]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /testCount/i);
  } finally {
    host.cleanup();
  }
});

test("release manifest verification rejects an artifact whose bytes changed", () => {
  const host = makeArtifact();
  try {
    assert.equal(generate(host).status, 0);
    fs.appendFileSync(host.artifact, "changed after upload\n");

    const result = run(["--verify", host.artifact, host.manifest, "--test-summary", host.summary]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /sha256|artifact/i);
  } finally {
    host.cleanup();
  }
});

test("release manifest generation rejects incomplete test summaries", () => {
  const host = makeArtifact();
  try {
    fs.writeFileSync(host.summary, JSON.stringify({ tests: 3, pass: 1, fail: 0, skipped: 0 }));
    const result = generate(host);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /summary|totals/i);
    assert.equal(fs.existsSync(host.manifest), false);
  } finally {
    host.cleanup();
  }
});

test("release manifest generation and verification reject failing test summaries", () => {
  const host = makeArtifact();
  try {
    fs.writeFileSync(host.summary, JSON.stringify({ tests: 3, pass: 2, fail: 1, skipped: 0 }));
    const generated = generate(host);
    assert.notEqual(generated.status, 0);
    assert.match(generated.stderr, /fail|test summary/i);
    assert.equal(fs.existsSync(host.manifest), false);

    fs.writeFileSync(host.summary, JSON.stringify({ tests: 3, pass: 2, fail: 0, skipped: 1 }));
    assert.equal(generate(host).status, 0);
    fs.writeFileSync(host.summary, JSON.stringify({ tests: 3, pass: 2, fail: 1, skipped: 0 }));
    const verified = run(["--verify", host.artifact, host.manifest, "--test-summary", host.summary]);
    assert.notEqual(verified.status, 0);
    assert.match(verified.stderr, /fail|test summary/i);
  } finally {
    host.cleanup();
  }
});

test("release manifest generation fails without leaving a manifest for a missing artifact", () => {
  const host = makeArtifact();
  try {
    fs.unlinkSync(host.artifact);
    const result = generate(host);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /artifact|ENOENT/i);
    assert.equal(fs.existsSync(host.manifest), false);
  } finally {
    host.cleanup();
  }
});

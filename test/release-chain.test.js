import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const launcher = path.join(repoRoot, "scripts", "run-tests.mjs");
const manifestScript = path.join(repoRoot, "scripts", "release-manifest.mjs");
const builderScript = path.join(repoRoot, "scripts", "build-release-downloads.mjs");
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const zipBytes = Buffer.from("PK\x03\x04controlled workflow artifact\n");
const githubSha = "0123456789abcdef0123456789abcdef01234567";
const releaseTemplates = ["install.ps1", "install.sh", "README-windows.txt", "README-unix.txt", "DOWNLOAD.md"];
const benchmarkPublicNames = ["report.json", "report.md", "run-manifest.json"];
const downloadAssetNames = [
  `dsh-purge-${pkg.version}.tgz`,
  `dsh-purge-${pkg.version}-windows.zip`,
  `dsh-purge-${pkg.version}-linux-macos.tar.gz`,
  `dsh-purge-${pkg.version}.zip`,
  "release-manifest.json",
  "DOWNLOAD.md",
  "SHA256SUMS.txt",
  ...benchmarkPublicNames,
];

function launcherFixture(files) {
  const root = fs.mkdtempSync(path.join(repoRoot, "test", ".launcher-fixture-"));
  for (const [name, source] of Object.entries(files)) {
    fs.writeFileSync(path.join(root, name), source);
  }
  return {
    root,
    scope: path.basename(root),
    summary: path.join(root, "summary.json"),
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

function runLauncher(host, args = [host.scope, "--summary-json", host.summary]) {
  return spawnSync(process.execPath, [launcher, ...args], { cwd: repoRoot, encoding: "utf8" });
}

test("test launcher prints TAP and writes aggregate tests, pass, fail, and skipped totals", () => {
  const host = launcherFixture({
    "alpha.test.js": `import test from "node:test";
test("pass one", () => {});
test("skip one", { skip: "optional" }, () => {});
test("pass two", () => {});
`,
    "beta.test.js": `import test from "node:test";
test("pass three", () => {});
test("pass four", () => {});
`,
  });
  try {
    const result = runLauncher(host);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /TAP version 13/);
    assert.match(result.stdout, /skip one/);
    assert.deepEqual(JSON.parse(fs.readFileSync(host.summary, "utf8")), {
      tests: 5,
      pass: 4,
      fail: 0,
      skipped: 1,
    });
  } finally {
    host.cleanup();
  }
});

test("test launcher writes failure totals while preserving the child exit status", () => {
  const host = launcherFixture({
    "failure.test.js": `console.log("TAP version 13");
console.log("not ok 1 - controlled failure");
console.log("1..1");
console.log("# tests 1");
console.log("# pass 0");
console.log("# fail 1");
console.log("# skipped 0");
process.exitCode = 7;
`,
  });
  try {
    const result = runLauncher(host);
    assert.equal(result.status, 7, result.stderr);
    assert.match(result.stdout, /controlled failure/);
    assert.deepEqual(JSON.parse(fs.readFileSync(host.summary, "utf8")), {
      tests: 1,
      pass: 0,
      fail: 1,
      skipped: 0,
    });
  } finally {
    host.cleanup();
  }
});

test("test launcher rejects a missing summary filename", () => {
  const host = launcherFixture({ "pass.test.js": 'console.log("TAP version 13\\n1..0\\n# tests 0\\n# pass 0\\n# fail 0\\n# skipped 0");\n' });
  try {
    const result = runLauncher(host, [host.scope, "--summary-json"]);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /requires a file path/i);
  } finally {
    host.cleanup();
  }
});

test("test launcher fails closed on malformed TAP and preserves a failing child status", () => {
  for (const childStatus of [0, 7]) {
    const host = launcherFixture({
      "malformed.test.js": `console.log("no TAP totals here");\nprocess.exitCode = ${childStatus};\n`,
    });
    try {
      const result = runLauncher(host);
      assert.equal(result.status, childStatus || 1, result.stderr);
      assert.match(result.stderr, /TAP totals/i);
      assert.equal(fs.existsSync(host.summary), false);
    } finally {
      host.cleanup();
    }
  }
});

test("test launcher rejects TAP totals whose outcomes do not add up to tests", () => {
  const host = launcherFixture({
    "inconsistent.test.js": `console.log("TAP version 13");
console.log("ok 1 - controlled pass");
console.log("ok 2 - controlled pass");
console.log("1..2");
console.log("# tests 2");
console.log("# pass 1");
console.log("# fail 0");
console.log("# skipped 0");
`,
  });
  try {
    const result = runLauncher(host);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /pass \+ fail \+ skipped.*tests/i);
    assert.equal(fs.existsSync(host.summary), false);
  } finally {
    host.cleanup();
  }
});

test("test launcher rejects a duplicate TAP totals field", () => {
  const host = launcherFixture({
    "duplicate-field.test.js": `console.log("TAP version 13");
console.log("ok 1 - controlled pass");
console.log("1..1");
console.log("# tests 1");
console.log("# pass 1");
console.log("# pass 1");
console.log("# fail 0");
console.log("# skipped 0");
`,
  });
  try {
    const result = runLauncher(host);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /duplicate.*pass/i);
    assert.equal(fs.existsSync(host.summary), false);
  } finally {
    host.cleanup();
  }
});

test("test launcher rejects duplicate terminal TAP summary blocks", () => {
  const host = launcherFixture({
    "duplicate-summary.test.js": `console.log("TAP version 13");
console.log("ok 1 - controlled pass");
console.log("1..1");
console.log("# tests 1");
console.log("# pass 1");
console.log("# fail 0");
console.log("# skipped 0");
console.log("1..1");
console.log("# tests 1");
console.log("# pass 1");
console.log("# fail 0");
console.log("# skipped 0");
`,
  });
  try {
    const result = runLauncher(host);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /one terminal summary block/i);
    assert.equal(fs.existsSync(host.summary), false);
  } finally {
    host.cleanup();
  }
});

test("test launcher rejects conflicting terminal TAP summary blocks", () => {
  const host = launcherFixture({
    "conflicting-summary.test.js": `console.log("TAP version 13");
console.log("ok 1 - controlled pass");
console.log("1..1");
console.log("# tests 1");
console.log("# pass 1");
console.log("# fail 0");
console.log("# skipped 0");
console.log("ok 1 - controlled pass again");
console.log("ok 2 - another controlled pass");
console.log("1..2");
console.log("# tests 2");
console.log("# pass 2");
console.log("# fail 0");
console.log("# skipped 0");
`,
  });
  try {
    const result = runLauncher(host);
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /one terminal summary block/i);
    assert.equal(fs.existsSync(host.summary), false);
  } finally {
    host.cleanup();
  }
});

function releaseManifestFixture(artifactName, artifactBytes, testCount = 3) {
  return {
    schemaVersion: 1,
    packageVersion: pkg.version,
    dshTarget: pkg.dshTarget,
    dshTargets: pkg.dshTargets,
    patchCount: 86,
    nodeRange: pkg.engines.node,
    artifact: { name: artifactName, sha256: createHash("sha256").update(artifactBytes).digest("hex") },
    testCount,
  };
}

function checksumFixture(files) {
  return `${files.map((name) => `${createHash("sha256").update(fs.readFileSync(name)).digest("hex")} *${path.basename(name)}`).join("\n")}\n`;
}

test("release workflow fixture copies every download-kit template", () => {
  const templates = path.join(repoRoot, "release");
  for (const name of releaseTemplates) {
    assert.ok(fs.existsSync(path.join(templates, name)), `release template missing: ${name}`);
  }
});

test("download-kit builder creates complete kits with substituted versions and independently verifiable checksums", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-download-builder-"));
  const sourceZip = path.join(root, `dsh-purge-${pkg.version}.zip`);
  const manifest = path.join(root, "release-manifest.json");
  const benchmarkDirectory = path.join(root, "artifacts", "benchmark");
  const output = path.join(root, "downloads");
  fs.writeFileSync(sourceZip, zipBytes);
  fs.writeFileSync(manifest, `${JSON.stringify(releaseManifestFixture(path.basename(sourceZip), zipBytes), null, 2)}\n`);
  fs.mkdirSync(benchmarkDirectory, { recursive: true });
  fs.writeFileSync(path.join(benchmarkDirectory, "report.json"), '{"metrics":{"redactionFailures":0}}\n');
  fs.writeFileSync(path.join(benchmarkDirectory, "report.md"), "# Public benchmark report\n");
  fs.writeFileSync(path.join(benchmarkDirectory, "run-manifest.json"), '{"suiteId":"host-policy-v1"}\n');
  fs.writeFileSync(path.join(benchmarkDirectory, "results.json"), '{"raw":true}\n');
  fs.writeFileSync(path.join(benchmarkDirectory, "evidence.jsonl"), '{"raw":true}\n');
  try {
    const result = spawnSync(process.execPath, [builderScript, output, sourceZip, manifest, benchmarkDirectory], { cwd: repoRoot, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(fs.readdirSync(output).sort(), [...downloadAssetNames].sort());
    const packagePath = path.join(output, `dsh-purge-${pkg.version}.tgz`);
    const packageSha256 = createHash("sha256").update(fs.readFileSync(packagePath)).digest("hex");
    for (const name of ["install.ps1", "install.sh"]) {
      const extracted = path.join(root, name);
      const archive = name === "install.ps1" ? path.join(output, `dsh-purge-${pkg.version}-windows.zip`) : path.join(output, `dsh-purge-${pkg.version}-linux-macos.tar.gz`);
      if (name === "install.ps1") {
        const zipListing = spawnSync("unzip", ["-Z1", archive], { encoding: "utf8" });
        assert.equal(zipListing.status, 0, zipListing.stderr);
        assert.deepEqual(zipListing.stdout.split(/\r?\n/).filter(Boolean).map((entry) => entry.replaceAll("\\", "/")).sort(), ["README.txt", "install.ps1", `dsh-purge-${pkg.version}.tgz`].sort());
      }
      const tool = name === "install.ps1" ? "unzip" : "tar";
      const args = name === "install.ps1" ? ["-p", archive, `*${name}`] : ["-xOzf", path.basename(archive), `dsh-purge-${pkg.version}-linux-macos/${name}`];
      const listed = spawnSync(tool, args, { cwd: path.dirname(archive), encoding: "utf8" });
      assert.equal(listed.status, 0, listed.stderr);
      fs.writeFileSync(extracted, listed.stdout);
      const script = fs.readFileSync(extracted, "utf8");
      assert.ok(script.includes(pkg.version), `${name} must contain the release version`);
      assert.ok(script.includes(packageSha256), `${name} must pin the generated npm tarball checksum`);
      assert.doesNotMatch(script, /__VERSION__|__SHA256__/, `${name} must not retain template placeholders`);
    }
    const sums = fs.readFileSync(path.join(output, "SHA256SUMS.txt"), "utf8");
    const entries = sums.trim().split("\n").map((line) => {
      const match = line.match(/^([a-f0-9]{64}) \*(.+)$/);
      assert.ok(match, `invalid checksum line: ${line}`);
      return { sha256: match[1], name: match[2] };
    });
    assert.deepEqual(entries.map((entry) => entry.name).sort(), downloadAssetNames.filter((name) => name !== "SHA256SUMS.txt").sort());
    for (const entry of entries) {
      assert.equal(createHash("sha256").update(fs.readFileSync(path.join(output, entry.name))).digest("hex"), entry.sha256, `checksum mismatch for ${entry.name}`);
    }
    assert.equal(fs.readFileSync(manifest, "utf8"), fs.readFileSync(path.join(output, "release-manifest.json"), "utf8"));
    for (const name of benchmarkPublicNames) {
      assert.equal(fs.readFileSync(path.join(output, name), "utf8"), fs.readFileSync(path.join(benchmarkDirectory, name), "utf8"), `public benchmark asset changed: ${name}`);
    }
    assert.equal(fs.existsSync(path.join(output, "results.json")), false);
    assert.equal(fs.existsSync(path.join(output, "evidence.jsonl")), false);
    const downloads = fs.readFileSync(path.join(output, "DOWNLOAD.md"), "utf8");
    assert.ok(downloads.includes(`/releases/download/v${pkg.version}/dsh-purge-${pkg.version}-windows.zip`));
    assert.ok(downloads.includes(`/releases/download/v${pkg.version}/dsh-purge-${pkg.version}-linux-macos.tar.gz`));
    assert.doesNotMatch(downloads, /__VERSION__|__SHA256__/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
});

test("download-kit builder rejects a source manifest whose artifact checksum does not match", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-download-mismatch-"));
  const sourceZip = path.join(root, `dsh-purge-${pkg.version}.zip`);
  const manifest = path.join(root, "release-manifest.json");
  const benchmarkDirectory = path.join(root, "artifacts", "benchmark");
  const output = path.join(root, "downloads");
  fs.writeFileSync(sourceZip, zipBytes);
  const invalid = releaseManifestFixture(path.basename(sourceZip), zipBytes);
  invalid.artifact.sha256 = "0".repeat(64);
  fs.writeFileSync(manifest, JSON.stringify(invalid));
  fs.mkdirSync(benchmarkDirectory, { recursive: true });
  fs.writeFileSync(path.join(benchmarkDirectory, "report.json"), '{"metrics":{"redactionFailures":0}}\n');
  fs.writeFileSync(path.join(benchmarkDirectory, "report.md"), "# Public benchmark report\n");
  fs.writeFileSync(path.join(benchmarkDirectory, "run-manifest.json"), '{"suiteId":"host-policy-v1"}\n');
  try {
    const result = spawnSync(process.execPath, [builderScript, output, sourceZip, manifest, benchmarkDirectory], { cwd: repoRoot, encoding: "utf8" });
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /artifact\.sha256|checksum|does not match/i);
    assert.equal(fs.existsSync(output), false, "invalid inputs must fail before creating release assets");
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
});

function workflowFixture({ releaseExists = true, draft = false, tagExists = true, tagCommit = githubSha, remoteManifest = true, tampered = false, tamperedChecksum = false, missingAsset = null } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-workflow-"));
  const bin = path.join(root, "bin");
  const assets = path.join(root, "assets");
  const log = path.join(root, "commands.log");
  fs.mkdirSync(bin);
  fs.mkdirSync(assets);
  if (releaseExists) {
    fs.writeFileSync(path.join(assets, ".release-exists"), "1");
    fs.writeFileSync(path.join(assets, ".release-draft"), draft ? "true" : "false");
  }
  fs.copyFileSync(path.join(repoRoot, "package.json"), path.join(root, "package.json"));
  fs.copyFileSync(path.join(repoRoot, "release-notes.md"), path.join(root, "release-notes.md"));
  fs.cpSync(path.join(repoRoot, "scripts"), path.join(root, "scripts"), { recursive: true });
  fs.cpSync(path.join(repoRoot, "lib"), path.join(root, "lib"), { recursive: true });
  const templates = path.join(repoRoot, "release");
  if (fs.existsSync(templates)) fs.cpSync(templates, path.join(root, "release"), { recursive: true });
  const benchmarkDirectory = path.join(root, "artifacts", "benchmark");
  fs.mkdirSync(benchmarkDirectory, { recursive: true });
  fs.writeFileSync(path.join(benchmarkDirectory, "report.json"), '{"metrics":{"redactionFailures":0}}\n');
  fs.writeFileSync(path.join(benchmarkDirectory, "report.md"), "# Public benchmark report\n");
  fs.writeFileSync(path.join(benchmarkDirectory, "run-manifest.json"), '{"suiteId":"host-policy-v1"}\n');
  fs.writeFileSync(path.join(benchmarkDirectory, "results.json"), "raw results must stay local\n");
  fs.writeFileSync(path.join(benchmarkDirectory, "evidence.jsonl"), "raw evidence must stay local\n");

  const zipName = `dsh-purge-${pkg.version}.zip`;
  const manifestName = "release-manifest.json";
  const packageFixture = path.join(root, "fixture-package.tgz");
  const packageRoot = path.join(root, "fixture-package");
  fs.mkdirSync(path.join(packageRoot, "package"), { recursive: true });
  fs.writeFileSync(path.join(packageRoot, "package", "package.json"), `${JSON.stringify({ name: pkg.name, version: pkg.version })}\n`);
  const packedFixture = spawnSync("tar", ["-czf", path.basename(packageFixture), "-C", path.basename(packageRoot), "package"], { cwd: root, encoding: "utf8" });
  assert.equal(packedFixture.status, 0, packedFixture.stderr);
  const npmCli = path.join(root, "npm-cli.cjs");
  fs.writeFileSync(npmCli, `const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
if (args[0] !== "pack") process.exit(2);
const index = args.indexOf("--pack-destination");
if (index < 0) process.exit(2);
const filename = "dsh-purge-" + process.env.FAKE_VERSION + ".tgz";
fs.copyFileSync(process.env.FAKE_PACKAGE, path.join(args[index + 1], filename));
fs.appendFileSync(process.env.FAKE_LOG, "npm pack --json --pack-destination " + args[index + 1] + "\\n");
console.log(JSON.stringify([{ filename }]));
`);

  const remoteFiles = new Map(downloadAssetNames.map((name) => [name, name === zipName ? zipBytes : Buffer.from(`controlled ${name}\n`)]));
  if (remoteManifest) {
    remoteFiles.set(manifestName, Buffer.from(`${JSON.stringify(releaseManifestFixture(zipName, zipBytes, tampered ? 99 : 3), null, 2)}\n`));
  } else {
    remoteFiles.delete(manifestName);
  }
  const checksummed = [...remoteFiles.keys()].filter((name) => name !== "SHA256SUMS.txt" && name !== missingAsset);
  let sums = `${checksummed.map((name) => `${createHash("sha256").update(remoteFiles.get(name)).digest("hex")} *${name}`).join("\n")}\n`;
  if (tamperedChecksum) sums = sums.replace(/^[a-f0-9]{64}/, "0".repeat(64));
  remoteFiles.set("SHA256SUMS.txt", Buffer.from(sums));
  for (const [name, bytes] of remoteFiles) {
    if (name !== missingAsset) fs.writeFileSync(path.join(assets, name), bytes);
  }

  const shaLookup = process.platform === "win32"
    ? spawnSync("where.exe", ["sha256sum"], { encoding: "utf8" })
    : spawnSync("which", ["sha256sum"], { encoding: "utf8" });
  assert.equal(shaLookup.status, 0, "sha256sum is required for release workflow verification");
  const sha256sumCommand = shaLookup.stdout.split(/\r?\n/)[0].trim().replaceAll("\\", "/");

  const commands = {
    node: `#!/usr/bin/env bash
set -euo pipefail
printf 'node %s\\n' "$*" >> "$FAKE_LOG"
exec "$FAKE_REAL_NODE" "$@"
`,
    npm: `#!/usr/bin/env bash
set -euo pipefail
printf 'npm %s\\n' "$*" >> "$FAKE_LOG"
if [ "$1" = "pack" ]; then
  destination=""
  while [ "$#" -gt 0 ]; do
    if [ "$1" = "--pack-destination" ]; then shift; destination="$1"; fi
    shift
  done
  [ -n "$destination" ]
  filename="dsh-purge-$FAKE_VERSION.tgz"
  cp "$FAKE_PACKAGE" "$destination/$filename"
  printf '[{"filename":"%s"}]\\n' "$filename"
  exit 0
fi
output=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "--summary-json" ]; then shift; output="$1"; fi
  shift
done
[ -n "$output" ]
printf '{"tests":3,"pass":3,"fail":0,"skipped":0}\\n' > "$output"
`,
    git: `#!/usr/bin/env bash
set -euo pipefail
printf 'git %s\\n' "$*" >> "$FAKE_LOG"
case "$1" in
  rev-parse)
    if [ "$2" = "-q" ]; then
      [ "$FAKE_TAG_EXISTS" = "1" ]
    else
      printf '%s\\n' "$FAKE_TAG_COMMIT"
    fi
    ;;
  archive)
    output=""
    commit=""
    for arg in "$@"; do
      case "$arg" in
        --output=*) output="\${arg#--output=}" ;;
        HEAD|refs/tags/*|0123456789abcdef0123456789abcdef01234567) commit="$arg" ;;
      esac
    done
    printf 'archive %s\\n' "$commit" >> "$FAKE_LOG"
    printf 'PK\\034\\004controlled workflow artifact\\n' > "$output"
    ;;
  *) exit 2 ;;
esac
`,
    gh: `#!/usr/bin/env bash
set -euo pipefail
printf 'gh %s\\n' "$*" >> "$FAKE_LOG"
case "$1 $2" in
  "release view")
    case " $* " in
      *" --json isDraft "*)
        [ -f "$FAKE_ASSETS/.release-draft" ] && cat "$FAKE_ASSETS/.release-draft"
        ;;
      *" --json "*)
        for file in "$FAKE_ASSETS"/* "$FAKE_ASSETS"/.*; do
          [ -f "$file" ] || continue
          case "$file" in */.*) continue ;; esac
          basename "$file"
        done
        ;;
      *) [ -f "$FAKE_ASSETS/.release-exists" ] ;;
    esac
    ;;
  "release create")
    touch "$FAKE_ASSETS/.release-exists"
    printf 'true\n' > "$FAKE_ASSETS/.release-draft"
    ;;
  "release upload")
    shift 3
    for file in "$@"; do
      case "$file" in -*) ;; *) cp "$file" "$FAKE_ASSETS/" ;; esac
    done
    ;;
  "release edit")
    shift 3
    for arg in "$@"; do
      case "$arg" in --draft=false) printf 'false\n' > "$FAKE_ASSETS/.release-draft" ;; esac
    done
    ;;
  "release download")
    shift 2
    dir=""
    patterns=()
    while [ "$#" -gt 0 ]; do
      case "$1" in
        --dir) shift; dir="$1" ;;
        --pattern) shift; patterns+=("$1") ;;
      esac
      shift
    done
    for pattern in "\${patterns[@]}"; do
      cp "$FAKE_ASSETS/$pattern" "$dir/$pattern"
    done
    ;;
  *) exit 2 ;;
esac
`,
    unzip: `#!/usr/bin/env bash
set -euo pipefail
printf 'unzip %s\\n' "$*" >> "$FAKE_LOG"
[ "$1" = "-t" ] && [ -s "$2" ]
`,
    sha256sum: `#!/usr/bin/env bash
set -euo pipefail
printf 'sha256sum %s\\n' "$*" >> "$FAKE_LOG"
exec "$FAKE_SHA256SUM" "$@"
`,
  };
  for (const [name, source] of Object.entries(commands)) {
    fs.writeFileSync(path.join(bin, name), source, { mode: 0o755 });
  }

  const workflow = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "release.yml"), "utf8").replace(/\r\n/g, "\n");
  const releaseJob = workflow.slice(workflow.indexOf("\n  release:\n"));
  const match = releaseJob.match(/- name: Publish GitHub Release\n[\s\S]*?^        run: \|\n([\s\S]+)$/m);
  assert.ok(match, "publish block must exist");
  const publishScript = match[1].split("\n").map((line) => line.slice(10)).join("\n").replaceAll("${{ github.repository }}", "owner/repo");
  return {
    root,
    assets,
    zipName,
    manifestName,
    log,
    publishScript,
    env: {
      ...process.env,
      PATH: `${bin}${path.delimiter}${process.env.PATH}`,
      GITHUB_SHA: githubSha,
      GH_TOKEN: "controlled-test-token",
      FAKE_REAL_NODE: process.execPath.replaceAll("\\", "/"),
      FAKE_SHA256SUM: sha256sumCommand,
      FAKE_BIN: bin,
      FAKE_LOG: log,
      FAKE_ASSETS: assets,
      FAKE_PACKAGE: packageFixture,
      FAKE_VERSION: pkg.version,
      npm_execpath: npmCli,
      FAKE_RELEASE_EXISTS: releaseExists ? "1" : "0",
      FAKE_TAG_EXISTS: tagExists ? "1" : "0",
      FAKE_TAG_COMMIT: tagCommit,
    },
    readLog: () => fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "",
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
const bash = process.platform === "win32" && fs.existsSync(gitBash) ? gitBash : "bash";

function publish(host) {
  const binPath = process.platform === "win32" ? '$(cygpath -u "$FAKE_BIN")' : "$FAKE_BIN";
  const script = `export PATH="${binPath}:$PATH"\n${host.publishScript}`;
  return spawnSync(bash, ["--noprofile", "--norc", "-c", script], { cwd: host.root, env: host.env, encoding: "utf8" });
}

test("an existing release with every asset is still downloaded and verified", () => {
  const host = workflowFixture();
  try {
    const result = publish(host);
    assert.equal(result.status, 0, result.stderr);
    const log = host.readLog();
    assert.match(log, /build-release-downloads\.mjs/);
    assert.match(log, /gh release download/);
    assert.match(log, /sha256sum -c SHA256SUMS\.txt/);
    assert.match(log, /release-manifest\.mjs --verify/);
    for (const name of downloadAssetNames) assert.ok(log.includes(`--pattern ${name}`), `download missing ${name}`);
    assert.doesNotMatch(log, /--pattern results\.json|--pattern evidence\.jsonl/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(host.root, host.manifestName), "utf8")).testCount, 3);
  } finally {
    host.cleanup();
  }
});

test("an existing release with tampered testCount fails downloaded verification", () => {
  const host = workflowFixture({ tampered: true });
  try {
    const result = publish(host);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /testCount/i);
    assert.match(host.readLog(), /gh release download/);
  } finally {
    host.cleanup();
  }
});

test("an existing release with tampered downloaded checksums fails before publication", () => {
  const host = workflowFixture({ tamperedChecksum: true });
  try {
    const result = publish(host);
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /SHA256SUMS|checksum|FAILED/i);
    assert.doesNotMatch(host.readLog(), /release-manifest\.mjs --verify/);
    assert.doesNotMatch(host.readLog(), /gh release edit/);
  } finally {
    host.cleanup();
  }
});

test("an existing public release missing any required asset fails closed without uploading unverified bytes", () => {
  for (const missingAsset of downloadAssetNames) {
    const host = workflowFixture({ missingAsset });
    try {
      const result = publish(host);
      assert.notEqual(result.status, 0, `${missingAsset} must be required`);
      assert.match(`${result.stdout}\n${result.stderr}`, /public release.*missing|missing.*public release/i);
      assert.doesNotMatch(host.readLog(), /gh release upload/);
      assert.doesNotMatch(host.readLog(), /gh release download/);
    } finally {
      host.cleanup();
    }
  }
});

test("a new release remains draft until downloaded assets verify", () => {
  const host = workflowFixture({ releaseExists: false, tagExists: false });
  try {
    const result = publish(host);
    assert.equal(result.status, 0, result.stderr);
    const log = host.readLog();
    const create = log.indexOf("gh release create");
    const upload = log.indexOf("gh release upload");
    const download = log.indexOf("gh release download");
    const checksums = log.indexOf("sha256sum -c SHA256SUMS.txt");
    const verify = log.indexOf("release-manifest.mjs --verify");
    const publishDraft = log.indexOf("gh release edit");
    assert.ok(create >= 0 && upload > create && download > upload && checksums > download && verify > checksums && publishDraft > verify, log);
    assert.match(log, /release create .*--draft/);
    for (const name of downloadAssetNames) assert.ok(log.includes(`release-downloads/${name}`), `upload missing ${name}`);
    assert.match(log, /release edit .*--draft=false/);
    assert.equal(fs.readFileSync(path.join(host.assets, ".release-draft"), "utf8").trim(), "false");
  } finally {
    host.cleanup();
  }
});

test("an existing draft release uploads missing assets, verifies, then publishes", () => {
  const host = workflowFixture({ draft: true, remoteManifest: false });
  try {
    const result = publish(host);
    assert.equal(result.status, 0, `${result.stderr}\n${host.readLog()}`);
    const log = host.readLog();
    const upload = log.indexOf("gh release upload");
    const checksums = log.indexOf("sha256sum -c SHA256SUMS.txt");
    const verify = log.indexOf("release-manifest.mjs --verify");
    const publishDraft = log.indexOf("gh release edit");
    assert.ok(upload >= 0 && checksums > upload && verify > checksums && publishDraft > verify, log);
    assert.equal(fs.readFileSync(path.join(host.assets, ".release-draft"), "utf8").trim(), "false");
  } finally {
    host.cleanup();
  }
});

test("an existing version tag must resolve to GITHUB_SHA before packaging", () => {
  const host = workflowFixture({ tagCommit: "ffffffffffffffffffffffffffffffffffff" });
  try {
    const result = publish(host);
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /tag.*GITHUB_SHA/i);
    assert.doesNotMatch(host.readLog(), /git archive|npm test/);
  } finally {
    host.cleanup();
  }
});

test("a matching version tag is packaged from its verified commit", () => {
  const host = workflowFixture();
  try {
    const result = publish(host);
    assert.equal(result.status, 0, result.stderr);
    assert.match(host.readLog(), new RegExp(`archive ${githubSha}`));
  } finally {
    host.cleanup();
  }
});

const hasUnzip = spawnSync("unzip", ["-v"], { encoding: "utf8" }).status === 0;

test("real git archive and unzip preserve the required release payload", { skip: !hasUnzip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-real-archive-"));
  const archive = path.join(root, "release.zip");
  const prefix = `dsh-purge-v${pkg.version}/`;
  const required = [
    "package.json", "README.md", "LICENSE", "NOTICE", "client.js",
    "bin/dsh-purge.js", "lib/index.js", "lib/settings.js", "lib/prompt-presets.js",
    "lib/redteam/sqlite.js", "scripts/release-manifest.mjs", "scripts/build-release-downloads.mjs",
    "release/install.ps1", "release/install.sh", "release/README-windows.txt",
    "release/README-unix.txt", "release/DOWNLOAD.md",
  ];
  const run = (args) => {
    const result = spawnSync("git", args, { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  try {
    run(["init", "--quiet"]);
    for (const file of required) {
      const destination = path.join(root, file);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.writeFileSync(destination, file.endsWith(".json") ? "{}\n" : `controlled ${file}\n`);
    }
    run(["add", "."]);
    const tree = run(["write-tree"]);
    run(["archive", "--format=zip", `--prefix=${prefix}`, `--output=${archive}`, tree]);
    const tested = spawnSync("unzip", ["-t", archive], { encoding: "utf8" });
    assert.equal(tested.status, 0, tested.stderr);
    const listed = spawnSync("unzip", ["-Z1", archive], { encoding: "utf8" });
    assert.equal(listed.status, 0, listed.stderr);
    const entries = new Set(listed.stdout.split(/\r?\n/).filter(Boolean));
    for (const file of required) assert.ok(entries.has(`${prefix}${file}`), `release ZIP missing ${file}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
});

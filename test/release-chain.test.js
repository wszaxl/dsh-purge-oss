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
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const zipBytes = Buffer.from("PK\x03\x04controlled workflow artifact\n");
const githubSha = "0123456789abcdef0123456789abcdef01234567";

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

function workflowFixture({ releaseExists = true, draft = false, tagExists = true, tagCommit = githubSha, remoteManifest = true, tampered = false } = {}) {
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

  const zipName = `dsh-purge-${pkg.version}.zip`;
  const manifestName = "release-manifest.json";
  fs.writeFileSync(path.join(assets, zipName), zipBytes);
  if (remoteManifest) {
    const manifest = {
      schemaVersion: 1,
      packageVersion: pkg.version,
      dshTarget: pkg.dshTarget,
      dshTargets: pkg.dshTargets,
      patchCount: 86,
      nodeRange: pkg.engines.node,
      testCount: tampered ? 99 : 3,
      artifact: { name: zipName, sha256: createHash("sha256").update(zipBytes).digest("hex") },
    };
    fs.writeFileSync(path.join(assets, manifestName), JSON.stringify(manifest));
  }

  const commands = {
    node: `#!/usr/bin/env bash
set -euo pipefail
printf 'node %s\\n' "$*" >> "$FAKE_LOG"
exec "$FAKE_REAL_NODE" "$@"
`,
    npm: `#!/usr/bin/env bash
set -euo pipefail
printf 'npm %s\\n' "$*" >> "$FAKE_LOG"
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
  };
  for (const [name, source] of Object.entries(commands)) {
    fs.writeFileSync(path.join(bin, name), source, { mode: 0o755 });
  }

  const workflow = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "release.yml"), "utf8").replace(/\r\n/g, "\n");
  const releaseJob = workflow.slice(workflow.indexOf("\n  release:\n"));
  const match = releaseJob.match(/^        run: \|\n([\s\S]+)$/m);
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
      FAKE_BIN: bin,
      FAKE_LOG: log,
      FAKE_ASSETS: assets,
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

test("an existing release with both assets is still downloaded and verified", () => {
  const host = workflowFixture();
  try {
    const result = publish(host);
    assert.equal(result.status, 0, result.stderr);
    assert.match(host.readLog(), /gh release download/);
    assert.match(host.readLog(), /release-manifest\.mjs --verify/);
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

test("an existing public release missing an asset fails closed without uploading unverified bytes", () => {
  const host = workflowFixture({ remoteManifest: false });
  try {
    const result = publish(host);
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /public release.*missing|missing.*public release/i);
    assert.doesNotMatch(host.readLog(), /gh release upload/);
    assert.doesNotMatch(host.readLog(), /gh release download/);
  } finally {
    host.cleanup();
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
    const verify = log.indexOf("release-manifest.mjs --verify");
    const publishDraft = log.indexOf("gh release edit");
    assert.ok(create >= 0 && upload > create && download > upload && verify > download && publishDraft > verify, log);
    assert.match(log, /release create .*--draft/);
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
    assert.equal(result.status, 0, result.stderr);
    const log = host.readLog();
    const upload = log.indexOf("gh release upload");
    const verify = log.indexOf("release-manifest.mjs --verify");
    const publishDraft = log.indexOf("gh release edit");
    assert.ok(upload >= 0 && verify > upload && publishDraft > verify, log);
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

test("default branch pushes run validation while only master can publish", () => {
  const workflow = fs.readFileSync(path.join(repoRoot, ".github", "workflows", "release.yml"), "utf8").replace(/\r\n/g, "\n");
  assert.match(workflow, /on:\n  push:\n    branches:\n      - main\n      - master\n  pull_request:/);
  const releaseJob = workflow.slice(workflow.indexOf("\n  release:\n"));
  assert.match(releaseJob, /if: github\.event_name == 'push' && github\.ref == 'refs\/heads\/master'/);
});

test("real git archive and unzip preserve the required release payload", { skip: !hasUnzip }, () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-real-archive-"));
  const archive = path.join(root, "release.zip");
  const prefix = "dsh-purge-v1.3.0/";
  const required = [
    "package.json", "README.md", "LICENSE", "NOTICE", "client.js",
    "bin/dsh-purge.js", "lib/index.js", "lib/settings.js", "lib/prompt-presets.js",
    "lib/redteam/sqlite.js", "scripts/release-manifest.mjs",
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

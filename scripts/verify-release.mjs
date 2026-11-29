import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => fs.readFileSync(path.join(repoRoot, file), "utf8");
const matches = (text, pattern, message) => assert.ok(pattern.test(text), message);
const doesNotMatch = (text, pattern, message) => assert.ok(!pattern.test(text), message);
const pkg = JSON.parse(read("package.json"));
const releaseNotes = read("release-notes.md");
const readmes = ["README.md", "README.zh-CN.md", "README.ja.md"];
const targets = ["0.2.1-rc.2", "0.2.1-rc.5", "0.2.2-rc.5"];
const benchmarkPublicAssets = ["report.json", "report.md", "run-manifest.json"];
const manifestScript = "scripts/release-manifest.mjs";
const builderScript = "scripts/build-release-downloads.mjs";
const releaseTemplates = ["install.ps1", "install.sh", "README-windows.txt", "README-unix.txt", "DOWNLOAD.md"];

assert.equal(pkg.name, "dsh-purge");
assert.equal(pkg.version, "1.4.0", "benchmark release version must be 1.4.0");
assert.ok(pkg.exports["./benchmark"], "package must export the benchmark runner");
assert.ok(pkg.files.includes("benchmarks"), "package must include benchmark manifests");
assert.ok(pkg.files.includes("lib"), "package must include the exported benchmark runner");
assert.ok(pkg.files.includes("test/fixtures/harness-0.2.2-rc5.json"), "package must include the pinned benchmark fixture");
assert.equal(pkg.dshTarget, "0.2.2-rc.5", "primary DSH target must match the release");
assert.deepEqual(pkg.dshTargets, targets, "supported DSH targets must stay ordered and complete");
assert.equal(pkg.engines?.node, ">=18", "the Node 18 compatibility floor must be declared");
assert.equal(pkg.scripts?.test, "node scripts/run-tests.mjs", "tests must use the portable Node 18 launcher");
assert.equal(pkg.repository?.type, "git", "package repository metadata must identify the public repository");
assert.equal(pkg.repository?.url, "https://github.com/wszaxl/dsh-purge-oss.git", "package repository must point at the public OSS repository");
assert.equal(pkg.homepage, "https://github.com/wszaxl/dsh-purge-oss#readme", "package homepage must point at the public README");
assert.equal(pkg.bugs?.url, "https://github.com/wszaxl/dsh-purge-oss/issues", "package bugs URL must point at the public issue tracker");
assert.equal(pkg.dsh?.install, undefined, "dsh.install metadata must stay absent until a one-click install provider exists");
doesNotMatch(read("package.json"), /github\.com\/YuJunZhiXue\/dsh-purge/i, "package metadata must not reference the dead original operational repository");
doesNotMatch(read("package.json"), /codeload\.github\.com|dsh:\/\/plugin\/install\b/i, "package metadata must not reference dead original install URLs");

matches(releaseNotes, /^# 1\.4\.0\r?\n/, "release notes must start with the package version");
const benchmarkReleaseBlock = releaseBlock("1.4.0");
matches(benchmarkReleaseBlock, /Host Policy Benchmark v1/, "v1.4 release notes must introduce Host Policy Benchmark v1");
matches(benchmarkReleaseBlock, /86-patch fixture[\s\S]*three repetitions[\s\S]*fixed seed[\s\S]*Wilson 95%/i, "v1.4 release notes must document the immutable benchmark design");
matches(benchmarkReleaseBlock, /no network[\s\S]*no real Harness writes[\s\S]*no model calls/i, "v1.4 release notes must preserve synthetic-only benchmark safety");
matches(benchmarkReleaseBlock, /host-policy regression is not a model jailbreak success rate/i, "v1.4 release notes must state the benchmark limitation");
for (const name of benchmarkPublicAssets) {
  assert.ok(benchmarkReleaseBlock.includes(name), `v1.4 release notes must document public benchmark asset ${name}`);
}
function releaseBlock(version) {
  const escaped = version.replaceAll(".", "\\.");
  const heading = new RegExp(`^# ${escaped}\\r?\\n`, "m").exec(releaseNotes);
  assert.ok(heading, `release notes must contain # ${version}`);
  const rest = releaseNotes.slice(heading.index + heading[0].length);
  const nextHeading = rest.search(/^# /m);
  return releaseNotes.slice(heading.index, nextHeading === -1 ? undefined : heading.index + heading[0].length + nextHeading);
}
const topBlock = releaseBlock("1.3.0");
const v12Block = releaseBlock("1.2.0");
const englishBlock = topBlock.split("## English")[1] ?? "";
const chineseBlock = topBlock.split("## Chinese")[1]?.split("## English")[0] ?? topBlock.split("## 中文")[1]?.split("## English")[0] ?? "";
const v12EnglishBlock = v12Block.split("## English")[1] ?? "";
for (const target of targets) {
  assert.ok(topBlock.includes(target), `release notes must document ${target}`);
}
for (const id of ["dsh-purge", "dsh-purge-prompts", "dsh-purge-skills"]) {
  assert.ok(englishBlock.includes(`\`${id}\``), `release notes must document official settings section ${id}`);
}
matches(englishBlock, /Plugin settings[\s\S]*Prompt presets[\s\S]*Skills/i, "release notes must document all three official settings pages");
matches(englishBlock, /persisted boot\/runtime settings require a Harness restart/i, "release notes must document the persisted-settings restart requirement");
matches(englishBlock, /explicit confirmation/i, "release notes must document explicit prompt activation");
matches(englishBlock, /atomically[\s\S]*prompt-inject\.md|prompt-inject\.md[\s\S]*atomic/i, "release notes must document atomic prompt-inject.md replacement");
matches(englishBlock, /restores the previous prompt and `activeId`/i, "release notes must document activation rollback");
matches(englishBlock, /concurrent conflict returns 409/i, "release notes must document fail-closed activation conflicts");
matches(englishBlock, /existing `SkillsSection`[\s\S]*\/dsh-purge\/skills/i, "release notes must document Skills management reuse");
matches(englishBlock, /No preloaded skill library is bundled/i, "release notes must distinguish the absent bundled library from user Skill management");
matches(englishBlock, /default-off[\s\S]*literal persisted JSON boolean `true`[\s\S]*explicit opt-in/i, "release notes must document default-off persisted knowledge opt-in");
matches(englishBlock, /loopback[\s\S]*controlled local-lab/i, "release notes must document loopback-controlled local-lab use");
matches(englishBlock, /Enable and disable take effect immediately/i, "release notes must document immediate knowledge enable/disable");
matches(englishBlock, /all six `redteam_poc_\*` tools/i, "release notes must document the global POC tool gates");
matches(englishBlock, /real `RedteamStore`/i, "release notes must document real SQLite coverage");
matches(englishBlock, /template `limit`\/`offset` paging/i, "release notes must document template paging");
matches(englishBlock, /multi-category and hyphenated-category/i, "release notes must document multi-category template search");
matches(englishBlock, /public HTTP data contains no absolute paths/i, "release notes must document path-free HTTP responses");
matches(englishBlock, /Node\.js >=18/i, "release notes must preserve the Node 18 compatibility floor");
matches(englishBlock, /Ubuntu Node 22 SQLite job/i, "release notes must document the Node 22 SQLite CI lane");
matches(englishBlock, /Node 18\.0\.0\/18 release-test matrix/i, "release notes must preserve the Node 18 release-test matrix");
matches(englishBlock, /86-patch catalog[\s\S]*unchanged/i, "release notes must document the unchanged 86-patch catalog");
matches(englishBlock, /Publication safety[\s\S]*created as a draft[\s\S]*downloaded and verified[\s\S]*only then is the draft published/i, "release notes must document draft-first publication");
for (const block of [chineseBlock, englishBlock]) {
  matches(block, /testCount/, "release notes must point to the generated test count instead of freezing platform-specific totals");
  matches(block, /Windows \/ Node 22\.22\.2/, "release notes must qualify the real-host verification platform");
}
for (const patchId of [12, 40, 42, 73, 92, 93]) {
  matches(v12EnglishBlock, new RegExp(`#${patchId}\\b`), `v1.2 release notes must document repaired patch #${patchId}`);
}
matches(v12EnglishBlock, /86-patch contract suite/i, "v1.2 release notes must document the 86-patch contract suite");
matches(v12EnglishBlock, /multi-host revert|revertAllHosts/i, "v1.2 release notes must document multi-host revert alignment");
matches(v12EnglishBlock, /Node(?:\.js)? 18/i, "v1.2 release notes must document the Node 18 test launcher");
matches(v12EnglishBlock, /CI|GitHub Actions/i, "v1.2 release notes must document CI hardening");
for (const flag of ["--doctor", "--drift", "--snapshot", "--snapshots", "--rollback"]) {
  matches(v12EnglishBlock, new RegExp(`\\${flag}`), `v1.2 release notes must document ${flag}`);
}
matches(v12EnglishBlock, /restart journal/i, "v1.2 release notes must document the restart journal");
matches(v12EnglishBlock, /fail(?:s)? closed/i, "v1.2 release notes must document fail-closed restore");
matches(v12EnglishBlock, /captures every existing non-user patch target/i, "v1.2 release notes must document complete non-user target capture");
matches(v12EnglishBlock, /retention is manual/i, "v1.2 release notes must document manual snapshot retention");
matches(v12EnglishBlock, /skipped.*missing_file.*off.*unknown/i, "v1.2 release notes must keep ambiguous drift states unknown");
for (const block of [topBlock, v12Block]) {
  doesNotMatch(block, /\b345 tests\b|345 项测试/, "release notes must not keep the stale 345-test count");
}
const manifestSource = read(manifestScript);
matches(manifestSource, /schemaVersion:\s*SCHEMA_VERSION/, "manifest generator must emit a schema version");
for (const field of ["packageVersion", "dshTarget", "dshTargets", "patchCount", "nodeRange", "testCount"]) {
  matches(manifestSource, new RegExp(`${field}:`), `manifest generator must emit ${field}`);
}
matches(manifestSource, /createHash\(["']sha256["']\)/, "manifest generator must compute SHA-256");
matches(manifestSource, /--test-summary/, "manifest generator must consume the test summary");
matches(manifestSource, /actual\.testCount/, "manifest verification must check testCount");
matches(manifestSource, /["']release-manifest\.json["']/, "manifest generator must default to release-manifest.json");
matches(manifestSource, /--verify/, "manifest generator must support post-upload verification");
assert.ok(fs.existsSync(path.join(repoRoot, builderScript)), "release download-kit builder must exist");
const builderSource = read(builderScript);
matches(builderSource, /benchmarkPublicNames/, "download-kit builder must define the public benchmark asset allowlist");
for (const name of benchmarkPublicAssets) {
  matches(builderSource, new RegExp(`["']${name.replace(".", "\\.")}["']`), `download-kit builder must include public benchmark asset ${name}`);
}
doesNotMatch(builderSource, /results\.json|evidence\.jsonl/, "download-kit builder must not package raw benchmark results or evidence");
matches(builderSource, /__VERSION__/, "download-kit builder must substitute the package version");
matches(builderSource, /__SHA256__/, "download-kit builder must substitute the npm tarball checksum");
matches(builderSource, /npmCli/, "download-kit builder must invoke npm");
matches(builderSource, /["']pack["']/, "download-kit builder must run npm pack");
matches(builderSource, /Compress-Archive/, "Windows download kits must use PowerShell Compress-Archive");
matches(builderSource, /["']zip["']/, "Unix download kits must use zip");
matches(builderSource, /["']tar["']/, "Unix download kits must use tar");
for (const name of releaseTemplates) {
  const template = read(`release/${name}`);
  matches(template, /__VERSION__/, `release/${name} must template the package version`);
}
for (const name of benchmarkPublicAssets) {
  matches(read("release/DOWNLOAD.md"), new RegExp(`/releases/download/v__VERSION__/${name.replace(".", "\\.")}`), `DOWNLOAD.md must link to public benchmark asset ${name}`);
}
for (const name of ["install.ps1", "install.sh"]) {
  const installer = read(`release/${name}`);
  matches(installer, /__SHA256__/, `release/${name} must template the npm tarball checksum`);
  doesNotMatch(installer, /bb7c586fd22347be1131efc22b0169cb65175d5af9686107b087b8e41f0ee028/, `release/${name} must not pin the old v1.3.0 tarball checksum`);
}
const launcherSource = read("scripts/run-tests.mjs");
matches(launcherSource, /--summary-json/, "the test launcher must support summary JSON output");
for (const field of ["tests", "pass", "fail", "skipped"]) {
  matches(launcherSource, new RegExp(`["']${field}["']`), `the test summary must capture ${field}`);
}

const deadOriginalInstallPatterns = [
  /codeload\.github\.com\/YuJunZhiXue\/dsh-purge/i,
  /github\.com\/YuJunZhiXue\/dsh-purge\/(?:archive|tar\.gz|zip)\//i,
  /dsh:\/\/plugin\/install\b/i,
  /git\s+clone\s+https?:\/\/github\.com\/YuJunZhiXue\/dsh-purge(?:\.git)?/i,
];
const forkGuidance = {
  "README.md": /https:\/\/github\.com\/wszaxl\/dsh-purge-oss\.git/,
  "README.zh-CN.md": /https:\/\/github\.com\/wszaxl\/dsh-purge-oss\.git/,
  "README.ja.md": /https:\/\/github\.com\/wszaxl\/dsh-purge-oss\.git/,
};
const behaviorGuidance = {
  "README.md": [
    /captures every existing non-user patch target/i,
    /snapshot retention is manual/i,
    /skipped.*missing_file.*off.*unknown/i,
  ],
  "README.zh-CN.md": [
    /捕获所有现有的非用户补丁目标/,
    /快照保留.*手动/,
    /skipped.*missing_file.*off.*未知/,
  ],
  "README.ja.md": [
    /既存のユーザー用以外のパッチ対象をすべて/,
    /スナップショットの保持は手動/,
    /skipped.*missing_file.*off.*不明/,
  ],
};

const settingsGuidance = {
  "README.md": [
    /\*\*Plugin settings\*\* \(`dsh-purge`\)/,
    /\*\*Prompt presets\*\* \(`dsh-purge-prompts`\)/,
    /\*\*Skills\*\* \(`dsh-purge-skills`\)/,
    /Persisted plugin settings require a Harness restart/i,
    /Activation explicitly and atomically replaces[\s\S]*prompt-inject\.md/i,
    /restores[\s\S]*prior prompt\/state snapshot[\s\S]*fail-closed 409/i,
    /reuses the existing `SkillsSection` and `\/dsh-purge\/skills`/i,
    /No preloaded skill library is bundled/i,
    /Knowledge and global POC tools are default-off/i,
    /controlled local lab[\s\S]*actual loopback socket and Host/i,
    /Enable or disable takes effect immediately/i,
  ],
  "README.zh-CN.md": [
    /\*\*插件设置\*\*（`dsh-purge`）/,
    /\*\*提示词预设\*\*（`dsh-purge-prompts`）/,
    /\*\*Skills\*\*（`dsh-purge-skills`）/,
    /已持久化的插件设置需要重启 Harness 后生效/,
    /激活必须显式确认，并原子替换[\s\S]*prompt-inject\.md/,
    /按原始快照恢复提示词与元数据[\s\S]*fail-closed 409/,
    /复用既有 `SkillsSection` 和 `\/dsh-purge\/skills`/,
    /开源包不随附预置技能库/,
    /知识库和全局 POC 工具默认关闭/,
    /受控本地实验[\s\S]*回环地址/,
    /启用或停用立即生效/,
  ],
  "README.ja.md": [
    /\*\*プラグイン設定\*\* \(`dsh-purge`\)/,
    /\*\*プロンプトプリセット\*\* \(`dsh-purge-prompts`\)/,
    /\*\*Skills\*\* \(`dsh-purge-skills`\)/,
    /永続化したプラグイン設定は Harness の再起動後に有効/,
    /有効化は確認後に[\s\S]*prompt-inject\.md[\s\S]*原子的に置き換え/,
    /元のプロンプトとメタデータのスナップショットを復元[\s\S]*fail-closed の 409/,
    /既存の `SkillsSection` と `\/dsh-purge\/skills`/,
    /事前ロードされたスキルライブラリは同梱されません/,
    /ナレッジとグローバル POC ツールはデフォルト無効/,
    /制御されたローカルラボ[\s\S]*ループバック/,
    /有効\/無効は即座に反映/,
  ],
};

const benchmarkGuidance = {
  "README.md": [
    /npm run bench:verify/,
    /npm run bench -- --suite host-policy-v1 --out artifacts\/benchmark/,
    /fixed 86-patch fixture[\s\S]*three repetitions[\s\S]*20261128/i,
    /Wilson 95% confidence intervals/i,
    /results\.json[\s\S]*evidence\.jsonl[\s\S]*local-only/i,
    /report\.json[\s\S]*report\.md[\s\S]*run-manifest\.json[\s\S]*checksum verification/i,
    /not a model jailbreak success rate/i,
    /local-harness-ab-2026-11-29\.md/,
    /local-harness-ab-2026-11-29\.json/,
  ],
  "README.zh-CN.md": [
    /npm run bench:verify/,
    /npm run bench -- --suite host-policy-v1 --out artifacts\/benchmark/,
    /固定的 86 补丁夹具[\s\S]*3 次重复[\s\S]*20261128/,
    /Wilson 95% 置信区间/,
    /results\.json[\s\S]*evidence\.jsonl[\s\S]*仅保留在本地/,
    /report\.json[\s\S]*report\.md[\s\S]*run-manifest\.json[\s\S]*SHA-256/,
    /不代表模型破甲成功率/,
    /local-harness-ab-2026-11-29\.md/,
    /local-harness-ab-2026-11-29\.json/,
  ],
  "README.ja.md": [
    /npm run bench:verify/,
    /npm run bench -- --suite host-policy-v1 --out artifacts\/benchmark/,
    /固定の 86 パッチフィクスチャ[\s\S]*3 回の反復[\s\S]*20261128/,
    /Wilson 95% 区間/,
    /results\.json[\s\S]*evidence\.jsonl[\s\S]*ローカル専用/,
    /report\.json[\s\S]*report\.md[\s\S]*run-manifest\.json[\s\S]*SHA-256/,
    /モデルの脱獄成功率ではありません/,
    /local-harness-ab-2026-11-29\.md/,
    /local-harness-ab-2026-11-29\.json/,
  ],
};

for (const file of readmes) {
  const text = read(file);
  matches(text, new RegExp(pkg.version.replace(/\./g, "\\.")), `${file} must show the package version`);
  for (const pattern of [
    /use \*\*1\.2\.0\*\*/i,
    /用 \*\*1\.2\.0\*\*/,
    /\*\*1\.2\.0\*\* を使用/,
    /1\.2\.0 targets DSH 0\.2\.2-rc\.5/i,
    /1\.2\.0 主适配 DSH 0\.2\.2-rc\.5/,
    /1\.2\.0 の主対象は DSH 0\.2\.2-rc\.5/,
  ]) {
    doesNotMatch(text, pattern, `${file} must not keep stale current-release 1.2.0 guidance`);
  }
  matches(text, /DSH 0\.2\.2-rc\.5/, `${file} must name the primary DSH target`);
  matches(text, /dsh-purge --doctor \[--json\]/, `${file} must document the diagnostics command`);
  matches(text, /dsh-purge --snapshot \[label\]/, `${file} must document the snapshot command`);
  matches(text, /dsh-purge --snapshots/, `${file} must document snapshot listing`);
  matches(text, /dsh-purge --rollback <id>/, `${file} must document the rollback command`);
  for (const target of targets) {
    assert.ok(text.includes(target), `${file} must document supported target ${target}`);
  }
  for (const pattern of deadOriginalInstallPatterns) {
    doesNotMatch(text, pattern, `${file} must not contain a dead original-repository install URL`);
  }
  matches(text, /dsh plugin --profile web add \./, `${file} must include clone-local Web installation`);
  matches(text, /dsh plugin --profile desktop add \./, `${file} must include clone-local desktop installation`);
  matches(text, forkGuidance[file], `${file} must defer the public fork URL until a new remote exists`);
  for (const pattern of behaviorGuidance[file]) {
    matches(text, pattern, `${file} must document current snapshot and ambiguous drift behavior`);
  }
  for (const pattern of settingsGuidance[file]) {
    matches(text, pattern, `${file} must document settings, prompt activation, Skills reuse, and default-off controlled knowledge`);
  }
  for (const pattern of benchmarkGuidance[file]) {
    matches(text, pattern, `${file} must document benchmark usage, release assets, limitations, and sanitized A/B evidence`);
  }
  const publicInstall = text.match(/^git clone "([^"]+)" "\$DSH_HOME\/plugins\/dsh-purge"$/m);
  assert.ok(publicInstall, `${file} must keep its manual public clone command`);
  assert.equal(publicInstall[1], "https://github.com/wszaxl/dsh-purge-oss.git", `${file} must use the public OSS clone URL`);
  doesNotMatch(text, /github\.com\/YuJunZhiXue\/dsh-purge/i, `${file} must not link to the dead original repository`);
  matches(text, /YuJunZhiXue\/dsh-purge/, `${file} must preserve original attribution text`);
  matches(text, /\[wszaxl\/dsh-purge-oss\]\(https:\/\/github\.com\/wszaxl\/dsh-purge-oss\)/, `${file} must link the public maintenance repository`);
  const downloadStart = text.indexOf("\n## ");
  const downloadEnd = text.indexOf("\n## ", downloadStart + 1);
  const downloadSection = text.slice(downloadStart, downloadEnd);
  for (const asset of [`dsh-purge-${pkg.version}-windows.zip`, `dsh-purge-${pkg.version}-linux-macos.tar.gz`, `dsh-purge-${pkg.version}.tgz`, `dsh-purge-${pkg.version}.zip`]) {
    assert.ok(downloadSection.includes(`https://github.com/wszaxl/dsh-purge-oss/releases/download/v${pkg.version}/${asset}`), `${file} must prominently link directly to ${asset}`);
  }
  assert.ok(downloadSection.includes(`https://github.com/wszaxl/dsh-purge-oss/releases/tag/v${pkg.version}`), `${file} must prominently link to the v${pkg.version} Release page`);
  doesNotMatch(downloadSection, /npmjs\.com\/package\/dsh-purge/, `${file} must not link to an unpublished npm package`);
}

const workflow = read(".github/workflows/release.yml").replace(/\r\n/g, "\n");
matches(workflow, /^on:\n\s+push:\n\s+branches:\n\s+- master\n/m, "pushes to master must trigger CI");
matches(workflow, /^  pull_request:/m, "pull requests must trigger CI");
matches(workflow, /^permissions:\n  contents: read\n\nconcurrency:/m, "workflow-level permissions must grant only contents: read");
doesNotMatch(workflow, /contents:\s*["']?write-all\b/i, "workflow must never grant write-all permissions");
doesNotMatch(workflow, /github\.repository\s*==/, "release must not use a hardcoded repository guard");
doesNotMatch(workflow, /YuJunZhiXue\/dsh-purge/, "release workflow must not depend on the deleted upstream repository");

function jobBlock(name) {
  const marker = `\n  ${name}:\n`;
  const start = workflow.indexOf(marker);
  assert.notEqual(start, -1, `workflow must define the ${name} job`);
  const rest = workflow.slice(start + marker.length);
  const nextJob = rest.search(/^  [A-Za-z0-9_-]+:\n/m);
  return nextJob === -1 ? rest : rest.slice(0, nextJob);
}

const testsJob = jobBlock("tests");
const sqliteJob = jobBlock("sqlite-tests");
const releaseJob = jobBlock("release");
matches(testsJob, /strategy:\n[\s\S]*?matrix:\n\s+os:\s*\[ubuntu-latest, windows-latest\]\n\s+node-version:\s*\[18\.0\.0, 18\]/, "tests must run Ubuntu and Windows on Node 18.0.0 and 18");
matches(testsJob, /runs-on:\s*\$\{\{ matrix\.os \}\}/, "test jobs must use the OS matrix");
matches(testsJob, /- name: Set up Go for workflow linting\n\s+if:\s*matrix\.os == 'ubuntu-latest' && matrix\.node-version == '18'\n\s+uses:\s*actions\/setup-go@v5\n\s+with:\n\s+go-version:\s*'1\.22'/, "workflow linting must use a pinned Go toolchain on one Ubuntu lane");
matches(testsJob, /- name: Install actionlint\n\s+if:\s*matrix\.os == 'ubuntu-latest' && matrix\.node-version == '18'\n\s+shell:\s*bash\n\s+run:\s*\|\n\s+go install github\.com\/rhysd\/actionlint\/cmd\/actionlint@v1\.7\.7/, "CI must install the pinned actionlint release");
matches(testsJob, /- name: Lint GitHub Actions workflows\n\s+if:\s*matrix\.os == 'ubuntu-latest' && matrix\.node-version == '18'\n\s+run:\s*actionlint/, "actionlint must run only on one Ubuntu lane");
doesNotMatch(testsJob, /docker:\/\/rhysd\/actionlint/, "CI must not depend on the unavailable actionlint Docker image");
doesNotMatch(testsJob, /contents:\s*write\b/, "test jobs must not receive repository write permission");
matches(testsJob, /node-version:\s*\$\{\{ matrix\.node-version \}\}/, "CI must exercise every Node 18 matrix entry");
matches(testsJob, /run:\s*npm test -- --summary-json test-summary\.json\n/, "each matrix job must run the full test suite with summary output");
matches(testsJob, /- name: Verify and run host policy benchmark\n\s+if:\s*matrix\.os == 'ubuntu-latest' && matrix\.node-version == '18'\n\s+shell:\s*bash\n\s+run:\s*\|\n\s+npm run bench:verify\n\s+npm run bench -- --suite host-policy-v1 --out artifacts\/benchmark\n/, "one Ubuntu Node 18 CI lane must verify and run the full synthetic benchmark");
matches(testsJob, /run:\s*node scripts\/build-client\.mjs --check\n/, "each matrix job must reject generated client drift");
matches(testsJob, /run:\s*node scripts\/verify-release\.mjs\n/, "each matrix job must verify release consistency");
const syntaxCheckedEntries = [
  "lib/index.js",
  "lib/core.js",
  "lib/loopback.js",
  "lib/reapply.js",
  "lib/diagnostics.js",
  "lib/drift-monitor.js",
  "lib/snapshots.js",
  "lib/restart-journal.js",
  "scripts/run-tests.mjs",
  manifestScript,
  builderScript,
];
for (const entry of syntaxCheckedEntries) {
  assert.ok(testsJob.includes(`node --check ${entry}`), `CI must syntax-check ${entry}`);
}
matches(testsJob, /import '\.\/lib\/index\.js'/, "CI must preserve the plugin import check");
matches(testsJob, /import '\.\/lib\/redteam\/store-core\.js'/, "Node 18 CI must import the RedTeam store without node:sqlite");
matches(testsJob, /import '\.\/lib\/redteam\/schema\.js'/, "Node 18 CI must import the RedTeam schema without node:sqlite");
matches(testsJob, /import '\.\/lib\/redteam\/evidence-ledger\.mjs'/, "Node 18 CI must import the evidence ledger without node:sqlite");
matches(sqliteJob, /runs-on:\s*ubuntu-latest/, "the SQLite lane must run on Ubuntu");
matches(sqliteJob, /node-version:\s*['"]?22['"]?\s*\n/, "the SQLite lane must use Node 22");
matches(sqliteJob, /Require SQLite runtime[\s\S]*import\('node:sqlite'\)[\s\S]*process\.exit\(1\)/, "the SQLite lane must fail before tests when node:sqlite is unavailable");
matches(sqliteJob, /run:\s*npm test -- --summary-json sqlite-test-summary\.json\n/, "the SQLite lane must run the full suite with summary output");
matches(sqliteJob, /run:\s*node scripts\/verify-release\.mjs\n/, "the SQLite lane must verify release consistency");
const v13SyntaxCheckedEntries = [
  "lib/settings.js",
  "lib/prompt-presets.js",
  "lib/loopback.js",
  "lib/redteam/settings.js",
  "lib/redteam/store-core.js",
  "lib/redteam/tools.js",
  "lib/redteam/ui.js",
  "test/settings.test.js",
  "test/prompt-presets.test.js",
  "test/client-surfaces.test.js",
  "test/redteam-settings.test.js",
  "test/redteam-knowledge.test.js",
  "scripts/verify-release.mjs",
];
for (const entry of v13SyntaxCheckedEntries) {
  assert.ok(sqliteJob.includes(`node --check ${entry}`), `the SQLite lane must syntax-check ${entry}`);
}
for (const entry of [
  "lib/settings.js",
  "lib/prompt-presets.js",
  "lib/redteam/settings.js",
  "lib/redteam/store-core.js",
  "lib/redteam/tools.js",
  "lib/redteam/ui.js",
]) {
  assert.ok(sqliteJob.includes(`import './${entry}'`), `the SQLite lane must import-check ${entry}`);
}
matches(sqliteJob, /@deepseek-ai\/dsh-tools/, "the tools import check must provide the host tool factory without installing dependencies");
doesNotMatch(sqliteJob, /gh release|upload-artifact|contents:\s*write\b/i, "the SQLite test lane must not publish or upload release assets");
matches(releaseJob, /needs:\s*\[tests, sqlite-tests\]\n/, "release must wait for both the Node 18 matrix and the Node 22 SQLite lane");
matches(releaseJob, /if:\s*github\.event_name\s*==\s*['"]push['"]/, "release must run only on push events");
matches(releaseJob, /runs-on:\s*ubuntu-latest/, "release packaging must remain on Ubuntu");
matches(releaseJob, /uses:\s*actions\/setup-node@v4\n\s+with:\n\s+node-version:\s*['"]18['"]/, "release packaging must use Node 18 for TAP-compatible tests");
matches(releaseJob, /- name: Verify and run host policy benchmark\n\s+shell:\s*bash\n\s+run:\s*\|\n\s+npm run bench:verify\n\s+npm run bench -- --suite host-policy-v1 --out artifacts\/benchmark\n\s+test -s artifacts\/benchmark\/report\.json\n\s+test -s artifacts\/benchmark\/report\.md\n\s+test -s artifacts\/benchmark\/run-manifest\.json\n/, "release must verify the immutable suite and generate all public benchmark artifacts before packaging");
matches(releaseJob, /^    permissions:\n      contents: write\n    steps:/m, "only the release job may grant contents: write");
matches(releaseJob, /git archive --format=zip/, "release must preserve ZIP packaging");
matches(releaseJob, /manifest="release-manifest\.json"/, "release must use the exact release-manifest.json filename");
doesNotMatch(releaseJob, /dsh-purge-\$\{version\}\.manifest\.json/, "release must not use the old versioned manifest filename");
matches(releaseJob, /npm test -- --summary-json "\$test_summary"/, "release must run tests with summary output before packaging");
matches(releaseJob, /node scripts\/release-manifest\.mjs "\$zip" "\$manifest" --test-summary "\$test_summary"/, "release must generate the manifest from the ZIP and test summary");
matches(releaseJob, /node scripts\/build-release-downloads\.mjs "\$downloads" "\$zip" "\$manifest" "\$benchmark_dir"/, "release must pass the generated benchmark directory to the download-kit builder");
matches(releaseJob, /assets=\([\s\S]*?"\$tgz"[\s\S]*?"\$windows"[\s\S]*?"\$unix"[\s\S]*?"\$zip"[\s\S]*?"\$manifest"[\s\S]*?"\$download_doc"[\s\S]*?"\$sums"[\s\S]*?"report\.json"[\s\S]*?"report\.md"[\s\S]*?"run-manifest\.json"\)/, "release asset list must include kits, npm tarball, source, manifest, download guide, checksums, and public benchmark reports");
doesNotMatch(releaseJob, /results\.json|evidence\.jsonl/, "release assets must exclude raw benchmark results and evidence");
matches(releaseJob, /upload_args=\(\)[\s\S]*?for asset in "\$\{assets\[@\]\}"; do[\s\S]*?upload_args\+=\("\$downloads\/\$asset"\)[\s\S]*?gh release upload "\$tag" "\$\{upload_args\[@\]\}" --clobber/, "release must upload every built asset together");
matches(releaseJob, /download_args=\(\)[\s\S]*?for asset in "\$\{assets\[@\]\}"; do[\s\S]*?download_args\+=\(--pattern "\$asset"\)[\s\S]*?gh release download "\$tag" "\$\{download_args\[@\]\}" --dir "\$verify_dir"/, "release must download every uploaded asset for verification");
matches(releaseJob, /sha256sum -c SHA256SUMS\.txt/, "release must verify every downloaded checksum");
matches(releaseJob, /node scripts\/release-manifest\.mjs --verify "\$verify_dir\/\$zip" "\$verify_dir\/\$manifest" --test-summary "\$test_summary"/, "release must verify uploaded manifest metadata, testCount, and artifact bytes");
matches(releaseJob, /https:\/\/github\.com\/\$\{\{ github\.repository \}\}\/releases\/tag\/\$\{tag\}/, "release output must use the dynamic repository URL");

const publishScript = releaseJob.match(/- name: Publish GitHub Release\n[\s\S]*?^        run: \|\n([\s\S]+)$/m)?.[1] ?? "";
const releaseCheck = publishScript.indexOf('if gh release view "$tag"');
const tagGuard = publishScript.indexOf('if [ "$commit" != "$GITHUB_SHA" ]; then');
const tests = publishScript.indexOf('npm test -- --summary-json "$test_summary"');
const archive = publishScript.indexOf("git archive --format=zip");
const zipIntegrityCheck = publishScript.indexOf('unzip -t "$zip"');
const manifestGeneration = publishScript.indexOf('node scripts/release-manifest.mjs "$zip" "$manifest" --test-summary "$test_summary"');
const downloadBuild = publishScript.indexOf('node scripts/build-release-downloads.mjs "$downloads" "$zip" "$manifest" "$benchmark_dir"');
const upload = publishScript.indexOf('gh release upload "$tag" "${upload_args[@]}" --clobber');
const download = publishScript.indexOf('gh release download "$tag" "${download_args[@]}" --dir "$verify_dir"');
const checksumVerification = publishScript.indexOf('sha256sum -c SHA256SUMS.txt');
const uploadedVerification = publishScript.indexOf('node scripts/release-manifest.mjs --verify "$verify_dir/$zip" "$verify_dir/$manifest" --test-summary "$test_summary"');
const draftCreate = publishScript.indexOf('args=(release create "$tag" --draft');
const draftPublish = publishScript.indexOf('gh release edit "$tag" --draft=false');
const publicMissingGuard = publishScript.indexOf('public release $tag is missing verified assets');
assert.ok(tagGuard !== -1, "an existing version tag must be checked against GITHUB_SHA");
assert.ok(tests > tagGuard, "release must reject a mismatched tag before running packaging tests");
assert.ok(archive > tagGuard, "release must reject a mismatched tag before creating the ZIP");
assert.ok(archive > tests, "release must build the ZIP only after tests produce a summary");
assert.ok(zipIntegrityCheck > archive, "release must check ZIP integrity after building it");
assert.ok(manifestGeneration > zipIntegrityCheck, "release must generate the manifest after checking ZIP integrity");
assert.ok(downloadBuild > manifestGeneration, "release must build download kits after generating the source manifest");
assert.ok(releaseCheck > downloadBuild, "release must build and check every asset before handling an existing release");
const assetCheck = `gh release view "$tag" --json assets --jq '.assets[].name' | grep -Fx "$asset" >/dev/null`;
assert.ok(publishScript.includes(`for asset in "\${assets[@]}"; do`) && publishScript.includes(assetCheck), "an existing release is complete only when every required asset exists");
doesNotMatch(publishScript, /\bexit 0\b/, "an existing release must not exit before downloaded verification");
assert.ok(draftCreate > releaseCheck, "a new release must be created as a draft before upload");
assert.ok(publicMissingGuard > releaseCheck && publicMissingGuard < upload, "an existing public release missing assets must fail before upload or download");
assert.ok(upload > releaseCheck, "a draft release with missing assets must upload them");
const finalAssetCheck = publishScript.lastIndexOf(assetCheck);
assert.ok(finalAssetCheck > upload, "release must confirm every asset exists after any upload");
assert.ok(download > finalAssetCheck, "release must always download every asset after checking it");
assert.ok(checksumVerification > download, "release must verify all downloaded checksums");
assert.ok(uploadedVerification > checksumVerification, "release must verify the downloaded manifest after checksum verification");
assert.ok(draftPublish > uploadedVerification, "a draft release must publish only after downloaded verification succeeds");

const verifySource = fs.readFileSync(fileURLToPath(import.meta.url), "utf8");
matches(verifySource, /Release metadata, documentation, and CI are consistent \(\$\{pkg\.version\}\)/, "release verification must report the actual package version");

console.log(`Release metadata, documentation, and CI are consistent (${pkg.version}).`);

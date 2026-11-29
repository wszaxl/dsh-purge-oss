import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyReleaseManifest } from "./release-manifest.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const version = pkg.version;
const versionToken = "__VERSION__";
const sha256Token = "__SHA256__";
const packageName = `dsh-purge-${version}.tgz`;
const sourceName = `dsh-purge-${version}.zip`;
const windowsName = `dsh-purge-${version}-windows.zip`;
const unixName = `dsh-purge-${version}-linux-macos.tar.gz`;
const windowsRoot = `dsh-purge-${version}-windows`;
const unixRoot = `dsh-purge-${version}-linux-macos`;
const benchmarkPublicNames = ["report.json", "report.md", "run-manifest.json"];
const checksummedNames = [packageName, windowsName, unixName, sourceName, "release-manifest.json", "DOWNLOAD.md", ...benchmarkPublicNames];
const outputNames = [...checksummedNames, "SHA256SUMS.txt"];
const fixedTime = new Date("1985-10-26T08:15:00Z");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new Error(`${command} failed${detail ? `: ${detail}` : ""}`);
  }
  return result.stdout;
}

function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function renderTemplate(name, packageSha256) {
  const source = fs.readFileSync(path.join(repoRoot, "release", name), "utf8");
  assert.ok(source.includes(versionToken), `release/${name} is missing ${versionToken}`);
  const rendered = source.replaceAll(versionToken, version).replaceAll(sha256Token, packageSha256 ?? "");
  assert.doesNotMatch(rendered, /__VERSION__|__SHA256__/, `release/${name} contains an unresolved placeholder`);
  return rendered;
}

function npmPack(destination) {
  const args = ["pack", "--json", "--pack-destination", destination];
  const npmCli = process.env.npm_execpath && fs.existsSync(process.env.npm_execpath)
    ? process.env.npm_execpath
    : path.join(path.dirname(process.execPath), "node_modules", "npm", "bin", "npm-cli.js");
  if (fs.existsSync(npmCli)) {
    run(process.execPath, [npmCli, ...args], { cwd: repoRoot });
  } else if (process.platform === "win32") {
    run("npm", args, { cwd: repoRoot, shell: true });
  } else {
    run("npm", args, { cwd: repoRoot });
  }
  const tarballs = fs.readdirSync(destination).filter((name) => name.endsWith(".tgz"));
  assert.deepEqual(tarballs, [packageName], "npm pack must produce exactly the expected release tarball");
  const tarball = path.join(destination, packageName);
  assert.ok(fs.statSync(tarball).size > 0, "npm pack produced an empty tarball");
  return tarball;
}

function normalizeKitTimestamps(root) {
  const visit = (entry) => {
    fs.utimesSync(entry, fixedTime, fixedTime);
    if (fs.statSync(entry).isDirectory()) {
      for (const name of fs.readdirSync(entry).sort()) visit(path.join(entry, name));
    }
  };
  visit(root);
}

function verifyTarball(tarball) {
  const directory = path.dirname(tarball);
  const filename = path.basename(tarball);
  const listing = run("tar", ["-tzf", filename], { cwd: directory }).split(/\r?\n/);
  assert.ok(listing.includes("package/package.json"), "npm tarball must contain package/package.json");
  const metadata = JSON.parse(run("tar", ["-xOzf", filename, "package/package.json"], { cwd: directory }));
  assert.equal(metadata.name, pkg.name, "npm tarball package name does not match package.json");
  assert.equal(metadata.version, version, "npm tarball package version does not match package.json");
}

function powershellQuote(value) {
  return `'${value.replaceAll("'", "''")}'`;
}

function buildWindowsKit(kitRoot, destination) {
  const archive = path.join(destination, windowsName);
  const required = ["install.ps1", "README.txt", packageName];
  const files = required.map((name) => path.join(kitRoot, name));
  const script = [
    "$ErrorActionPreference = 'Stop'",
    "Add-Type -AssemblyName System.IO.Compression.FileSystem",
    `$files = @(${files.map(powershellQuote).join(", ")})`,
    `Compress-Archive -LiteralPath $files -DestinationPath ${powershellQuote(archive)} -CompressionLevel Optimal`,
    `$archive = [System.IO.Compression.ZipFile]::OpenRead(${powershellQuote(archive)})`,
    "try {",
    `$names = @($archive.Entries | ForEach-Object { $_.FullName.Replace('\\', '/') })`,
    `$required = @(${required.map(powershellQuote).join(", ")})`,
    "foreach ($name in $required) { if ($names -notcontains $name) { throw \"Windows kit missing $name\" } }",
    "} finally { $archive.Dispose() }",
  ].join("\n");
  run("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", script], { cwd: destination });
  assert.ok(fs.statSync(archive).size > 0, "Windows kit archive is empty");
}

function createUnixKit(kitRoot, destination, staging) {
  const archive = path.join(destination, unixName);
  const listing = run("tar", ["-czf", path.relative(staging, archive).replaceAll("\\", "/"), "-C", path.basename(path.dirname(kitRoot)), path.basename(kitRoot)], {
    cwd: staging,
    env: { ...process.env, GZIP: "-n" },
  });
  assert.equal(listing, "", "tar must not emit unexpected output");
  const entries = run("tar", ["-tzf", path.basename(archive)], { cwd: destination }).split(/\r?\n/);
  for (const name of ["install.sh", "README.txt", packageName]) {
    assert.ok(entries.includes(`${unixRoot}/${name}`), `Unix kit missing ${unixRoot}/${name}`);
  }
  assert.ok(fs.statSync(archive).size > 0, "Unix kit archive is empty");
}

function writeChecksums(directory, packageSha256) {
  const lines = checksummedNames.map((name) => {
    const actual = sha256(fs.readFileSync(path.join(directory, name)));
    if (name === packageName) assert.equal(actual, packageSha256, "npm tarball changed while building download kits");
    return `${actual} *${name}`;
  });
  fs.writeFileSync(path.join(directory, "SHA256SUMS.txt"), `${lines.join("\n")}\n`, { mode: 0o644 });
}

function verifyChecksums(directory) {
  const lines = fs.readFileSync(path.join(directory, "SHA256SUMS.txt"), "utf8").trim().split("\n");
  assert.equal(lines.length, checksummedNames.length, "SHA256SUMS.txt must cover every downloadable artifact except itself");
  const seen = new Set();
  for (const line of lines) {
    const match = /^([a-f0-9]{64}) \*(.+)$/.exec(line);
    assert.ok(match, `invalid SHA256SUMS.txt line: ${line}`);
    const [, expected, name] = match;
    assert.ok(checksummedNames.includes(name), `unexpected checksum target: ${name}`);
    assert.equal(seen.has(name), false, `duplicate checksum target: ${name}`);
    seen.add(name);
    assert.equal(sha256(fs.readFileSync(path.join(directory, name))), expected, `checksum verification failed for ${name}`);
  }
  assert.deepEqual([...seen].sort(), [...checksummedNames].sort(), "SHA256SUMS.txt is incomplete");
}

function copyBenchmarkReports(benchmarkDirectory, assets) {
  const directory = path.resolve(benchmarkDirectory);
  for (const name of benchmarkPublicNames) {
    const source = path.join(directory, name);
    assert.ok(fs.existsSync(source) && fs.statSync(source).isFile() && fs.statSync(source).size > 0, `public benchmark asset is missing or empty: ${name}`);
    fs.copyFileSync(source, path.join(assets, name));
  }
  const report = JSON.parse(fs.readFileSync(path.join(assets, "report.json"), "utf8"));
  assert.equal(report.metrics?.redactionFailures, 0, "public benchmark report must have redactionFailures=0");
}

function buildReleaseDownloads(outputDirectory, sourceZip, manifestPath, benchmarkDirectory) {
  const output = path.resolve(outputDirectory);
  const source = path.resolve(sourceZip);
  const manifest = path.resolve(manifestPath);
  assert.equal(path.basename(source), sourceName, `source ZIP must be named ${sourceName}`);
  verifyReleaseManifest(source, manifest);
  if (fs.existsSync(output) && (!fs.statSync(output).isDirectory() || fs.readdirSync(output).length !== 0)) {
    throw new Error(`output directory must be empty: ${output}`);
  }

  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-downloads-"));
  try {
    const assets = path.join(staging, "assets");
    const kits = path.join(staging, "kits");
    const windowsKit = path.join(kits, windowsRoot);
    const unixKit = path.join(kits, unixRoot);
    for (const directory of [assets, windowsKit, unixKit]) fs.mkdirSync(directory, { recursive: true });

    const tarball = npmPack(assets);
    verifyTarball(tarball);
    const packageSha256 = sha256(fs.readFileSync(tarball));
    for (const kit of [windowsKit, unixKit]) fs.copyFileSync(tarball, path.join(kit, packageName));
    fs.writeFileSync(path.join(windowsKit, "install.ps1"), renderTemplate("install.ps1", packageSha256), { mode: 0o644 });
    fs.writeFileSync(path.join(windowsKit, "README.txt"), renderTemplate("README-windows.txt"), { mode: 0o644 });
    fs.writeFileSync(path.join(unixKit, "install.sh"), renderTemplate("install.sh", packageSha256), { mode: 0o755 });
    fs.writeFileSync(path.join(unixKit, "README.txt"), renderTemplate("README-unix.txt"), { mode: 0o644 });
    normalizeKitTimestamps(kits);

    if (process.platform === "win32") buildWindowsKit(windowsKit, assets);
    else run("zip", ["-q", path.join(assets, windowsName), "install.ps1", "README.txt", packageName], { cwd: windowsKit });
    createUnixKit(unixKit, assets, staging);

    fs.copyFileSync(source, path.join(assets, sourceName));
    fs.copyFileSync(manifest, path.join(assets, "release-manifest.json"));
    copyBenchmarkReports(benchmarkDirectory, assets);
    fs.writeFileSync(path.join(assets, "DOWNLOAD.md"), renderTemplate("DOWNLOAD.md"), { mode: 0o644 });
    writeChecksums(assets, packageSha256);
    verifyChecksums(assets);
    assert.deepEqual(fs.readdirSync(assets).sort(), [...outputNames].sort(), "generated release asset set is incomplete or unexpected");

    fs.mkdirSync(output, { recursive: true });
    for (const name of outputNames) fs.copyFileSync(path.join(assets, name), path.join(output, name));
    console.log(`Built and verified ${outputNames.length} release assets in ${output}`);
  } finally {
    fs.rmSync(staging, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
}

function main(args) {
  if (args.length !== 4) {
    throw new Error("usage: build-release-downloads.mjs <output-directory> <source-zip> <release-manifest.json> <benchmark-directory>");
  }
  buildReleaseDownloads(...args);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main(process.argv.slice(2));
  } catch (error) {
    console.error(`build-release-downloads: ${error.message}`);
    process.exitCode = 1;
  }
}

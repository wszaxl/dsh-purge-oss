import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const testRoot = path.join(repoRoot, "test");
const usage = "usage: run-tests.mjs [test-scope] [--summary-json <file>]";
const args = process.argv.slice(2);
let scope = "";
let summaryPath;

for (let index = 0; index < args.length; index += 1) {
  const arg = args[index];
  if (arg === "--summary-json") {
    if (summaryPath !== undefined) throw new Error(`${usage}\n--summary-json may only be specified once`);
    const file = args[index + 1];
    if (!file || file.startsWith("--")) throw new Error(`${usage}\n--summary-json requires a file path`);
    summaryPath = path.resolve(file);
    index += 1;
  } else if (arg.startsWith("-") || scope) {
    throw new Error(usage);
  } else {
    scope = arg;
  }
}

const scopeRoot = scope ? path.resolve(testRoot, scope) : testRoot;
if (scopeRoot !== testRoot && !scopeRoot.startsWith(`${testRoot}${path.sep}`)) {
  throw new Error(`Test scope must stay inside ${testRoot}`);
}

function discoverTests(directory) {
  const files = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...discoverTests(entryPath));
    else if (entry.isFile() && entry.name.endsWith(".test.js")) files.push(entryPath);
  }
  return files;
}

function parseTapTotals(output, testFile) {
  const fields = ["tests", "pass", "fail", "skipped"];
  const totals = {};
  let inSummary = false;
  for (const line of output.split(/\r?\n/)) {
    const match = /^# (tests|pass|fail|skipped)\s+(\d+)\s*$/.exec(line);
    if (match) {
      if (Object.hasOwn(totals, match[1])) {
        throw new Error(`TAP totals contain a duplicate ${match[1]} count from ${testFile}`);
      }
      inSummary = true;
      totals[match[1]] = Number(match[2]);
    } else if (inSummary && line.trim() && !line.startsWith("# ")) {
      throw new Error(`TAP totals must form one terminal summary block in ${testFile}`);
    }
  }
  for (const field of fields) {
    if (!Number.isSafeInteger(totals[field])) {
      throw new Error(`TAP totals are missing a valid ${field} count from ${testFile}`);
    }
  }
  if (totals.pass + totals.fail + totals.skipped !== totals.tests) {
    throw new Error(`TAP totals from ${testFile} must satisfy pass + fail + skipped === tests`);
  }
  return totals;
}

const testFiles = discoverTests(scopeRoot).sort();
if (testFiles.length === 0) throw new Error(`No *.test.js files found under ${scopeRoot}`);

const totals = { tests: 0, pass: 0, fail: 0, skipped: 0 };
let exitStatus = 0;
let summaryReady = summaryPath !== undefined;

// Execute sorted files directly so the launcher does not depend on shell globs or the Node test runner.
for (const testFile of testFiles) {
  const result = spawnSync(process.execPath, [testFile], {
    cwd: repoRoot,
    stdio: summaryPath ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error) throw result.error;
  if (summaryPath) {
    process.stdout.write(result.stdout ?? "");
    process.stderr.write(result.stderr ?? "");
    try {
      const fileTotals = parseTapTotals(result.stdout ?? "", testFile);
      for (const field of Object.keys(totals)) totals[field] += fileTotals[field];
    } catch (error) {
      console.error(`run-tests: ${error.message}`);
      summaryReady = false;
      if (exitStatus === 0) exitStatus = result.status || 1;
      break;
    }
  }
  if (result.status !== 0) {
    exitStatus = result.status ?? 1;
    break;
  }
}

if (summaryPath && summaryReady) {
  try {
    fs.writeFileSync(summaryPath, `${JSON.stringify(totals, null, 2)}\n`, { mode: 0o644 });
  } catch (error) {
    console.error(`run-tests: cannot write test summary ${summaryPath}: ${error.message}`);
    if (exitStatus === 0) exitStatus = 1;
  }
}
process.exitCode = exitStatus;

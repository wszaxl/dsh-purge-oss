import fs from "node:fs";
import path from "node:path";

const FULL_FILE_LIMIT = 64 * 1024;
const CONTEXT_BEFORE = 2048;
const CONTEXT_AFTER = 2048;
const MERGE_GAP = 512;
const BAK_SUFFIX = ".dshpurge.bak";
const PREDECESSOR_IDS = {
  2: [1],
  3: [1],
  46: [45],
  84: [83],
  88: [87],
  92: [83],
};

function usage() {
  return [
    "Usage: node test/helpers/capture-fixtures.mjs --host-root <resources/app> --out <fixture.json>",
    "",
    "Reads official .dshpurge.bak originals when present and writes portable per-file patch fixtures.",
  ].join("\n");
}

function parseArgs(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg !== "--host-root" && arg !== "--out") throw new Error(`Unknown argument: ${arg}\n${usage()}`);
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${arg}\n${usage()}`);
    options[arg === "--host-root" ? "hostRoot" : "out"] = value;
  }
  if (!options.hostRoot || !options.out) throw new Error(usage());
  return options;
}

function slash(value) {
  return String(value).replace(/\\/g, "/");
}

function isInside(parent, child) {
  const relative = path.relative(parent, child);
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function realPathIfPresent(file) {
  try {
    return fs.realpathSync(file);
  } catch {
    return "";
  }
}

function compareText(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

function portablePathOf(realHostRoot, file) {
  return slash(path.relative(realHostRoot, realPathIfPresent(file) || file));
}

function nearestExistingParent(file) {
  let current = path.resolve(file);
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) throw new Error(`No existing parent for output path: ${file}`);
    current = parent;
  }
  return current;
}

function assertOutputOutsideHost(out, realHostRoot) {
  const parent = nearestExistingParent(path.dirname(out));
  const resolvedParents = [fs.realpathSync(parent)];
  if (fs.existsSync(out)) resolvedParents.push(fs.realpathSync(out));
  if (resolvedParents.some((candidate) => isInside(realHostRoot, candidate))) {
    throw new Error("Fixture output must stay outside the installed host root");
  }
}

function isNonEmptyFile(file) {
  try {
    return fs.statSync(file).isFile() && fs.statSync(file).size > 0;
  } catch {
    return false;
  }
}

function discoverAiBase(hostRoot) {
  const candidates = [
    path.join(hostRoot, "dsh", "node_modules", "@deepseek-ai"),
    path.join(hostRoot, "node_modules", "@deepseek-ai"),
    hostRoot,
  ];
  const aiBase = candidates.find((candidate) => fs.existsSync(path.join(candidate, "dsh-base")));
  if (!aiBase) throw new Error(`Cannot locate @deepseek-ai package root under ${hostRoot}`);
  return aiBase;
}

function replacementsOf(patch) {
  if (Array.isArray(patch.replacements)) return patch.replacements;
  return (patch.patterns ?? []).map((pattern) => ({ pattern, replace: patch.replace }));
}

function probesOf(patch) {
  const probes = [];
  if (Array.isArray(patch.probe)) probes.push(...patch.probe);
  else if (patch.probe) probes.push(patch.probe);
  for (const replacement of replacementsOf(patch)) {
    if (replacement.insertProbe) probes.push(replacement.insertProbe);
  }
  return probes;
}

function globalPattern(pattern) {
  const flags = String(pattern.flags || "").replace("g", "") + "g";
  return new RegExp(pattern.source, flags);
}

function matchRanges(text, pattern) {
  if (typeof pattern === "string") {
    if (!pattern) return [];
    const ranges = [];
    let from = 0;
    while (from <= text.length) {
      const start = text.indexOf(pattern, from);
      if (start < 0) break;
      ranges.push([start, start + pattern.length]);
      from = start + Math.max(1, pattern.length);
    }
    return ranges;
  }
  if (!(pattern instanceof RegExp)) return [];
  const regex = globalPattern(pattern);
  regex.lastIndex = 0;
  const ranges = [];
  for (const match of text.matchAll(regex)) {
    ranges.push([match.index, match.index + match[0].length]);
  }
  return ranges;
}

function mergeWindows(windows) {
  const sorted = windows
    .map(([start, end]) => [Math.max(0, start), Math.min(Number.MAX_SAFE_INTEGER, end)])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const merged = [];
  for (const window of sorted) {
    const previous = merged[merged.length - 1];
    if (previous && window[0] <= previous[1] + MERGE_GAP) previous[1] = Math.max(previous[1], window[1]);
    else merged.push([...window]);
  }
  return merged;
}

function captureText(text, patch, file) {
  const matches = replacementsOf(patch).flatMap((replacement) => matchRanges(text, replacement.pattern));
  if (matches.length === 0) return { text: "", full: false, matchCount: 0, windowCount: 0 };

  // Small files, YAML, and probe-bearing files stay verbatim. #42 has whole-file
  // preprocessing (duplicate collapse and stale-call rewrite), so it also stays whole.
  const full = text.length <= FULL_FILE_LIMIT || /\.ya?ml$/i.test(file) || probesOf(patch).length > 0 || patch.id === 42;
  if (full) return { text, full: true, matchCount: matches.length, windowCount: 1 };

  const windows = matches.map(([start, end]) => [
    Math.max(0, start - CONTEXT_BEFORE),
    Math.min(text.length, end + CONTEXT_AFTER),
  ]);
  for (const probe of probesOf(patch)) {
    for (const [start, end] of matchRanges(text, probe)) {
      windows.push([Math.max(0, start - CONTEXT_BEFORE), Math.min(text.length, end + CONTEXT_AFTER)]);
    }
  }
  const merged = mergeWindows(windows);
  return {
    text: merged.map(([start, end]) => text.slice(start, end)).join("\n\n"),
    full: false,
    matchCount: matches.length,
    windowCount: merged.length,
  };
}

function targetPathsOf(targets, key) {
  const value = targets[key];
  if (Array.isArray(value)) return value;
  return value ? [value] : [];
}

function assertPortableFixture(fixtures, forbiddenRoots) {
  for (const [patchId, fixture] of Object.entries(fixtures)) {
    for (const entry of fixture.files) {
      if (path.posix.isAbsolute(entry.file) || path.win32.isAbsolute(entry.file)) {
        throw new Error(`Fixture #${patchId} contains an absolute file field: ${entry.file}`);
      }
      if (/(?:^|[\s"'`=([{])(?![A-Za-z]:[\\/]+\.{3}(?:[^A-Za-z0-9_]|$))[A-Za-z]:[\\/]/.test(entry.text)) {
        throw new Error(`Fixture #${patchId} contains an absolute Windows path in ${entry.file}`);
      }
      if (/(?:^|[\s"'`=([{])\/(?:Users|home|root)\//.test(entry.text)) {
        throw new Error(`Fixture #${patchId} contains an absolute POSIX home path in ${entry.file}`);
      }
    }
  }
  const serialized = JSON.stringify(fixtures);
  const normalized = serialized.replace(/\\/g, "/").toLowerCase();
  for (const root of forbiddenRoots) {
    const portableRoot = slash(root).replace(/\/$/, "").toLowerCase();
    if (portableRoot && normalized.includes(portableRoot)) {
      throw new Error(`Fixture contains an absolute host path under ${root}`);
    }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  const hostRoot = path.resolve(options.hostRoot);
  const out = path.resolve(options.out);
  if (!fs.existsSync(hostRoot) || !fs.statSync(hostRoot).isDirectory()) {
    throw new Error(`Host root is not a directory: ${hostRoot}`);
  }
  const realHostRoot = fs.realpathSync(hostRoot);
  assertOutputOutsideHost(out, realHostRoot);

  const installRoot = path.dirname(path.dirname(hostRoot));
  const desktopExecutable = ["DeepSeek Harness.exe", "deepseek-harness.exe"]
    .map((name) => path.join(installRoot, name))
    .find((file) => fs.existsSync(file));
  if (desktopExecutable) {
    // targetFiles uses the current surface for pi-ai and the desktop shell. Pin both
    // to this authorized installation instead of discovering or reading another host.
    process.env.DSH_SURFACE = "desktop";
    process.env.DSH_DESKTOP_INSTALL = installRoot;
  }

  const { ALL_PATCHES, applyReplacementsToText, filePatchOutcome, patchFileKeysForTargets, targetFiles } = await import(new URL("../../lib/core.js", import.meta.url));
  const patchById = new Map(ALL_PATCHES.map((patch) => [patch.id, patch]));
  const aiBase = discoverAiBase(hostRoot);
  const targets = targetFiles(aiBase, path.join(hostRoot, ".dsh-purge-fixture-home"));
  const fixtures = {};
  const backupFiles = new Set();
  const currentFiles = new Set();
  const skippedPatchIds = [];
  const retiredSkippedPatchIds = [];
  const softSettleSkippedPatchIds = [];
  const derivedPatchIds = [];
  let fileEntries = 0;
  let applicableFiles = 0;
  let skippedFiles = 0;
  let emptyNoSourceFiles = 0;
  let assertedNoActionFiles = 0;
  let softSettleEmptyFiles = 0;
  let optionalAbsentFiles = 0;
  let unexplainedEmptyFiles = 0;
  let derivedFixtureEntries = 0;
  let fullFileCaptures = 0;
  let windowedCaptures = 0;

  for (const patch of ALL_PATCHES) {
    const entries = [];
    const seenFiles = new Set();
    const predecessorIds = PREDECESSOR_IDS[patch.id] ?? [];
    for (const key of patchFileKeysForTargets(patch, targets)) {
      const safePaths = targetPathsOf(targets, key).filter((file) => {
        const realFile = realPathIfPresent(file);
        return realFile && isInside(realHostRoot, realFile);
      }).sort((a, b) => compareText(portablePathOf(realHostRoot, a), portablePathOf(realHostRoot, b)));
      if (safePaths.length === 0) {
        entries.push({ file: String(key), text: "", source: "absent" });
        continue;
      }
      for (const file of safePaths) {
        const portableFile = portablePathOf(realHostRoot, file);
        if (seenFiles.has(portableFile)) continue;
        seenFiles.add(portableFile);

        const backup = `${file}${BAK_SUFFIX}`;
        const useBackup = isNonEmptyFile(backup) && isInside(realHostRoot, realPathIfPresent(backup));
        const source = useBackup ? backup : file;
        if (useBackup) backupFiles.add(path.resolve(file));
        else currentFiles.add(path.resolve(file));

        let original = fs.readFileSync(source, "utf8").replace(/\r\n/g, "\n");
        for (const predecessorId of predecessorIds) {
          const predecessor = patchById.get(predecessorId);
          const applied = applyReplacementsToText(original, predecessor, portableFile);
          if (applied.hitMismatch || !applied.changed) {
            throw new Error(`Patch #${patch.id} requires changed predecessor #${predecessorId}: ${portableFile}`);
          }
          original = applied.text;
        }

        const captured = captureText(original, patch, portableFile);
        const outcome = filePatchOutcome(captured.text || original, patch, portableFile);
        const noAction = outcome === "applied" || outcome === "skipped";
        const sourceKind = predecessorIds.length > 0 ? "derived" : "original";
        if (!captured.text) {
          if (noAction && !patch.softSettle) {
            entries.push({ file: portableFile, text: original, source: "no-action" });
            fullFileCaptures += 1;
          } else {
            entries.push({
              file: portableFile,
              text: "",
              source: noAction ? "no-action" : "no-match",
            });
          }
          continue;
        }
        if (outcome !== "pending" && !noAction) {
          throw new Error(`Patch #${patch.id} capture is ${outcome}, expected pending: ${portableFile}`);
        }
        entries.push({
          file: portableFile,
          text: captured.text,
          source: noAction ? "no-action" : sourceKind,
          ...(predecessorIds.length > 0 ? { predecessors: predecessorIds } : {}),
        });
        if (captured.full) fullFileCaptures += 1;
        else windowedCaptures += 1;
      }
    }
    const hasText = entries.some((entry) => entry.text);
    const retained = hasText
      ? entries.filter((entry) => entry.text || entry.source !== "absent" || patch.optional || patch.softSettle)
      : entries;
    if (retained.length > 0) entries.splice(0, entries.length, ...retained);
    if (entries.length === 0) entries.push({ file: String(patchFileKeysForTargets(patch, targets)[0]), text: "", source: "absent" });
    entries.sort((a, b) => compareText(a.file, b.file));
    fixtures[String(patch.id)] = {
      files: entries,
      ...(predecessorIds.length > 0 ? { predecessors: predecessorIds } : {}),
    };
    fileEntries += entries.length;
    for (const entry of entries) {
      if (predecessorIds.length > 0) derivedFixtureEntries += 1;
      if (entry.source === "no-action") assertedNoActionFiles += 1;
      if (entry.text) {
        applicableFiles += 1;
        continue;
      }
      emptyNoSourceFiles += 1;
      if (entry.source === "absent" && patch.optional) {
        skippedFiles += 1;
        optionalAbsentFiles += 1;
      } else if (patch.softSettle) {
        softSettleEmptyFiles += 1;
      } else if (entry.source !== "no-action") {
        unexplainedEmptyFiles += 1;
      }
    }
    if (entries.every((entry) => !entry.text && entry.source === "absent" && patch.optional)) {
      skippedPatchIds.push(patch.id);
      if (patch.retired) retiredSkippedPatchIds.push(patch.id);
    }
    if (patch.softSettle && entries.every((entry) => !entry.text)) softSettleSkippedPatchIds.push(patch.id);
    if (predecessorIds.length > 0) derivedPatchIds.push(patch.id);
  }

  const serialized = `${JSON.stringify(fixtures, null, 2)}\n`;
  assertPortableFixture(fixtures, [realHostRoot, installRoot, aiBase]);
  assertOutputOutsideHost(out, realHostRoot);
  fs.mkdirSync(path.dirname(out), { recursive: true });
  assertOutputOutsideHost(out, realHostRoot);
  const temporary = `${out}.${process.pid}.${Date.now()}.tmp`;
  let temporaryCreated = false;
  try {
    fs.writeFileSync(temporary, serialized, { encoding: "utf8", flag: "wx" });
    temporaryCreated = true;
    fs.renameSync(temporary, out);
  } finally {
    if (temporaryCreated) fs.rmSync(temporary, { force: true });
  }

  console.log(JSON.stringify({
    patchCount: ALL_PATCHES.length,
    fixtureEntries: Object.keys(fixtures).length,
    fileEntries,
    applicableFiles,
    skippedFiles,
    emptyNoSourceFiles,
    assertedNoActionFiles,
    softSettleEmptyFiles,
    optionalAbsentFiles,
    unexplainedEmptyFiles,
    derivedFixtureEntries,
    skippedPatchIds,
    retiredSkippedPatchIds,
    softSettleSkippedPatchIds,
    derivedPatchIds,
    backupFilesUsed: backupFiles.size,
    currentFilesUsed: currentFiles.size,
    fullFileCaptures,
    windowedCaptures,
  }, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});

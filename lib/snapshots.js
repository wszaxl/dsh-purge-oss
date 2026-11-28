import fs from "node:fs";
import path from "node:path";
import { createHash, randomBytes } from "node:crypto";
import * as core from "./core.js";
import { withOperationLock } from "./operation-lock.js";

const SCHEMA_VERSION = 1;

const sha256 = (buffer) => createHash("sha256").update(buffer).digest("hex");
const normalizeId = (value) => String(value || "").trim();
const validId = (id) => /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(id);
const fileKey = (value) => {
  const normalized = path.normalize(value);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
};
const validVersion = (value) => /^[A-Za-z0-9][A-Za-z0-9._+-]{0,79}$/.test(value);

function isInside(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (
    relative !== ".." &&
    !relative.startsWith(`..${path.sep}`) &&
    !path.isAbsolute(relative)
  );
}

function assertInside(root, candidate) {
  if (!isInside(path.resolve(root), path.resolve(candidate))) {
    throw new Error("snapshot entry escapes its captured root");
  }
}

function realRoot(root) {
  try {
    return fs.realpathSync.native(root);
  } catch {
    return "";
  }
}

function rootId(kind, root, version) {
  return createHash("sha256").update(`${fileKey(root)}\0${version}`).digest("hex");
}

function pluginVersion() {
  try {
    const value = String(JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).version || "");
    return validVersion(value) ? value : "unknown";
  } catch {
    return "unknown";
  }
}

function hostVersion(aiBase, root) {
  const value = core.readHostVersion(aiBase)?.version || core.readHostVersion(root)?.version || "";
  return validVersion(value) ? value : "unknown";
}

function sanitizeLabel(value) {
  const label = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").trim();
  if (/[\\/]/.test(label)) return "[redacted path]";
  return label.slice(0, 120);
}

function assertAllowedKeys(value, allowed, message) {
  if (Object.keys(value).some((key) => !allowed.includes(key))) throw new Error(message);
}

function storageRoot(dshHome) {
  return path.join(realRoot(dshHome) || path.resolve(dshHome), "dsh-purge", "snapshots");
}

function snapshotDir(dshHome, id) {
  return path.join(storageRoot(dshHome), id);
}

const statIdentity = (stat) => ({ dev: stat.dev, ino: stat.ino });
const sameIdentity = (left, right) => Boolean(left && right && left.dev === right.dev && left.ino === right.ino);

function pathComponents(root, target) {
  const resolvedRoot = path.resolve(root);
  const resolvedTarget = path.resolve(target);
  assertInside(resolvedRoot, resolvedTarget);
  const parts = path.relative(resolvedRoot, resolvedTarget).split(path.sep).filter(Boolean);
  const components = [resolvedRoot];
  for (const part of parts) components.push(path.join(components[components.length - 1], part));
  return components;
}

/** Capture dev/ino for the root and every component, without following links. */
function inspectPathIdentity(root, target, { allowMissing = false } = {}) {
  const components = pathComponents(root, target);
  const identity = new Map();
  for (let index = 0; index < components.length; index += 1) {
    const current = components[index];
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (allowMissing && index > 0 && error.code === "ENOENT") {
        for (const missing of components.slice(index)) identity.set(missing, null);
        return identity;
      }
      throw error;
    }
    if (stat.isSymbolicLink()) throw new Error("refusing to use a symlinked snapshot or host path");
    if (index < components.length - 1 && !stat.isDirectory()) {
      throw new Error("snapshot or host path contains a non-directory component");
    }
    identity.set(current, statIdentity(stat));
  }
  return identity;
}

function assertPathIdentity(root, target, identity, { allowMissing = false } = {}) {
  const components = pathComponents(root, target);
  for (let index = 0; index < components.length; index += 1) {
    const current = components[index];
    if (!identity.has(current)) throw new Error("snapshot path identity was not recorded");
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      if (allowMissing && identity.get(current) === null && error.code === "ENOENT") continue;
      throw new Error(`snapshot path identity changed: ${current}`, { cause: error });
    }
    if (identity.get(current) === null || !sameIdentity(identity.get(current), stat)) {
      throw new Error(`snapshot path identity changed: ${current}`);
    }
    if (stat.isSymbolicLink()) throw new Error("refusing to use a symlinked snapshot or host path");
    if (index < components.length - 1 && !stat.isDirectory()) {
      throw new Error("snapshot or host path contains a non-directory component");
    }
  }
}

function assertNoSymlinkComponents(root, target, options = {}) {
  inspectPathIdentity(root, target, options);
}

function readFileAtRoot(root, file, identity) {
  assertPathIdentity(root, file, identity, { allowMissing: true });
  // Residual Windows race: Node/Windows exposes neither O_NOFOLLOW nor a
  // directory-handle-based open/rename API here. lstat + fstat and the immediate
  // rechecks reject observed swaps, but a hostile process can still replace a
  // directory component between the final lstat and the path-based syscall.
  if (identity.get(path.resolve(file)) === null) return null;
  const flags = fs.constants.O_RDONLY | (Number.isInteger(fs.constants.O_NOFOLLOW) ? fs.constants.O_NOFOLLOW : 0);
  const fd = fs.openSync(file, flags);
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || !sameIdentity(identity.get(path.resolve(file)), stat)) {
      throw new Error(`snapshot file identity changed before read: ${file}`);
    }
    const buffer = fs.readFileSync(fd);
    return { buffer, stat, hash: sha256(buffer) };
  } finally {
    fs.closeSync(fd);
  }
}

function ensureSafeDirectories(root, directory, created = []) {
  const resolvedRoot = path.resolve(root);
  const resolvedDirectory = path.resolve(directory);
  assertInside(resolvedRoot, resolvedDirectory);
  const currentRootIdentity = inspectPathIdentity(resolvedRoot, resolvedRoot);
  const parts = path.relative(resolvedRoot, resolvedDirectory).split(path.sep).filter(Boolean);
  let current = resolvedRoot;
  for (const part of parts) {
    current = path.join(current, part);
    let made = false;
    try {
      fs.mkdirSync(current);
      made = true;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
    }
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error("refusing to create directories through a symlink");
    }
    if (made) created.push({ path: current, identity: statIdentity(stat) });
    assertPathIdentity(resolvedRoot, resolvedRoot, currentRootIdentity);
  }
  return currentRootIdentity;
}

function cleanupCreatedDirectories(created) {
  const failures = [];
  for (const directory of [...created].reverse()) {
    try {
      const stat = fs.lstatSync(directory.path);
      if (!sameIdentity(directory.identity, stat)) {
        failures.push(`${directory.path}: directory identity changed before cleanup`);
        continue;
      }
      if (!stat.isDirectory() || stat.isSymbolicLink()) continue;
      fs.rmdirSync(directory.path);
    } catch (error) {
      if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes(error.code)) failures.push(`${directory.path}: ${error.message}`);
    }
  }
  return failures;
}

function existingFileRecord(root, file) {
  const resolvedFile = path.resolve(file);
  const lexicalInside = isInside(path.resolve(root), resolvedFile);
  let real;
  try {
    real = fs.realpathSync.native(file);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (!lexicalInside) {
    if (process.platform !== "win32") throw new Error("snapshot entry escapes its captured root");
    assertInside(root, real);
    inspectPathIdentity(path.parse(resolvedFile).root, resolvedFile);
  }
  const identityTarget = lexicalInside ? resolvedFile : real;
  const identity = inspectPathIdentity(root, identityTarget, { allowMissing: true });
  if (identity.get(path.resolve(identityTarget)) === null) return null;
  let stat;
  try {
    stat = fs.statSync(real);
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  if (!isInside(path.resolve(root), path.resolve(real))) {
    throw new Error("patch target escapes its captured root");
  }
  if (!stat.isFile()) throw new Error("patch target is not a regular file");
  if (!sameIdentity(identity.get(path.resolve(identityTarget)), stat)) throw new Error("patch target identity changed during capture");
  return { real, stat, identity: inspectPathIdentity(root, real) };
}

function portableRelativePath(value) {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0") || value.includes("\\")) {
    throw new Error("snapshot file path is invalid");
  }
  if (path.posix.isAbsolute(value) || path.win32.isAbsolute(value)) {
    throw new Error("snapshot file path must be relative");
  }
  const parts = value.split("/");
  if (parts.some((part) => !part || part === "." || part === ".." || part.includes(":"))) {
    throw new Error("snapshot file path is invalid");
  }
  return parts.join("/");
}

function resolveAiBases(aiBases) {
  if (aiBases === undefined) return core.enumeratePatchAiBases({ discover: false });
  if (!Array.isArray(aiBases)) throw new TypeError("aiBases must be an array");
  return aiBases.map((value) => {
    if (typeof value !== "string" || !value.trim()) throw new TypeError("aiBases must contain non-empty paths");
    return value;
  });
}

function hostRoot(aiBase) {
  const real = realRoot(aiBase);
  if (!real) return null;
  try {
    if (!fs.statSync(real).isDirectory()) return null;
  } catch {
    return null;
  }
  // Mirror core.packageRootFromAiBase so source-checkout targets outside
  // node_modules/@deepseek-ai still have one contained, restorable host root.
  try {
    const base = fs.realpathSync.native(path.join(real, "dsh-base"));
    const candidate = path.resolve(base, "../../..");
    const parsed = path.parse(candidate).root;
    if (
      candidate !== parsed &&
      isInside(candidate, real) &&
      fs.statSync(candidate).isDirectory() &&
      fs.statSync(path.join(candidate, "packages")).isDirectory()
    ) return candidate;
  } catch {
    // No source-checkout root; try npm/desktop layout markers next.
  }
  // Unpacked desktop shells live above @deepseek-ai and are patch targets too.
  // Probe only a bounded ancestor chain, and require the shell layout markers
  // so an unrelated package.json or dsh/ directory cannot widen the root.
  let candidate = real;
  for (let depth = 0; depth < 8; depth += 1) {
    try {
      const shellFiles = [path.join(candidate, "lib", "main.js"), path.join(candidate, "main.js")];
      if (
        fs.statSync(candidate).isDirectory() &&
        fs.statSync(path.join(candidate, "dsh")).isDirectory() &&
        shellFiles.some((file) => {
          try {
            return fs.statSync(file).isFile();
          } catch {
            return false;
          }
        })
      ) return candidate;
    } catch {
      // Missing or inaccessible markers do not identify a desktop app root.
    }
    const parent = path.dirname(candidate);
    if (parent === candidate) break;
    candidate = parent;
  }
  return real;
}

function collectTargets(aiBases, dshHome) {
  const roots = new Map();
  const files = new Map();
  const addRoot = (kind, root, version) => {
    const id = rootId(kind, root, version);
    const existing = roots.get(id);
    if (existing) return existing;
    for (const other of roots.values()) {
      if (isInside(root, other.path) || isInside(other.path, root)) {
        throw new Error(`snapshot roots are duplicate or ambiguous: ${kind} and ${other.kind}`);
      }
    }
    const record = { id, kind, version, path: root };
    roots.set(id, record);
    return record;
  };
  const addTargets = (targets, root, selectedRoots) => {
    for (const value of Object.values(targets)) {
      const candidates = Array.isArray(value) ? value : [value];
      for (const candidate of candidates) {
        if (!candidate) continue;
        if (!isInside(root.path, candidate)) {
          let real;
          try {
            real = fs.realpathSync.native(candidate);
          } catch (error) {
            if (error.code === "ENOENT") continue;
            throw error;
          }
          const selectedElsewhere = !isInside(root.path, real) && selectedRoots.some(
            (selected) => selected !== root.path && isInside(selected, real),
          );
          if (selectedElsewhere) continue;
          if (!isInside(root.path, real)) throw new Error("patch target escapes its captured root");
        }
        const record = existingFileRecord(root.path, candidate);
        if (!record || core.isUserProfilePatchFile(record.real)) continue;
        const keyForFile = fileKey(record.real);
        if (files.has(keyForFile)) continue;
        const relative = portableRelativePath(path.relative(root.path, record.real).split(path.sep).join("/"));
        files.set(keyForFile, { root, file: record.real, stat: record.stat, identity: record.identity, path: relative });
      }
    }
  };

  const hostBases = [];
  for (const aiBase of aiBases) {
    const rootPath = hostRoot(aiBase);
    if (!rootPath) continue;
    const root = addRoot("host", rootPath, hostVersion(aiBase, rootPath));
    hostBases.push({ aiBase, root });
  }

  const statePath = realRoot(dshHome);
  const state = statePath ? addRoot("state", statePath, pluginVersion()) : null;
  const selectedRoots = [...roots.values()].map((entry) => entry.path);
  for (const { aiBase, root } of hostBases) addTargets(core.targetFiles(aiBase, dshHome), root, selectedRoots);
  if (state) {
    for (const { aiBase } of hostBases) addTargets(core.targetFiles(aiBase, dshHome), state, selectedRoots);
  }
  const capturedFiles = [...files.values()];
  const capturedRootIds = new Set(capturedFiles.map((entry) => entry.root.id));
  return {
    roots: [...roots.values()].filter((entry) => capturedRootIds.has(entry.id)),
    files: capturedFiles,
  };
}

function newSnapshotId() {
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `${stamp}-${randomBytes(4).toString("hex")}`;
}

function assertComponentIdentity(root, target, identity) {
  const components = pathComponents(root, target);
  for (const current of components.slice(0, -1)) {
    if (!identity.has(current)) throw new Error("snapshot component identity was not recorded");
    let stat;
    try {
      stat = fs.lstatSync(current);
    } catch (error) {
      throw new Error(`snapshot component identity changed: ${current}`, { cause: error });
    }
    if (!sameIdentity(identity.get(current), stat) || stat.isSymbolicLink() || !stat.isDirectory()) {
      throw new Error(`snapshot component identity changed: ${current}`);
    }
  }
}

function writeAtomic(file, content, mode = 0o600, { root = null, verify = null } = {}) {
  const temp = `${file}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  let fd;
  let tempIdentity = null;
  let renamed = false;
  try {
    fd = fs.openSync(temp, "wx", mode);
    fs.writeFileSync(fd, content);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    if (root) tempIdentity = inspectPathIdentity(root, temp);
    if (verify) verify();
    if (root) assertPathIdentity(root, temp, tempIdentity);
    fs.renameSync(temp, file);
    renamed = true;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* already closed or never opened */ }
    }
    if (!renamed) {
      try {
        if (root && tempIdentity) assertPathIdentity(root, temp, tempIdentity);
        else if (!root) fs.lstatSync(temp);
        fs.unlinkSync(temp);
      } catch { /* renamed, never created, or changed by another actor */ }
    }
  }
}

function manifestSummary(id, manifest) {
  return {
    id,
    label: manifest.label,
    createdAt: manifest.createdAt,
    packageVersion: manifest.pluginVersion,
    patchCount: manifest.patchCount,
    fileCount: manifest.files.length,
    totalBytes: manifest.files.reduce((sum, entry) => sum + entry.size, 0),
  };
}

function validateManifest(manifest, id) {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) {
    throw new Error("snapshot manifest is invalid");
  }
  assertAllowedKeys(manifest, [
    "schemaVersion", "id", "label", "createdAt", "pluginVersion", "patchCount", "roots", "files",
  ], "snapshot manifest contains unknown keys");
  if (manifest.schemaVersion !== SCHEMA_VERSION) throw new Error("unsupported snapshot manifest");
  if (manifest.id !== id) throw new Error("snapshot id does not match its directory");
  if (typeof manifest.label !== "string" || manifest.label.length > 120 || sanitizeLabel(manifest.label) !== manifest.label) {
    throw new Error("snapshot label is invalid");
  }
  if (typeof manifest.pluginVersion !== "string" || !validVersion(manifest.pluginVersion)) {
    throw new Error("snapshot plugin version is invalid");
  }
  if (typeof manifest.createdAt !== "string" || !Number.isFinite(Date.parse(manifest.createdAt))) {
    throw new Error("snapshot timestamp is invalid");
  }
  if (!Number.isInteger(manifest.patchCount) || manifest.patchCount < 0) throw new Error("snapshot patch count is invalid");
  if (!Array.isArray(manifest.roots) || !Array.isArray(manifest.files) || manifest.files.length === 0) {
    throw new Error("snapshot manifest is incomplete");
  }
  const rootIds = new Set();
  for (const root of manifest.roots) {
    if (!root || typeof root !== "object" || Array.isArray(root)) throw new Error("snapshot root is invalid");
    assertAllowedKeys(root, ["id", "kind", "version"], "snapshot root must not contain path data or unknown keys");
    if (!["host", "state"].includes(root.kind) || !/^[a-f0-9]{64}$/.test(root.id)) {
      throw new Error("snapshot root id is invalid");
    }
    if (typeof root.version !== "string" || !validVersion(root.version)) throw new Error("snapshot root version is invalid");
    if (root.kind === "state" && root.version !== manifest.pluginVersion) {
      throw new Error("snapshot state root version does not match the plugin version");
    }
    if (rootIds.has(root.id)) throw new Error("snapshot manifest contains duplicate roots");
    rootIds.add(root.id);
  }
  const fileKeys = new Set();
  for (const entry of manifest.files) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new Error("snapshot file entry is invalid");
    assertAllowedKeys(entry, ["rootId", "path", "sha256", "size", "mode"], "snapshot file entry contains unknown keys");
    if (!rootIds.has(entry.rootId)) throw new Error("snapshot file references an unknown root");
    portableRelativePath(entry.path);
    if (!/^[a-f0-9]{64}$/.test(entry.sha256)) throw new Error("snapshot file hash is invalid");
    if (!Number.isSafeInteger(entry.size) || entry.size < 0) throw new Error("snapshot file size is invalid");
    if (entry.mode !== undefined && (!Number.isInteger(entry.mode) || entry.mode < 0 || entry.mode > 0o777)) {
      throw new Error("snapshot file mode is invalid");
    }
    const key = `${entry.rootId}\n${fileKey(entry.path)}`;
    if (fileKeys.has(key)) throw new Error("snapshot manifest contains duplicate files");
    fileKeys.add(key);
  }
  return manifest;
}

function readManifest(dshHome, id) {
  if (!validId(id)) throw new Error("invalid snapshot id");
  const home = realRoot(dshHome);
  if (!home) throw new Error("DSH_HOME is unavailable");
  const file = path.join(snapshotDir(home, id), "manifest.json");
  const identity = inspectPathIdentity(home, file);
  let manifest;
  try {
    const stored = readFileAtRoot(home, file, identity);
    if (!stored) throw new Error(`snapshot not found: ${id}`);
    manifest = JSON.parse(stored.buffer.toString("utf8"));
  } catch (error) {
    if (error.code === "ENOENT") throw new Error(`snapshot not found: ${id}`, { cause: error });
    throw error;
  }
  return { home, dir: path.dirname(file), manifest: validateManifest(manifest, id) };
}

/** Capture every existing non-user patch target, byte-for-byte. */
export function createSnapshot(options = {}) {
  return withOperationLock(options.dshHome, () => createSnapshotLocked(options));
}

function createSnapshotLocked({ dshHome, aiBases, label = "" } = {}) {
  if (typeof dshHome !== "string" || !dshHome.trim()) throw new TypeError("dshHome is required");
  if (typeof label !== "string") throw new TypeError("label must be a string");
  const hosts = resolveAiBases(aiBases);
  if (hosts.length === 0) throw new TypeError("at least one aiBase is required");
  const { roots, files } = collectTargets(hosts, dshHome);
  if (files.length === 0) throw new Error("no patch target files found to snapshot");

  const home = realRoot(dshHome);
  if (!home) throw new Error("DSH_HOME is unavailable");
  const rootDirectory = storageRoot(home);
  const createdDirectories = [];
  const createdFiles = [];
  ensureSafeDirectories(home, rootDirectory, createdDirectories);
  const homeIdentity = inspectPathIdentity(home, home);
  const storageIdentity = inspectPathIdentity(home, rootDirectory);
  const id = newSnapshotId();
  const tempDir = path.join(rootDirectory, `.${id}.${randomBytes(4).toString("hex")}.tmp`);
  fs.mkdirSync(tempDir);
  const tempStat = fs.lstatSync(tempDir);
  createdDirectories.push({ path: tempDir, identity: statIdentity(tempStat) });
  const tempIdentity = inspectPathIdentity(tempDir, tempDir);
  try {
    const manifestFiles = [];
    for (const entry of files) {
      const stored = readFileAtRoot(entry.root.path, entry.file, entry.identity);
      if (!stored) throw new Error(`patch target disappeared during snapshot: ${entry.path}`);
      const mirror = path.join(tempDir, "files", entry.root.id, ...entry.path.split("/"));
      assertPathIdentity(tempDir, tempDir, tempIdentity);
      ensureSafeDirectories(tempDir, path.dirname(mirror), createdDirectories);
      const parent = path.dirname(mirror);
      const parentIdentity = inspectPathIdentity(tempDir, parent);
      assertPathIdentity(tempDir, parent, parentIdentity);
      const fd = fs.openSync(mirror, "wx", 0o600);
      createdFiles.push({ file: mirror, identity: inspectPathIdentity(tempDir, mirror) });
      try {
        fs.writeFileSync(fd, stored.buffer);
        fs.fsyncSync(fd);
      } finally {
        fs.closeSync(fd);
      }
      manifestFiles.push({
        rootId: entry.root.id,
        path: entry.path,
        sha256: stored.hash,
        size: stored.buffer.length,
        mode: stored.stat.mode & 0o777,
      });
    }
    manifestFiles.sort((a, b) => `${a.rootId}/${a.path}`.localeCompare(`${b.rootId}/${b.path}`));
    const version = pluginVersion();
    const manifest = {
      schemaVersion: SCHEMA_VERSION,
      id,
      label: sanitizeLabel(label),
      createdAt: new Date().toISOString(),
      pluginVersion: version,
      patchCount: core.ALL_PATCHES.length,
      roots: roots.map(({ id: root, kind, version: rootVersion }) => ({ id: root, kind, version: rootVersion })),
      files: manifestFiles,
    };
    writeAtomic(path.join(tempDir, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`, 0o600, {
      root: tempDir,
      verify: () => assertPathIdentity(tempDir, tempDir, tempIdentity),
    });
    assertPathIdentity(home, home, homeIdentity);
    assertPathIdentity(home, rootDirectory, storageIdentity);
    assertPathIdentity(tempDir, tempDir, tempIdentity);
    fs.renameSync(tempDir, snapshotDir(home, id));
    return manifestSummary(id, manifest);
  } catch (error) {
    const cleanupFailures = [];
    for (const entry of createdFiles.reverse()) {
      try {
        assertPathIdentity(tempDir, entry.file, entry.identity);
        fs.unlinkSync(entry.file);
      } catch (cleanupError) {
        if (cleanupError.code !== "ENOENT") cleanupFailures.push(cleanupError);
      }
    }
    cleanupFailures.push(...cleanupCreatedDirectories(createdDirectories).map((message) => new Error(message)));
    if (cleanupFailures.length) {
      throw new AggregateError([error, ...cleanupFailures], `snapshot staging failed: ${error.message}; cleanup was incomplete`);
    }
    throw error;
  }
}

/** Newest first. Corrupt or foreign directories are skipped, never repaired. */
export function listSnapshots(dshHome) {
  if (typeof dshHome !== "string" || !dshHome.trim()) return [];
  const home = realRoot(dshHome);
  if (!home) return [];
  const root = storageRoot(home);
  try {
    assertNoSymlinkComponents(home, root);
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
  const summaries = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !validId(entry.name)) continue;
    try {
      const { manifest } = readManifest(home, entry.name);
      summaries.push(manifestSummary(entry.name, manifest));
    } catch {
      // A corrupt snapshot is not a rollback candidate.
    }
  }
  return summaries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function availableRoots(dshHome, aiBases) {
  const roots = new Map();
  const paths = new Map();
  const add = (kind, root, version) => {
    const key = fileKey(root);
    if (paths.has(key)) throw new Error("snapshot roots are duplicate or ambiguous");
    for (const other of paths.values()) {
      if (isInside(root, other.root) || isInside(other.root, root)) {
        throw new Error("snapshot roots are duplicate or ambiguous");
      }
    }
    paths.set(key, { kind, root });
    roots.set(rootId(kind, root, version), root);
  };
  for (const aiBase of resolveAiBases(aiBases)) {
    const root = hostRoot(aiBase);
    if (root) add("host", root, hostVersion(aiBase, root));
  }
  const state = realRoot(dshHome);
  if (state) add("state", state, pluginVersion());
  return roots;
}

function verifyBaseline(record) {
  assertComponentIdentity(record.root, record.target, record.commitIdentity);
  const identity = inspectPathIdentity(record.root, record.target, { allowMissing: true });
  const current = readFileAtRoot(record.root, record.target, identity);
  if (Boolean(current) !== Boolean(record.previous) || (current && current.hash !== record.previous.hash)) {
    throw new Error(`restore target existence or hash changed before rename: ${record.path}`);
  }
  return current;
}

function verifyRestoredHash(record) {
  assertComponentIdentity(record.root, record.target, record.commitIdentity);
  const identity = inspectPathIdentity(record.root, record.target, { allowMissing: true });
  const current = readFileAtRoot(record.root, record.target, identity);
  if (!current || current.hash !== record.copyHash) {
    throw new Error(`restored target hash changed before compensation: ${record.path}`);
  }
}

function discardStagedFile(entry) {
  assertPathIdentity(entry.root, entry.temp, entry.tempIdentity);
  fs.unlinkSync(entry.temp);
}

/** Fail closed: validate every member and baseline before staging, then recheck each rename. */
export function restoreSnapshot(dshHome, snapshotId, options = {}) {
  return withOperationLock(dshHome, () => restoreSnapshotLocked(dshHome, snapshotId, options));
}

function restoreSnapshotLocked(dshHome, snapshotId, options = {}) {
  if (typeof dshHome !== "string" || !dshHome.trim()) throw new TypeError("dshHome is required");
  if (!options || typeof options !== "object" || Array.isArray(options)) throw new TypeError("options must be an object");
  const id = normalizeId(snapshotId);
  const { home, dir, manifest } = readManifest(dshHome, id);
  const roots = availableRoots(home, options.aiBases);
  const records = manifest.files.map((entry) => {
    const root = roots.get(entry.rootId);
    if (!root) throw new Error(`snapshot root is no longer available: ${entry.rootId}`);
    const target = path.resolve(root, ...entry.path.split("/"));
    assertInside(root, target);
    const mirror = path.join(dir, "files", entry.rootId, ...entry.path.split("/"));
    assertInside(dir, mirror);
    const mirrorIdentity = inspectPathIdentity(home, mirror);
    let copy;
    try {
      copy = readFileAtRoot(home, mirror, mirrorIdentity);
    } catch (error) {
      throw new Error(`snapshot copy is missing: ${entry.path}`, { cause: error });
    }
    if (!copy || copy.buffer.length !== entry.size || copy.hash !== entry.sha256) {
      throw new Error(`snapshot copy is corrupt: ${entry.path}`);
    }
    const targetIdentity = inspectPathIdentity(root, target, { allowMissing: true });
    const previous = readFileAtRoot(root, target, targetIdentity);
    return {
      root,
      target,
      path: entry.path,
      copy: copy.buffer,
      copyHash: copy.hash,
      mode: entry.mode ?? 0o600,
      previous,
      commitIdentity: targetIdentity,
    };
  });

  const createdDirectories = [];
  const staged = [];
  try {
    for (const record of records) {
      ensureSafeDirectories(record.root, path.dirname(record.target), createdDirectories);
      record.commitIdentity = inspectPathIdentity(record.root, record.target, { allowMissing: true });
      const parent = path.dirname(record.target);
      const parentIdentity = inspectPathIdentity(record.root, parent);
      const temp = `${record.target}.dsh-purge-restore-${process.pid}-${randomBytes(4).toString("hex")}.tmp`;
      assertPathIdentity(record.root, parent, parentIdentity);
      let fd;
      try {
        fd = fs.openSync(temp, "wx", record.mode & 0o777);
        fs.writeFileSync(fd, record.copy);
        fs.fsyncSync(fd);
        fs.closeSync(fd);
        fd = undefined;
        staged.push({ ...record, temp, tempIdentity: inspectPathIdentity(record.root, temp) });
      } catch (error) {
        if (fd !== undefined) {
          try { fs.closeSync(fd); } catch { /* ignore */ }
        }
        try { fs.unlinkSync(temp); } catch { /* ignore */ }
        throw error;
      }
    }
  } catch (error) {
    const cleanupFailures = [];
    for (const entry of staged.reverse()) {
      try { discardStagedFile(entry); } catch (cleanupError) { cleanupFailures.push(cleanupError); }
    }
    cleanupFailures.push(...cleanupCreatedDirectories(createdDirectories).map((message) => new Error(message)));
    if (cleanupFailures.length) {
      throw new AggregateError([error, ...cleanupFailures], `restore staging failed: ${error.message}; cleanup was incomplete`);
    }
    throw error;
  }

  const replaced = [];
  const replacedTemps = new Set();
  try {
    for (const entry of staged) {
      verifyBaseline(entry);
      const tempCopy = readFileAtRoot(entry.root, entry.temp, entry.tempIdentity);
      if (!tempCopy || tempCopy.hash !== entry.copyHash) throw new Error(`restore staging copy changed: ${entry.path}`);
      assertComponentIdentity(entry.root, entry.target, entry.commitIdentity);
      fs.renameSync(entry.temp, entry.target);
      replacedTemps.add(entry.temp);
      replaced.push(entry);
    }
  } catch (error) {
    const compensationFailures = [];
    for (const entry of replaced.reverse()) {
      try {
        verifyRestoredHash(entry);
        if (entry.previous === null) fs.unlinkSync(entry.target);
        else {
          writeAtomic(entry.target, entry.previous.buffer, entry.previous.stat.mode & 0o777, {
            root: entry.root,
            verify: () => verifyRestoredHash(entry),
          });
        }
      } catch (compensationError) {
        compensationFailures.push(new Error(`compensation failed for ${entry.path}: ${compensationError.message}`, {
          cause: compensationError,
        }));
      }
    }
    const cleanupFailures = [];
    for (const entry of staged) {
      if (replacedTemps.has(entry.temp)) continue;
      try { discardStagedFile(entry); } catch (cleanupError) { cleanupFailures.push(cleanupError); }
    }
    cleanupFailures.push(...cleanupCreatedDirectories(createdDirectories).map((message) => new Error(message)));
    if (compensationFailures.length || cleanupFailures.length) {
      throw new AggregateError(
        [error, ...compensationFailures, ...cleanupFailures],
        `restore commit failed: ${error.message}; ${compensationFailures.length} compensation failure(s), ${cleanupFailures.length} cleanup failure(s)`,
      );
    }
    throw error;
  }
  return {
    id: manifest.id,
    restored: records.length,
    roots: manifest.roots.map((entry) => entry.kind),
  };
}

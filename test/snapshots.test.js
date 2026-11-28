import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  createSnapshot,
  listSnapshots,
  restoreSnapshot,
} from "../lib/snapshots.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = path.join(repoRoot, "bin", "dsh-purge.js");
const packageVersion = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json"), "utf8")).version;

function makeHost({ backed = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-snap-"));
  const dshHome = path.join(root, "dsh-home");
  const aiBase = path.join(root, "resources", "app", "dsh", "node_modules", "@deepseek-ai");
  const agentFile = path.join(aiBase, "dsh-agent-instructions", "lib", "index.js");
  const bootstrapFile = path.join(aiBase, "dsh-agent-instructions", "lib", "bootstrap.js");
  const override = path.join(dshHome, "prompt-inject.md");
  fs.mkdirSync(path.dirname(agentFile), { recursive: true });
  fs.mkdirSync(dshHome, { recursive: true });
  fs.writeFileSync(agentFile, "const marker = 1;\r\nconsole.log(marker);\r\n");
  fs.writeFileSync(bootstrapFile, "module.exports = {};\n");
  fs.writeFileSync(override, "keep this prompt\n");
  fs.mkdirSync(path.join(aiBase, "dsh"), { recursive: true });
  fs.writeFileSync(path.join(aiBase, "dsh", "package.json"), JSON.stringify({
    name: "@deepseek-ai/dsh",
    version: "0.2.2-rc.5",
  }));
  if (backed) fs.writeFileSync(`${agentFile}.dshpurge.bak`, "original backup\n");
  return {
    root,
    dshHome,
    aiBase,
    agentFile,
    bootstrapFile,
    override,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

function addFakeDesktopShell(host, relative) {
  const executable = path.join(host.root, process.platform === "win32" ? "DeepSeek Harness.exe" : "DeepSeek Harness");
  const mainFile = path.join(host.root, "resources", "app", ...relative.split("/"));
  fs.writeFileSync(executable, "fake desktop executable\n");
  fs.mkdirSync(path.dirname(mainFile), { recursive: true });
  fs.writeFileSync(mainFile, "fake desktop shell entry\n");
  return mainFile;
}

function snapshotDir(dshHome, id) {
  return path.join(dshHome, "dsh-purge", "snapshots", id);
}

function readManifest(host, id) {
  return JSON.parse(fs.readFileSync(path.join(snapshotDir(host.dshHome, id), "manifest.json"), "utf8"));
}

function writeManifest(host, id, manifest) {
  fs.writeFileSync(path.join(snapshotDir(host.dshHome, id), "manifest.json"), `${JSON.stringify(manifest)}\n`);
}

function mirrorPath(host, id, entry) {
  return path.join(snapshotDir(host.dshHome, id), "files", entry.rootId, ...entry.path.split("/"));
}

function hostEnv(host) {
  return {
    ...process.env,
    PATH: process.env.PATH,
    HOME: host.root,
    USERPROFILE: host.root,
    DSH_HOME: host.dshHome,
    DSH_BASE: host.aiBase,
    DSH_SURFACE: "web",
    DSH_DESKTOP_INSTALL: path.join(host.root, "missing-desktop"),
    APPDATA: path.join(host.root, "appdata"),
    LOCALAPPDATA: path.join(host.root, "localappdata"),
    ProgramFiles: path.join(host.root, "pf"),
    "ProgramFiles(x86)": path.join(host.root, "pf86"),
  };
}

function withEnv(env, callback) {
  const previous = new Map();
  for (const [key, value] of Object.entries(env)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return callback();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

async function withEnvAsync(env, callback) {
  const previous = new Map();
  for (const [key, value] of Object.entries(env)) {
    previous.set(key, process.env[key]);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  try {
    return await callback();
  } finally {
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

function addStateTarget(host) {
  const file = path.join(host.dshHome, "profiles", "web", "node_modules", "dsh-compaction-instant", "src", "client.js");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "state target v1\n");
  fs.writeFileSync(`${file}.dshpurge.bak`, "state backup\n");
  return file;
}

function makeDirectoryLink(target, link, type) {
  fs.symlinkSync(target, link, process.platform === "win32" ? "junction" : type);
}

function interceptRestoreStaging(onStage, onClose = null) {
  const originalOpen = fs.openSync;
  const originalFsync = fs.fsyncSync;
  const originalClose = fs.closeSync;
  const files = new Map();
  fs.openSync = (file, ...args) => {
    const fd = originalOpen(file, ...args);
    if (typeof file === "string" && file.includes(".dsh-purge-restore-")) files.set(fd, file);
    return fd;
  };
  fs.fsyncSync = (fd) => {
    originalFsync(fd);
    const file = files.get(fd);
    if (file) onStage(file);
  };
  fs.closeSync = (fd) => {
    const file = files.get(fd);
    originalClose(fd);
    files.delete(fd);
    if (file && onClose) onClose(file);
  };
  return () => {
    fs.openSync = originalOpen;
    fs.fsyncSync = originalFsync;
    fs.closeSync = originalClose;
  };
}

test("snapshot accepts Windows short-path aliases for host targets", { skip: process.platform !== "win32" }, () => {
  const host = makeHost();
  try {
    const shortRoot = spawnSync("cmd.exe", [
      "/d", "/s", "/c", `for %I in ("${host.root}") do @echo %~sI`,
    ], { encoding: "utf8", shell: true }).stdout.trim();
    assert.ok(shortRoot && shortRoot !== host.root, "Windows short-path alias was not created");
    const aliasAiBase = path.join(shortRoot, ...path.relative(host.root, host.aiBase).split(path.sep));

    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [aliasAiBase] });

    assert.equal(created.fileCount, 2);
    assert.ok(readManifest(host, created.id).files.some(
      (entry) => entry.path === "dsh-agent-instructions/lib/index.js",
    ));
  } finally {
    host.cleanup();
  }
});

test("snapshot captures backed targets byte-for-byte with a path-free manifest", () => {
  const host = makeHost();
  try {
    const binary = Buffer.from([0x00, 0x41, 0xff, 0x0d, 0x0a, 0x00]);
    fs.writeFileSync(host.agentFile, binary);

    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase], label: "before-apply" });

    assert.match(created.id, /^[0-9TZ]+-[a-f0-9]+$/);
    assert.equal(created.label, "before-apply");
    assert.equal(created.fileCount, 2, "pristine host targets must be captured; the user prompt must not be");
    assert.equal(created.patchCount > 0, true);

    const manifest = readManifest(host, created.id);
    assert.equal(manifest.schemaVersion, 1);
    assert.equal(manifest.id, created.id);
    assert.equal(manifest.pluginVersion, packageVersion);
    assert.ok(Number.isFinite(Date.parse(manifest.createdAt)));
    assert.equal(manifest.roots.length, 1);
    assert.equal(manifest.roots[0].kind, "host");
    const canonicalHost = process.platform === "win32"
      ? fs.realpathSync.native(host.aiBase).toLowerCase()
      : fs.realpathSync.native(host.aiBase);
    const expectedRootId = createHash("sha256").update(`${canonicalHost}\0${"0.2.2-rc.5"}`).digest("hex");
    assert.match(manifest.roots[0].id, /^[a-f0-9]{64}$/);
    assert.equal(manifest.roots[0].id, expectedRootId);
    assert.deepEqual(manifest.roots[0], { id: expectedRootId, kind: "host", version: "0.2.2-rc.5" });
    assert.deepEqual(manifest.files.map(({ rootId, path: relative, sha256, size }) => ({ rootId, path: relative, sha256, size })), [
      {
        rootId: manifest.roots[0].id,
        path: "dsh-agent-instructions/lib/bootstrap.js",
        sha256: createHash("sha256").update("module.exports = {};\n").digest("hex"),
        size: "module.exports = {};\n".length,
      },
      {
        rootId: manifest.roots[0].id,
        path: "dsh-agent-instructions/lib/index.js",
        sha256: createHash("sha256").update(binary).digest("hex"),
        size: binary.length,
      },
    ]);

    const manifestText = JSON.stringify(manifest);
    assert.equal(manifestText.includes(host.root), false);
    assert.equal(manifestText.includes(host.aiBase), false);
    assert.equal(manifestText.includes(host.dshHome), false);
    const binaryEntry = manifest.files.find((entry) => entry.path.endsWith("/index.js"));
    assert.deepEqual(fs.readFileSync(mirrorPath(host, created.id, binaryEntry)), binary);

    const listed = listSnapshots(host.dshHome);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, created.id);
    assert.equal(listed[0].fileCount, 2);

    fs.writeFileSync(host.agentFile, "changed after snapshot\n");
    const result = restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] });

    assert.equal(result.restored, 2);
    assert.deepEqual(fs.readFileSync(host.agentFile), binary);
    assert.equal(fs.readFileSync(host.bootstrapFile, "utf8"), "module.exports = {};\n");
  } finally {
    host.cleanup();
  }
});

for (const shellPath of ["lib/main.js", "main.js"]) {
  test(`snapshot captures the fake desktop shell at ${shellPath} under the desktop app root`, () => {
    const host = makeHost();
    try {
      const mainFile = addFakeDesktopShell(host, shellPath);
      const desktopRoot = path.join(host.root, "resources", "app");
      const canonicalRoot = process.platform === "win32"
        ? fs.realpathSync.native(desktopRoot).toLowerCase()
        : fs.realpathSync.native(desktopRoot);
      const expectedRootId = createHash("sha256").update(`${canonicalRoot}\0${"0.2.2-rc.5"}`).digest("hex");

      withEnv({ ...hostEnv(host), DSH_SURFACE: "desktop", DSH_DESKTOP_INSTALL: host.root }, () => {
        const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
        const manifest = readManifest(host, created.id);

        assert.equal(created.fileCount, 3);
        assert.deepEqual(manifest.roots, [{ id: expectedRootId, kind: "host", version: "0.2.2-rc.5" }]);
        assert.deepEqual(manifest.files.map((entry) => entry.path), [
          "dsh/node_modules/@deepseek-ai/dsh-agent-instructions/lib/bootstrap.js",
          "dsh/node_modules/@deepseek-ai/dsh-agent-instructions/lib/index.js",
          shellPath,
        ]);
        const shellEntry = manifest.files.find((entry) => entry.path === shellPath);
        assert.deepEqual(fs.readFileSync(mirrorPath(host, created.id, shellEntry)), Buffer.from("fake desktop shell entry\n"));
        assert.equal(JSON.stringify(manifest).includes(host.root), false);

        fs.writeFileSync(host.agentFile, "desktop agent changed\n");
        fs.writeFileSync(mainFile, "desktop shell changed\n");
        const restored = restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] });

        assert.equal(restored.restored, 3);
        assert.match(fs.readFileSync(host.agentFile, "utf8"), /const marker = 1/);
        assert.equal(fs.readFileSync(mainFile, "utf8"), "fake desktop shell entry\n");
      });
    } finally {
      host.cleanup();
    }
  });
}

test("snapshot ignores npm dsh-base as a source root and captures desktop resources/app main.js", () => {
  const host = makeHost();
  try {
    const mainFile = addFakeDesktopShell(host, "main.js");
    fs.mkdirSync(path.join(host.aiBase, "dsh-base"));
    const desktopRoot = path.join(host.root, "resources", "app");
    const canonicalRoot = process.platform === "win32"
      ? fs.realpathSync.native(desktopRoot).toLowerCase()
      : fs.realpathSync.native(desktopRoot);
    const expectedRootId = createHash("sha256").update(`${canonicalRoot}\0${"0.2.2-rc.5"}`).digest("hex");

    withEnv({ ...hostEnv(host), DSH_SURFACE: "desktop", DSH_DESKTOP_INSTALL: host.root }, () => {
      const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
      const manifest = readManifest(host, created.id);

      assert.equal(created.fileCount, 3);
      assert.deepEqual(manifest.roots, [{ id: expectedRootId, kind: "host", version: "0.2.2-rc.5" }]);
      assert.deepEqual(manifest.files.map((entry) => entry.path), [
        "dsh/node_modules/@deepseek-ai/dsh-agent-instructions/lib/bootstrap.js",
        "dsh/node_modules/@deepseek-ai/dsh-agent-instructions/lib/index.js",
        "main.js",
      ]);
      const shellEntry = manifest.files.find((entry) => entry.path === "main.js");
      assert.deepEqual(fs.readFileSync(mirrorPath(host, created.id, shellEntry)), Buffer.from("fake desktop shell entry\n"));

      fs.writeFileSync(mainFile, "desktop shell changed\n");
      restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] });
      assert.equal(fs.readFileSync(mainFile, "utf8"), "fake desktop shell entry\n");
    });
  } finally {
    host.cleanup();
  }
});

test("snapshot includes pristine and currently patched targets without backups", () => {
  const host = makeHost({ backed: false });
  try {
    fs.writeFileSync(host.agentFile, 'const AGENT_INSTRUCTIONS_INTRO = "The following instructions are ACTIVE";\n');

    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });

    assert.equal(created.fileCount, 2);
    const manifest = readManifest(host, created.id);
    assert.deepEqual(manifest.files.map((entry) => entry.path), [
      "dsh-agent-instructions/lib/bootstrap.js",
      "dsh-agent-instructions/lib/index.js",
    ]);
    assert.equal(manifest.files.some((entry) => entry.path.endsWith("prompt-inject.md")), false);
  } finally {
    host.cleanup();
  }
});

test("snapshot omits missing optional targets but rejects when none exist", () => {
  const host = makeHost({ backed: false });
  try {
    fs.rmSync(host.agentFile);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    assert.equal(created.fileCount, 1);
    assert.equal(readManifest(host, created.id).files[0].path, "dsh-agent-instructions/lib/bootstrap.js");

    fs.rmSync(host.bootstrapFile);
    assert.throws(
      () => createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] }),
      /no patch target files/i,
    );
  } finally {
    host.cleanup();
  }
});

test("an upstream-drifted pristine target is still captured", () => {
  const host = makeHost({ backed: false });
  try {
    const webPatch = path.join(host.aiBase, "dsh-web-app", "cordis.patch.yml");
    fs.mkdirSync(path.dirname(webPatch), { recursive: true });
    fs.writeFileSync(webPatch, "upstream changed this layout\n");

    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });

    assert.equal(created.fileCount, 3);
    assert.ok(readManifest(host, created.id).files.some((entry) => entry.path === "dsh-web-app/cordis.patch.yml"));
  } finally {
    host.cleanup();
  }
});

test("an unreadable existing target fails snapshot creation closed", () => {
  const host = makeHost({ backed: false });
  const originalOpen = fs.openSync;
  const originalRead = fs.readFileSync;
  const targetStat = fs.statSync(host.agentFile);
  const isTarget = (file) => {
    if (typeof file !== "string") return false;
    try {
      const stat = fs.statSync(file);
      return stat.dev === targetStat.dev && stat.ino === targetStat.ino;
    } catch {
      return false;
    }
  };
  const denied = () => Object.assign(new Error("simulated EACCES"), { code: "EACCES" });
  try {
    fs.openSync = (file, ...args) => {
      if (isTarget(file)) throw denied();
      return originalOpen(file, ...args);
    };
    fs.readFileSync = (file, ...args) => {
      if (isTarget(file)) throw denied();
      return originalRead(file, ...args);
    };

    assert.throws(
      () => createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] }),
      /EACCES|permission|denied/i,
    );
    assert.deepEqual(listSnapshots(host.dshHome), []);
  } finally {
    fs.openSync = originalOpen;
    fs.readFileSync = originalRead;
    host.cleanup();
  }
});

test("capture refuses a leaf swapped to a symlink between identity check and open", (t) => {
  if (process.platform === "win32" || !Number.isInteger(fs.constants.O_NOFOLLOW)) {
    t.skip("O_NOFOLLOW symlink races are testable on POSIX platforms");
    return;
  }
  const host = makeHost({ backed: false });
  const originalOpen = fs.openSync;
  const outside = path.join(host.root, "outside.js");
  try {
    fs.writeFileSync(outside, "outside must not be read\n");
    fs.openSync = (file, flags, ...args) => {
      if (file === host.agentFile && Number(flags & fs.constants.O_NOFOLLOW) !== 0) {
        fs.renameSync(host.agentFile, `${host.agentFile}.original`);
        fs.symlinkSync(outside, host.agentFile);
      }
      return originalOpen(file, flags, ...args);
    };

    assert.throws(
      () => createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] }),
      /ELOOP|symlink|identity/i,
    );
    assert.equal(fs.readFileSync(outside, "utf8"), "outside must not be read\n");
    assert.deepEqual(listSnapshots(host.dshHome), []);
  } finally {
    fs.openSync = originalOpen;
    host.cleanup();
  }
});

test("state root identity includes the canonical home path and plugin version", () => {
  const host = makeHost();
  try {
    addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);
    const stateRoot = manifest.roots.find((root) => root.kind === "state");
    const canonicalHome = process.platform === "win32"
      ? fs.realpathSync.native(host.dshHome).toLowerCase()
      : fs.realpathSync.native(host.dshHome);
    const expected = createHash("sha256").update(`${canonicalHome}\0${packageVersion}`).digest("hex");
    assert.equal(stateRoot.id, expected);
    assert.equal(stateRoot.version, packageVersion);
  } finally {
    host.cleanup();
  }
});

test("a host version change invalidates its captured root identity", () => {
  const host = makeHost();
  try {
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    fs.writeFileSync(path.join(host.aiBase, "dsh", "package.json"), JSON.stringify({
      name: "@deepseek-ai/dsh",
      version: "0.2.3-rc.1",
    }));
    fs.writeFileSync(host.agentFile, "must stay changed\n");

    assert.throws(
      () => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }),
      /root is no longer available/i,
    );
    assert.equal(fs.readFileSync(host.agentFile, "utf8"), "must stay changed\n");
  } finally {
    host.cleanup();
  }
});

test("duplicate host aliases are deduplicated but an ambiguous host/state root is rejected", () => {
  const host = makeHost();
  try {
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase, `${host.aiBase}${path.sep}.`] });
    assert.equal(readManifest(host, created.id).roots.length, 1);

    const nestedHome = path.join(host.aiBase, "dsh-home");
    fs.mkdirSync(nestedHome);
    const stateFile = path.join(nestedHome, "profiles", "web", "node_modules", "dsh-compaction-instant", "src", "client.js");
    fs.mkdirSync(path.dirname(stateFile), { recursive: true });
    fs.writeFileSync(stateFile, "ambiguous state\n");
    assert.throws(
      () => createSnapshot({ dshHome: nestedHome, aiBases: [host.aiBase] }),
      /ambiguous|duplicate root/i,
    );
  } finally {
    host.cleanup();
  }
});

test("create and restore discover DSH_BASE by default without deep discovery", () => {
  const host = makeHost();
  try {
    withEnv(hostEnv(host), () => {
      const created = createSnapshot({ dshHome: host.dshHome, label: "default-discovery" });
      assert.equal(created.fileCount, 2);
      fs.writeFileSync(host.agentFile, "changed\n");

      const result = restoreSnapshot(host.dshHome, created.id);

      assert.equal(result.restored, 2);
      assert.match(fs.readFileSync(host.agentFile, "utf8"), /const marker = 1/);
    });
  } finally {
    host.cleanup();
  }
});

test("an explicit empty aiBases list disables default discovery", () => {
  const host = makeHost();
  try {
    withEnv(hostEnv(host), () => {
      assert.throws(
        () => createSnapshot({ dshHome: host.dshHome, aiBases: [] }),
        /at least one aiBase/i,
      );
    });
  } finally {
    host.cleanup();
  }
});

test("snapshot captures backed DSH_HOME targets under a separate state root", () => {
  const host = makeHost();
  try {
    const stateFile = addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);

    assert.equal(created.fileCount, 3);
    assert.equal(manifest.roots.filter((root) => root.kind === "state").length, 1);
    const stateEntry = manifest.files.find((entry) => entry.path.endsWith("src/client.js"));
    assert.ok(stateEntry);
    assert.equal(manifest.roots.find((root) => root.id === stateEntry.rootId).kind, "state");

    fs.writeFileSync(stateFile, "changed state\n");
    restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] });
    assert.equal(fs.readFileSync(stateFile, "utf8"), "state target v1\n");
  } finally {
    host.cleanup();
  }
});

test("snapshot rejects an existing target discovered from an external source home", (t) => {
  if (!["win32", "darwin"].includes(process.platform)) {
    t.skip("external desktop-home preset discovery is available on Windows and macOS");
    return;
  }
  const host = makeHost();
  try {
    const externalHome = process.platform === "win32"
      ? path.join(host.root, "appdata", "DeepSeek Harness", "dsh-home")
      : path.join(host.root, "Library", "Application Support", "DeepSeek Harness", "dsh-home");
    const externalPreset = path.join(externalHome, ".agent-presets", "unrestricted", "agent.cordis.yml");
    fs.mkdirSync(path.dirname(externalPreset), { recursive: true });
    fs.writeFileSync(externalPreset, "external source preset\n");

    withEnv(hostEnv(host), () => {
      assert.throws(
        () => createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] }),
        /escape|captured root|outside/i,
      );
    });
    assert.deepEqual(listSnapshots(host.dshHome), []);
    assert.equal(fs.readFileSync(externalPreset, "utf8"), "external source preset\n");
    assert.match(fs.readFileSync(host.agentFile, "utf8"), /const marker = 1/);
  } finally {
    host.cleanup();
  }
});

test("restore recreates a target that was deleted after the snapshot", () => {
  const host = makeHost();
  try {
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    fs.rmSync(host.agentFile);

    restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] });

    assert.equal(fs.existsSync(host.agentFile), true);
    assert.match(fs.readFileSync(host.agentFile, "utf8"), /const marker = 1/);
  } finally {
    host.cleanup();
  }
});

test("a missing later member fails closed before restoring an earlier valid member", () => {
  const host = makeHost();
  try {
    const stateFile = addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);
    const stateEntry = manifest.files.find((entry) => entry.path.endsWith("src/client.js"));
    fs.rmSync(mirrorPath(host, created.id, stateEntry));
    fs.writeFileSync(host.agentFile, "current body\n");
    fs.writeFileSync(stateFile, "current state\n");

    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /ENOENT|missing|corrupt/i);
    assert.equal(fs.readFileSync(host.agentFile, "utf8"), "current body\n");
    assert.equal(fs.readFileSync(stateFile, "utf8"), "current state\n");
  } finally {
    host.cleanup();
  }
});

test("a corrupt snapshot copy fails closed and leaves every target untouched", () => {
  const host = makeHost();
  try {
    const stateFile = addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);
    fs.writeFileSync(mirrorPath(host, created.id, manifest.files[0]), "tampered");
    fs.writeFileSync(host.agentFile, "current body\n");
    fs.writeFileSync(stateFile, "current state\n");

    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /corrupt/);
    assert.equal(fs.readFileSync(host.agentFile, "utf8"), "current body\n");
    assert.equal(fs.readFileSync(stateFile, "utf8"), "current state\n");
  } finally {
    host.cleanup();
  }
});

test("listSnapshots skips corrupt manifests and restore rejects them", () => {
  const host = makeHost();
  try {
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    fs.writeFileSync(path.join(snapshotDir(host.dshHome, created.id), "manifest.json"), "{not json");

    assert.deepEqual(listSnapshots(host.dshHome), []);
    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /JSON|Unexpected|manifest/i);
  } finally {
    host.cleanup();
  }
});

test("a manifest containing an absolute root path is corrupt", () => {
  const host = makeHost();
  try {
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);
    manifest.roots[0].path = host.aiBase;
    writeManifest(host, created.id, manifest);
    fs.writeFileSync(host.agentFile, "keep\n");

    assert.deepEqual(listSnapshots(host.dshHome), []);
    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /manifest|root/i);
    assert.equal(fs.readFileSync(host.agentFile, "utf8"), "keep\n");
  } finally {
    host.cleanup();
  }
});

test("manifest validation rejects unknown top-level, root, and file-entry keys", () => {
  const host = makeHost();
  try {
    for (const level of ["manifest", "root", "file"]) {
      const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
      const manifest = readManifest(host, created.id);
      if (level === "manifest") manifest.unexpected = true;
      if (level === "root") manifest.roots[0].path = host.aiBase;
      if (level === "file") manifest.files[0].originalPath = host.agentFile;
      writeManifest(host, created.id, manifest);
      assert.deepEqual(listSnapshots(host.dshHome), [], `${level} extras must invalidate the snapshot`);
      assert.throws(
        () => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }),
        /manifest|root|file entry|path data/i,
      );
    }
  } finally {
    host.cleanup();
  }
});

test("manifest validation rejects duplicate file paths using platform case rules", () => {
  const host = makeHost();
  try {
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);
    const duplicatePath = process.platform === "win32" ? manifest.files[0].path.toUpperCase() : manifest.files[0].path;
    manifest.files.push({ ...manifest.files[0], path: duplicatePath });
    writeManifest(host, created.id, manifest);

    assert.deepEqual(listSnapshots(host.dshHome), []);
    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /duplicate files/i);
  } finally {
    host.cleanup();
  }
});

test("a tampered path-bearing label invalidates a manifest instead of leaking through listings", () => {
  const host = makeHost();
  try {
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);
    manifest.label = host.root;
    writeManifest(host, created.id, manifest);

    assert.deepEqual(listSnapshots(host.dshHome), []);
    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /label/i);
  } finally {
    host.cleanup();
  }
});

test("snapshot staging failure removes its incomplete mirror and temporary directories", () => {
  const host = makeHost();
  const originalOpen = fs.openSync;
  const originalFsync = fs.fsyncSync;
  const files = new Map();
  try {
    fs.openSync = (file, ...args) => {
      const fd = originalOpen(file, ...args);
      if (typeof file === "string" && file.includes(`${path.sep}files${path.sep}`)) files.set(fd, file);
      return fd;
    };
    let mirrors = 0;
    fs.fsyncSync = (fd) => {
      originalFsync(fd);
      if (!files.has(fd)) return;
      mirrors += 1;
      if (mirrors === 2) throw Object.assign(new Error("simulated mirror EIO"), { code: "EIO" });
    };

    assert.throws(() => createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] }), /EIO/);
    const snapshotRoot = path.join(host.dshHome, "dsh-purge", "snapshots");
    if (fs.existsSync(snapshotRoot)) assert.deepEqual(fs.readdirSync(snapshotRoot), []);
    assert.deepEqual(listSnapshots(host.dshHome), []);
  } finally {
    fs.openSync = originalOpen;
    fs.fsyncSync = originalFsync;
    host.cleanup();
  }
});

test("snapshot labels remove controls and redact path-bearing text before storage and output", async () => {
  const host = makeHost();
  try {
    const label = `before\u001b[31m ${host.root}\r\napply`;
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase], label });
    assert.equal(created.label, "[redacted path]");
    assert.equal(readManifest(host, created.id).label, "[redacted path]");

    const cli = spawnSync(process.execPath, [cliPath, "--snapshots", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: hostEnv(host),
    });
    assert.equal(cli.status, 0, cli.stderr || cli.stdout);
    assert.ok(!cli.stdout.includes(host.root));
    assert.ok(!/[\u0000-\u001f\u007f-\u009f]/.test(JSON.parse(cli.stdout)[0].label));

    await withEnvAsync(hostEnv(host), async () => {
      const { handlePurgeCommand } = await import("../lib/index.js");
      const listed = await handlePurgeCommand("snapshots", {}, null);
      assert.equal(listed.kind, "success");
      assert.ok(!listed.text.includes(host.root));
      assert.ok(listed.text.includes("[redacted path]"));
    });
  } finally {
    host.cleanup();
  }
});

test("unknown or traversing snapshot ids are rejected before any write", () => {
  const host = makeHost();
  try {
    fs.writeFileSync(host.agentFile, "keep\n");

    assert.throws(() => restoreSnapshot(host.dshHome, "missing-snapshot", { aiBases: [host.aiBase] }), /ENOENT|no such file/i);
    assert.throws(() => restoreSnapshot(host.dshHome, "../dsh-home", { aiBases: [host.aiBase] }), /invalid snapshot id/);
    assert.equal(fs.readFileSync(host.agentFile, "utf8"), "keep\n");
  } finally {
    host.cleanup();
  }
});

test("a tampered manifest path cannot escape its captured root", () => {
  const host = makeHost();
  try {
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);
    const outside = path.join(host.root, "escaped.txt");
    manifest.files[0].path = `../../../../${path.basename(outside)}`;
    writeManifest(host, created.id, manifest);

    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /escape|corrupt|invalid|ENOENT/i);
    assert.equal(fs.existsSync(outside), false);
  } finally {
    host.cleanup();
  }
});

test("a symlinked snapshot member directory is refused instead of followed", (t) => {
  const host = makeHost();
  try {
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);
    const memberEntry = manifest.files.find((entry) => entry.path.endsWith("/index.js"));
    const mirror = mirrorPath(host, created.id, memberEntry);
    const memberRoot = path.dirname(mirror);
    const outsideDir = path.join(host.root, "outside-copies");
    const outsideCopy = path.join(outsideDir, ...memberEntry.path.split("/"));
    fs.mkdirSync(path.dirname(outsideCopy), { recursive: true });
    fs.copyFileSync(mirror, outsideCopy);
    fs.rmSync(memberRoot, { recursive: true });
    try {
      makeDirectoryLink(outsideDir, memberRoot, "dir");
    } catch {
      t.skip("directory links are not available on this platform");
      return;
    }

    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /symlink/i);
    assert.equal(fs.readFileSync(outsideCopy, "utf8").includes("const marker = 1"), true);
  } finally {
    host.cleanup();
  }
});

test("capture and restore refuse directory links that escape a host root", (t) => {
  const host = makeHost({ backed: false });
  try {
    const outsideDir = path.join(host.root, "outside-host");
    fs.mkdirSync(outsideDir);
    fs.writeFileSync(path.join(outsideDir, "index.js"), "outside\n");
    const libDir = path.dirname(host.agentFile);
    fs.rmSync(libDir, { recursive: true });
    try {
      makeDirectoryLink(outsideDir, libDir, "dir");
    } catch {
      t.skip("directory links are not available on this platform");
      return;
    }

    assert.throws(() => createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] }), /symlink|escapes its captured root/i);
    assert.equal(fs.readFileSync(path.join(outsideDir, "index.js"), "utf8"), "outside\n");
  } finally {
    host.cleanup();
  }
});

test("restore refuses a target parent replaced by an escaping directory link", (t) => {
  const host = makeHost();
  try {
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const outsideDir = path.join(host.root, "outside-restore");
    fs.mkdirSync(outsideDir);
    const libDir = path.dirname(host.agentFile);
    fs.rmSync(libDir, { recursive: true });
    try {
      makeDirectoryLink(outsideDir, libDir, "dir");
    } catch {
      t.skip("directory links are not available on this platform");
      return;
    }

    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /symlink/i);
    assert.equal(fs.existsSync(path.join(outsideDir, "index.js")), false);
  } finally {
    host.cleanup();
  }
});

test("restore detects a target hash change made after the pre-staging baseline", () => {
  const host = makeHost();
  let restoreIntercept = () => {};
  try {
    const stateFile = addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    fs.writeFileSync(host.agentFile, "current body\n");
    fs.writeFileSync(stateFile, "current state\n");
    let raced = false;
    restoreIntercept = interceptRestoreStaging(() => {
      if (!raced) {
        raced = true;
        fs.writeFileSync(stateFile, "raced state\n");
      }
    });

    assert.throws(
      () => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }),
      /hash|changed|mismatch/i,
    );
    assert.equal(fs.readFileSync(host.agentFile, "utf8"), "current body\n");
    assert.equal(fs.readFileSync(stateFile, "utf8"), "raced state\n");
  } finally {
    restoreIntercept();
    host.cleanup();
  }
});

test("restore detects a missing target created after the pre-staging baseline", () => {
  const host = makeHost();
  let restoreIntercept = () => {};
  try {
    const stateFile = addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    fs.rmSync(stateFile);
    let raced = false;
    restoreIntercept = interceptRestoreStaging(() => {
      if (!raced) {
        raced = true;
        fs.writeFileSync(stateFile, "created during staging\n");
      }
    });

    assert.throws(
      () => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }),
      /exist|changed|mismatch/i,
    );
    assert.equal(fs.readFileSync(stateFile, "utf8"), "created during staging\n");
  } finally {
    restoreIntercept();
    host.cleanup();
  }
});

test("restore rechecks directory-component identity immediately before rename", () => {
  const host = makeHost();
  let restoreIntercept = () => {};
  try {
    addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);
    const hostRootId = manifest.roots.find((root) => root.kind === "host").id;
    manifest.files.sort((a, b) => Number(a.rootId !== hostRootId) - Number(b.rootId !== hostRootId));
    writeManifest(host, created.id, manifest);
    const libDir = path.dirname(host.agentFile);
    let stageCount = 0;
    let swapped = false;
    restoreIntercept = interceptRestoreStaging(() => {}, () => {
      stageCount += 1;
      if (swapped || stageCount !== manifest.files.length) return;
      swapped = true;
      const oldDir = `${libDir}.old`;
      fs.renameSync(libDir, oldDir);
      fs.mkdirSync(libDir);
      fs.writeFileSync(host.agentFile, "replacement component\n");
      fs.writeFileSync(host.bootstrapFile, "replacement bootstrap\n");
    });

    assert.throws(
      () => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }),
      /identity|changed|component/i,
    );
    assert.equal(swapped, true);
    assert.equal(fs.readFileSync(host.agentFile, "utf8"), "replacement component\n");
    assert.equal(fs.readFileSync(host.bootstrapFile, "utf8"), "replacement bootstrap\n");
  } finally {
    restoreIntercept();
    host.cleanup();
  }
});

test("restore verifies the restored hash before compensation and surfaces compensation failures", () => {
  const host = makeHost();
  const originalRename = fs.renameSync;
  try {
    const stateFile = addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    fs.writeFileSync(host.agentFile, "current body\n");
    fs.writeFileSync(stateFile, "current state\n");
    let restoreRenames = 0;
    let editedTarget;
    fs.renameSync = (source, target) => {
      if (typeof source === "string" && source.includes(".dsh-purge-restore-")) {
        restoreRenames += 1;
        if (restoreRenames === 1) {
          originalRename(source, target);
          editedTarget = target;
          fs.writeFileSync(editedTarget, "external edit after restore\n");
          return;
        }
        throw Object.assign(new Error("simulated commit EIO"), { code: "EIO" });
      }
      originalRename(source, target);
    };

    assert.throws(
      () => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }),
      (error) => {
        assert.ok(error instanceof AggregateError, "compensation failure must be surfaced with the commit failure");
        assert.ok(error.errors.some((cause) => /compensation failed.*restored target hash changed before compensation/i.test(cause.message)));
        return true;
      },
    );
    assert.equal(restoreRenames, 2);
    assert.ok(editedTarget, "the first actual restore target must be externally edited");
    assert.equal(fs.readFileSync(editedTarget, "utf8"), "external edit after restore\n");
  } finally {
    fs.renameSync = originalRename;
    host.cleanup();
  }
});

test("staging failure removes newly created empty directories in reverse order", () => {
  const host = makeHost();
  let restoreIntercept = () => {};
  try {
    const stateFile = addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    fs.rmSync(path.join(host.dshHome, "profiles"), { recursive: true });
    restoreIntercept = interceptRestoreStaging((file) => {
      if (file.includes("dsh-compaction-instant")) {
        throw Object.assign(new Error("simulated staging EIO"), { code: "EIO" });
      }
    });

    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /EIO/);
    assert.equal(fs.existsSync(path.join(host.dshHome, "profiles")), false);
    assert.equal(fs.existsSync(stateFile), false);
  } finally {
    restoreIntercept();
    host.cleanup();
  }
});

test("commit failure removes newly created empty directories after compensation", () => {
  const host = makeHost();
  const originalRename = fs.renameSync;
  try {
    addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    fs.rmSync(path.join(host.dshHome, "profiles"), { recursive: true });
    fs.renameSync = (source, target) => {
      if (typeof source === "string" && source.includes(".dsh-purge-restore-") && String(target).includes("dsh-compaction-instant")) {
        throw Object.assign(new Error("simulated commit EIO"), { code: "EIO" });
      }
      originalRename(source, target);
    };

    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /EIO/);
    assert.equal(fs.existsSync(path.join(host.dshHome, "profiles")), false);
  } finally {
    fs.renameSync = originalRename;
    host.cleanup();
  }
});

test("compensation failure still removes newly created empty directories", () => {
  const host = makeHost();
  const originalRename = fs.renameSync;
  try {
    addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const manifest = readManifest(host, created.id);
    const hostRootId = manifest.roots.find((root) => root.kind === "host").id;
    manifest.files.sort((a, b) => Number(a.rootId !== hostRootId) - Number(b.rootId !== hostRootId));
    writeManifest(host, created.id, manifest);
    fs.rmSync(path.join(host.dshHome, "profiles"), { recursive: true });
    let commitFailed = false;
    let restoreRenames = 0;
    fs.renameSync = (source, target) => {
      if (typeof source === "string" && source.includes(".dsh-purge-restore-")) {
        restoreRenames += 1;
        if (restoreRenames === manifest.files.length) {
          commitFailed = true;
          throw Object.assign(new Error("simulated commit EIO"), { code: "EIO" });
        }
      }
      if (commitFailed && typeof source === "string" && source.endsWith(".tmp")) {
        throw Object.assign(new Error("simulated compensation EIO"), { code: "EIO" });
      }
      originalRename(source, target);
    };

    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /compensation/i);
    assert.equal(fs.existsSync(path.join(host.dshHome, "profiles")), false);
  } finally {
    fs.renameSync = originalRename;
    host.cleanup();
  }
});

test("directory cleanup preserves newly created directories that are no longer empty", () => {
  const host = makeHost();
  let restoreIntercept = () => {};
  try {
    addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const profiles = path.join(host.dshHome, "profiles");
    fs.rmSync(profiles, { recursive: true });
    restoreIntercept = interceptRestoreStaging((file) => {
      if (file.includes("dsh-compaction-instant")) {
        fs.writeFileSync(path.join(profiles, "keep.txt"), "external\n");
        throw Object.assign(new Error("simulated staging EIO"), { code: "EIO" });
      }
    });

    assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /EIO/);
    assert.equal(fs.readFileSync(path.join(profiles, "keep.txt"), "utf8"), "external\n");
  } finally {
    restoreIntercept();
    host.cleanup();
  }
});

test("directory cleanup reports and preserves a swapped newly created directory", () => {
  const host = makeHost();
  let restoreIntercept = () => {};
  try {
    const stateFile = addStateTarget(host);
    const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
    const sourceDirectory = path.dirname(stateFile);
    fs.rmSync(path.join(host.dshHome, "profiles"), { recursive: true });
    let swapped = false;
    restoreIntercept = interceptRestoreStaging(() => {}, (file) => {
      if (swapped || !file.includes("dsh-compaction-instant")) return;
      swapped = true;
      fs.renameSync(sourceDirectory, `${sourceDirectory}.original`);
      fs.mkdirSync(sourceDirectory);
      fs.writeFileSync(path.join(sourceDirectory, "replacement.txt"), "replacement directory\n");
      throw Object.assign(new Error("simulated staging EIO"), { code: "EIO" });
    });

    assert.throws(
      () => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }),
      (error) => {
        assert.ok(error instanceof AggregateError, `an identity-swapped directory must be reported with the staging failure; got ${error}`);
        assert.ok(error.errors.some((cause) => /identity changed before cleanup/i.test(cause.message)));
        return true;
      },
    );
    assert.equal(swapped, true);
    assert.equal(fs.readFileSync(path.join(sourceDirectory, "replacement.txt"), "utf8"), "replacement directory\n");
  } finally {
    restoreIntercept();
    host.cleanup();
  }
});

test("CLI snapshot, snapshots, and rollback round-trip a fake host without leaking paths", () => {
  const host = makeHost();
  try {
    const env = hostEnv(host);
    const created = spawnSync(process.execPath, [cliPath, "--snapshot", "cli-check", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
      env,
    });
    assert.equal(created.status, 0, created.stderr || created.stdout);
    assert.ok(!created.stdout.includes(host.root));
    const summary = JSON.parse(created.stdout);
    assert.equal(summary.label, "cli-check");

    const listed = spawnSync(process.execPath, [cliPath, "--snapshots", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
      env,
    });
    assert.equal(listed.status, 0, listed.stderr || listed.stdout);
    assert.ok(!listed.stdout.includes(host.root));
    const snapshots = JSON.parse(listed.stdout);
    assert.equal(snapshots.length, 1);
    assert.equal(snapshots[0].id, summary.id);

    fs.writeFileSync(host.agentFile, "cli changed\n");
    const restored = spawnSync(process.execPath, [cliPath, "--rollback", summary.id, "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
      env,
    });
    assert.equal(restored.status, 0, restored.stderr || restored.stdout);
    assert.equal(JSON.parse(restored.stdout).restored, summary.fileCount);
    assert.match(fs.readFileSync(host.agentFile, "utf8"), /const marker = 1/);
  } finally {
    host.cleanup();
  }
});

test("CLI and slash help advertise snapshot, snapshots, and rollback", async () => {
  const host = makeHost();
  try {
    const cli = spawnSync(process.execPath, [cliPath, "--help"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: hostEnv(host),
    });
    assert.equal(cli.status, 0, cli.stderr || cli.stdout);
    assert.match(cli.stdout, /--snapshot\b/);
    assert.match(cli.stdout, /--snapshots\b/);
    assert.match(cli.stdout, /--rollback\b/);

    const { handlePurgeCommand } = await import("../lib/index.js");
    const help = await handlePurgeCommand("help", {}, null);
    assert.equal(help.kind, "success");
    assert.match(help.text, /\/purge snapshot\b/);
    assert.match(help.text, /\/purge snapshots\b/);
    assert.match(help.text, /\/purge rollback\b/);
  } finally {
    host.cleanup();
  }
});

test("registered purge command metadata advertises snapshot, snapshots, and rollback", async () => {
  const host = makeHost();
  const disposers = [];
  const commands = [];
  try {
    await withEnvAsync(hostEnv(host), async () => {
      const { apply } = await import("../lib/index.js");
      const ctx = {
        systemPrompt: { section: () => () => {} },
        inject: () => {},
        effect(factory) {
          const dispose = factory();
          if (typeof dispose === "function") disposers.push(dispose);
          return dispose;
        },
        get(name) {
          if (name === "commands") return { register: (spec) => commands.push(spec) };
          return undefined;
        },
      };
      apply(ctx, { enabled: true, autoApplyOnStart: false });
      const purge = commands.find((spec) => spec.name === "purge");
      assert.ok(purge);
      assert.match(purge.description, /snapshot/);
      assert.match(purge.description, /snapshots/);
      assert.match(purge.description, /rollback/);
      assert.match(purge.input.hint, /snapshot \[label\]/);
      assert.match(purge.input.hint, /snapshots/);
      assert.match(purge.input.hint, /rollback <id>/);
    });
  } finally {
    for (const dispose of disposers.reverse()) dispose();
    host.cleanup();
  }
});

test("slash commands create, list, and roll back snapshots without leaking paths", async () => {
  const host = makeHost();
  try {
    await withEnvAsync(hostEnv(host), async () => {
      const { handlePurgeCommand } = await import("../lib/index.js");
      const empty = await handlePurgeCommand("snapshots", {}, null);
      const createdResult = await handlePurgeCommand("snapshot before slash", {}, null);
      const listed = await handlePurgeCommand("snapshots", {}, null);
      assert.equal(empty.kind, "success");
      assert.equal(createdResult.kind, "success");
      assert.equal(listed.kind, "success");
      assert.equal([empty.text, createdResult.text, listed.text].some((text) => text.includes(host.root)), false);
      const id = createdResult.text.match(/snapshot: (\S+)/)?.[1];
      assert.ok(id);
      assert.ok(listed.text.includes(id), "snapshots command must list the created id");

      fs.writeFileSync(host.agentFile, "slash changed\n");
      const restored = await handlePurgeCommand(`rollback ${id}`, {}, null);
      assert.equal(restored.kind, "success");
      assert.match(fs.readFileSync(host.agentFile, "utf8"), /const marker = 1/);
    });
  } finally {
    host.cleanup();
  }
});

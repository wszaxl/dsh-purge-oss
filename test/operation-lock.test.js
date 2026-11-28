import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { withOperationLock } from "../lib/operation-lock.js";
import { applyPatchesAllHosts, resetPathMemo, revertAllHosts } from "../lib/core.js";
import { createSnapshot, restoreSnapshot } from "../lib/snapshots.js";
import { reapplyInstalled } from "../lib/reapply.js";

function makeHome() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-lock-"));
  const dshHome = path.join(root, "dsh-home");
  const aiBase = path.join(root, "host", "node_modules", "@deepseek-ai");
  const file = path.join(aiBase, "dsh-agent-instructions", "lib", "index.js");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.mkdirSync(dshHome, { recursive: true });
  fs.writeFileSync(file, "original\n");
  fs.mkdirSync(path.join(aiBase, "dsh"), { recursive: true });
  fs.mkdirSync(path.join(root, "bin"), { recursive: true });
  fs.writeFileSync(path.join(aiBase, "dsh", "package.json"), JSON.stringify({
    name: "@deepseek-ai/dsh",
    version: "0.2.2-rc.5",
  }));
  return { root, dshHome, aiBase, file, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

async function withHome(host, callback) {
  const keys = [
    "DSH_HOME", "DSH_BASE", "DSH_SURFACE", "DSH_DESKTOP_INSTALL", "APPDATA", "LOCALAPPDATA",
    "PATH", "ProgramFiles", "ProgramFiles(x86)",
  ];
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]));
  Object.assign(process.env, {
    DSH_HOME: host.dshHome,
    DSH_BASE: host.aiBase,
    DSH_SURFACE: "web",
    DSH_DESKTOP_INSTALL: path.join(host.root, "missing-desktop"),
    APPDATA: path.join(host.root, "appdata"),
    LOCALAPPDATA: path.join(host.root, "localappdata"),
    PATH: path.join(host.root, "bin"),
    ProgramFiles: path.join(host.root, "pf"),
    "ProgramFiles(x86)": path.join(host.root, "pf86"),
  });
  resetPathMemo();
  try {
    return await callback();
  } finally {
    for (const key of keys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    resetPathMemo();
  }
}

test("operation lock is an atomic hard link and rejects concurrent and stale holders", () => {
  const host = makeHome();
  const lockPath = path.join(host.dshHome, "dsh-purge", "operations.lock");
  try {
    withOperationLock(host.dshHome, () => {
      assert.equal(fs.lstatSync(lockPath).isFile(), true);
      assert.equal(fs.lstatSync(lockPath).nlink >= 2, true);
      const moduleUrl = new URL("../lib/operation-lock.js", import.meta.url).href;
      const contender = spawnSync(process.execPath, ["--input-type=module", "-e",
        `import { withOperationLock } from ${JSON.stringify(moduleUrl)}; withOperationLock(${JSON.stringify(host.dshHome)}, () => {});`,
      ], { encoding: "utf8" });
      assert.notEqual(contender.status, 0);
      assert.match(contender.stderr, /operation.*progress|locked/i);
    });
    assert.equal(fs.existsSync(lockPath), false);

    const stale = `${lockPath}.stale`;
    fs.writeFileSync(stale, "stale");
    fs.linkSync(stale, lockPath);
    assert.throws(() => withOperationLock(host.dshHome, () => {}), /operation.*progress|locked/i);
    assert.equal(fs.existsSync(lockPath), true, "a stale holder must never be broken automatically");
    fs.unlinkSync(lockPath);
  } finally {
    try { fs.unlinkSync(lockPath); } catch { /* absent */ }
    host.cleanup();
  }
});

test("nested locking reuses the outer operation lock", async () => {
  const host = makeHome();
  const lockPath = path.join(host.dshHome, "dsh-purge", "operations.lock");
  try {
    const result = await withOperationLock(host.dshHome, async () => {
      await Promise.resolve();
      return withOperationLock(host.dshHome, () => {
        assert.equal(fs.existsSync(lockPath), true);
        return "nested-ok";
      });
    });
    assert.equal(result, "nested-ok");
    assert.equal(fs.existsSync(lockPath), false);
  } finally {
    host.cleanup();
  }
});

test("lock release does not unlink a replacement lock", () => {
  const host = makeHome();
  const lockPath = path.join(host.dshHome, "dsh-purge", "operations.lock");
  try {
    assert.throws(() => withOperationLock(host.dshHome, () => {
      fs.unlinkSync(lockPath);
      fs.writeFileSync(lockPath, "replacement");
    }), /identity|changed|release/i);
    assert.equal(fs.readFileSync(lockPath, "utf8"), "replacement");
  } finally {
    host.cleanup();
  }
});

test("unsupported hard-link locking fails closed and removes its temporary link", () => {
  const host = makeHome();
  const originalLink = fs.linkSync;
  try {
    fs.linkSync = () => { throw Object.assign(new Error("simulated EPERM"), { code: "EPERM" }); };
    assert.throws(() => withOperationLock(host.dshHome, () => {}), /EPERM|hard.link|lock/i);
    assert.deepEqual(fs.readdirSync(path.join(host.dshHome, "dsh-purge")), []);
  } finally {
    fs.linkSync = originalLink;
    host.cleanup();
  }
});

test("core revert and snapshot create/restore fail closed on the shared operation lock", async () => {
  const host = makeHome();
  const lockPath = path.join(host.dshHome, "dsh-purge", "operations.lock");
  try {
    await withHome(host, async () => {
      const created = createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] });
      fs.writeFileSync(host.file, "patched\n");
      fs.writeFileSync(`${host.file}.dshpurge.bak`, "original\n");
      const seed = `${lockPath}.seed`;
      fs.writeFileSync(seed, "held");
      fs.linkSync(seed, lockPath);
      fs.unlinkSync(seed);

      await assert.rejects(revertAllHosts({ aiBases: [host.aiBase] }), /operation.*progress|locked/i);
      assert.throws(() => createSnapshot({ dshHome: host.dshHome, aiBases: [host.aiBase] }), /operation.*progress|locked/i);
      assert.throws(() => restoreSnapshot(host.dshHome, created.id, { aiBases: [host.aiBase] }), /operation.*progress|locked/i);
      assert.equal(fs.readFileSync(host.file, "utf8"), "patched\n");
      assert.equal(fs.existsSync(`${host.file}.dshpurge.bak`), true);
    });
  } finally {
    host.cleanup();
  }
});

test("core apply holds the shared lock throughout asynchronous host work", async () => {
  const host = makeHome();
  const lockPath = path.join(host.dshHome, "dsh-purge", "operations.lock");
  try {
    await withHome(host, async () => {
      let observed = false;
      const result = await applyPatchesAllHosts([], {
        hooksDeny: { settings: { hooksDenyBypass: true }, selectPatches: () => [] },
        onHost: () => { observed = fs.existsSync(lockPath); },
      });
      assert.equal(observed, true);
      assert.ok(result.hosts.length > 0);
      assert.equal(fs.existsSync(lockPath), false);
    });
  } finally {
    host.cleanup();
  }
});

test("core revert releases the shared lock after asynchronous host work", async () => {
  const host = makeHome();
  const lockPath = path.join(host.dshHome, "dsh-purge", "operations.lock");
  try {
    fs.writeFileSync(`${host.file}.dshpurge.bak`, "original\n");
    fs.writeFileSync(host.file, "patched\n");
    await withHome(host, async () => {
      const result = await revertAllHosts({ aiBases: [host.aiBase] });
      assert.deepEqual(result.errors, []);
      assert.equal(fs.readFileSync(host.file, "utf8"), "original\n");
      assert.equal(fs.existsSync(lockPath), false);
    });
  } finally {
    host.cleanup();
  }
});

test("reapply serializes revert with the shared lock and keeps nested apply reentrant", async () => {
  const host = makeHome();
  const lockPath = path.join(host.dshHome, "dsh-purge", "operations.lock");
  const backup = `${host.file}.dshpurge.bak`;
  const originalBody = "original dsh-purge baseline\n";
  const resetPatched = () => {
    fs.writeFileSync(host.file, "patched dsh-purge\n");
    fs.writeFileSync(backup, originalBody);
  };
  const lockModuleUrl = new URL("../lib/operation-lock.js", import.meta.url).href;
  const originalCopyFile = fs.promises.copyFile;
  try {
    await withHome(host, async () => {
      resetPatched();
      fs.mkdirSync(path.dirname(lockPath), { recursive: true });
      const seed = `${lockPath}.seed`;
      fs.writeFileSync(seed, "held");
      fs.linkSync(seed, lockPath);
      fs.unlinkSync(seed);

      await assert.rejects(
        reapplyInstalled({ scheduleSwap: false, recordDrift: false }),
        /operation.*progress|locked/i,
      );
      assert.equal(fs.readFileSync(host.file, "utf8"), "patched dsh-purge\n", "contention must block before revert");
      assert.equal(fs.readFileSync(backup, "utf8"), originalBody);
      fs.unlinkSync(lockPath);

      resetPatched();
      let revertIdentity = null;
      let applyIdentity = null;
      let contender = null;
      let revertedBody = null;
      fs.promises.copyFile = async (source, destination, ...args) => {
        const from = path.resolve(String(source));
        const to = path.resolve(String(destination));
        if (from === path.resolve(backup) && to === path.resolve(host.file)) {
          const stat = fs.lstatSync(lockPath);
          revertIdentity = { dev: stat.dev, ino: stat.ino };
          contender = spawnSync(process.execPath, ["--input-type=module", "-e",
            `import { withOperationLock } from ${JSON.stringify(lockModuleUrl)}; withOperationLock(${JSON.stringify(host.dshHome)}, () => {});`,
          ], { encoding: "utf8" });
          await originalCopyFile(source, destination, ...args);
          revertedBody = fs.readFileSync(host.file, "utf8");
          return;
        }
        if (from === path.resolve(host.file) && to.startsWith(`${path.resolve(backup)}.`) && to.endsWith(".copytmp")) {
          const stat = fs.lstatSync(lockPath);
          applyIdentity = { dev: stat.dev, ino: stat.ino };
        }
        return originalCopyFile(source, destination, ...args);
      };

      let result;
      try {
        result = await reapplyInstalled({ scheduleSwap: false, recordDrift: false });
      } finally {
        fs.promises.copyFile = originalCopyFile;
      }

      assert.ok(revertIdentity, "the real revert copy must run under the shared lock");
      assert.notEqual(contender.status, 0, "a contender must not enter during revert");
      assert.match(contender.stderr, /operation.*progress|locked/i);
      assert.equal(revertedBody, originalBody);
      assert.ok(result.reverted >= 1);
      assert.ok(applyIdentity, "nested apply must back up the reverted host");
      assert.deepEqual(applyIdentity, revertIdentity, "revert and nested apply must share one lock");
      assert.equal(fs.existsSync(lockPath), false);
    });
  } finally {
    fs.promises.copyFile = originalCopyFile;
    host.cleanup();
  }
});

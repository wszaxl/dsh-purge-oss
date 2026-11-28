import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { patchShim, resetPathMemo, revertAllHosts } from "../../lib/core.js";
import { makeTempHost } from "../helpers/temp-host.js";

const BAK_SUFFIX = ".dshpurge.bak";
const ISOLATED_ENV_KEYS = [
  "DSH_HOME",
  "DSH_BASE",
  "DSH_SURFACE",
  "DSH_DESKTOP_INSTALL",
  "APPDATA",
  "LOCALAPPDATA",
];

function makeHost(original) {
  const host = makeTempHost();
  const file = path.join(host.aiBase, "dsh-agent-instructions", "lib", "index.js");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, original);
  return { ...host, file, original };
}

function isolateEnvironment(host) {
  const previous = Object.fromEntries(ISOLATED_ENV_KEYS.map((key) => [key, process.env[key]]));
  const dshHome = path.join(host.root, "dsh-home");
  fs.mkdirSync(dshHome, { recursive: true });
  process.env.DSH_HOME = dshHome;
  delete process.env.DSH_BASE;
  process.env.DSH_SURFACE = "web";
  process.env.DSH_DESKTOP_INSTALL = path.join(host.root, "desktop-install");
  process.env.APPDATA = path.join(host.root, "appdata");
  process.env.LOCALAPPDATA = path.join(host.root, "localappdata");
  return () => {
    for (const key of ISOLATED_ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  };
}

test("revertAllHosts reverts exactly the two injected temporary hosts in order", async () => {
  const hostA = makeHost(Buffer.from("original host a\r\n"));
  let hostB;
  let restoreEnvironment = () => {};
  try {
    hostB = makeHost(Buffer.from("original host b\n"));
    restoreEnvironment = isolateEnvironment(hostA);

    for (const [index, host] of [hostA, hostB].entries()) {
      fs.writeFileSync(`${host.file}${BAK_SUFFIX}`, host.original);
      fs.writeFileSync(host.file, Buffer.from(`patched host ${index}\n`));
    }

    const options = { aiBases: [hostB.aiBase, hostA.aiBase] };
    Object.defineProperty(options, "discover", {
      get() {
        throw new Error("host discovery must not run when aiBases is injected");
      },
    });

    const result = await revertAllHosts(options);

    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.reverted, [hostB.file, hostA.file]);
    for (const host of [hostA, hostB]) {
      assert.deepEqual(fs.readFileSync(host.file), host.original);
      assert.equal(fs.existsSync(`${host.file}${BAK_SUFFIX}`), false);
    }
  } finally {
    try {
      restoreEnvironment();
    } finally {
      try {
        hostB?.cleanup();
      } finally {
        hostA.cleanup();
      }
    }
  }
});

test("revertAllHosts rejects every non-array injected aiBases value before discovery", async () => {
  for (const aiBases of ["", null, {}, 42]) {
    const options = { aiBases };
    Object.defineProperty(options, "discover", {
      get() {
        throw new Error("host discovery must not run for invalid aiBases");
      },
    });
    await assert.rejects(revertAllHosts(options), TypeError);
  }
});

test("revertAllHosts defaults to shallow discovery and opts into deep discovery", () => {
  const source = fs.readFileSync(new URL("../../lib/core.js", import.meta.url), "utf8");
  const start = source.indexOf("export async function revertAllHosts");
  const end = source.indexOf("\nexport ", start + 1);
  assert.ok(start >= 0 && end > start, "revertAllHosts region must exist");
  const region = source.slice(start, end);
  assert.match(region, /enumeratePatchAiBases\(\{ discover: options\.discover === true \}\)/);
});

const HANDLER_REGIONS = [
  ["slash revert", /case "revert":[\s\S]*?(?=case "uninstall":)/],
  ["purge_revert registration", /ctx\.tools\.register\(\{\s*name: "purge_revert"[\s\S]*?\n\s*\}\);/],
  ["HTTP /dsh-purge/revert", /path: "\/dsh-purge\/revert"[\s\S]*?\n\s*\}, "dsh-purge: revert"\);/],
];

for (const [name, pattern] of HANDLER_REGIONS) {
  test(`${name} region uses only the multi-host core revert API`, () => {
    const source = fs.readFileSync(new URL("../../lib/index.js", import.meta.url), "utf8");
    const region = source.match(pattern)?.[0];
    assert.ok(region, `${name} region must exist`);
    assert.match(region, /core\.revertAllHosts\(\)/, `${name} must call core.revertAllHosts()`);
    assert.doesNotMatch(region, /core\.revertAll\(/, `${name} must not call single-host core.revertAll()`);
    if (name === "HTTP /dsh-purge/revert") {
      assert.match(region, /error: result\.errors > 0 \? "incomplete" : ""/);
    }
  });
}

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const cliPath = fileURLToPath(new URL("../../bin/dsh-purge.js", import.meta.url));
const uninstallUrl = new URL("../../lib/uninstall.js", import.meta.url).href;
const ISOLATED_CHILD_ENV_KEYS = new Set([
  "path", "home", "userprofile", "appdata", "localappdata", "programfiles", "programfiles(x86)",
  "npm_config_prefix", "dsh_home", "dsh_base", "dsh_surface", "dsh_desktop_install",
  "dsh_purge_deep_aibase_scan", "electron_run_as_node",
]);

function childEnvironment(host, extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!ISOLATED_CHILD_ENV_KEYS.has(key.toLowerCase())) env[key] = value;
  }
  const home = path.join(host.root, "isolated-home");
  const appdata = path.join(host.root, "isolated-appdata");
  const localappdata = path.join(host.root, "isolated-localappdata");
  const npmPrefix = path.join(host.root, "isolated-npm");
  for (const dir of [home, appdata, localappdata, npmPrefix]) fs.mkdirSync(dir, { recursive: true });
  Object.assign(env, {
    HOME: home,
    USERPROFILE: home,
    APPDATA: appdata,
    LOCALAPPDATA: localappdata,
    ProgramFiles: path.join(host.root, "isolated-program-files"),
    "ProgramFiles(x86)": path.join(host.root, "isolated-program-files-x86"),
    npm_config_prefix: npmPrefix,
    DSH_HOME: path.join(host.root, "isolated-dsh-home"),
    DSH_BASE: host.aiBase,
    DSH_SURFACE: "web",
    DSH_DESKTOP_INSTALL: host.root,
    PATH: "",
  }, extra);
  fs.mkdirSync(env.DSH_HOME, { recursive: true });
  return env;
}

function runChild(args, env) {
  return spawnSync(process.execPath, args, {
    cwd: repoRoot,
    env,
    encoding: "utf8",
    timeout: 60000,
  });
}

function resultJson(result) {
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  const line = result.stdout.split(/\r?\n/).find((entry) => entry.startsWith("RESULT:"));
  assert.ok(line, `child must emit a result: ${result.stdout}`);
  return JSON.parse(line.slice("RESULT:".length));
}

for (const [name, file, pattern] of [
  ["uninstall patch cleanup", "lib/uninstall.js", /export async function uninstallPurge[\s\S]*?(?=export function scheduleCleanupRestart)/],
  ["CLI revert cleanup", "bin/dsh-purge.js", /mode === "--revert"[\s\S]*?(?=mode === "--uninstall")/],
]) {
  test(`${name} uses multi-host core cleanup APIs`, () => {
    const region = fs.readFileSync(path.join(repoRoot, file), "utf8").match(pattern)?.[0];
    assert.ok(region, `${name} region must exist`);
    assert.match(region, /core\.revertAllHosts\(/, `${name} must use revertAllHosts`);
    assert.doesNotMatch(region, /core\.revertAll\(/, `${name} must not use single-host revertAll`);
    assert.match(region, /core\.revertAllShims\(\)/, `${name} must use revertAllShims`);
    assert.doesNotMatch(region, /core\.revertShim\(/, `${name} must not use single-directory revertShim`);
    if (file === "bin/dsh-purge.js") {
      assert.match(region, /core\.revertAllHosts\(\{\s*discover:\s*args\.includes\("--discover"\)\s*\}\)/,
        "CLI --discover must opt into deep host discovery");
    } else {
      assert.match(region, /report\.patches\?\.errors\?\.length/, "uninstall must inspect multi-host revert errors");
      assert.match(region, /report\.cleanup = \[\]/, "uninstall must fail closed before cleanup");
    }
  });
}

test("CLI help documents optional deep discovery for revert", () => {
  const host = makeTempHost();
  try {
    const result = runChild([cliPath, "--help"], childEnvironment(host));
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /--revert\s+\[--discover\]/);
    assert.match(result.stdout, /--discover/);
  } finally {
    host.cleanup();
  }
});

test("uninstall reverts every discovered temporary host and preserves its report shape", () => {
  const hostA = makeHost(Buffer.from("uninstall original a\r\n"));
  const hostB = makeHost(Buffer.from("uninstall original b\n"));
  try {
    for (const [index, host] of [hostA, hostB].entries()) {
      fs.writeFileSync(`${host.file}${BAK_SUFFIX}`, host.original);
      fs.writeFileSync(host.file, `uninstall patched ${index}\n`);
    }
    const env = childEnvironment(hostA, {
      DSH_DESKTOP_INSTALL: [hostA.root, hostB.root].join(path.delimiter),
    });
    const script = `import { uninstallPurge } from ${JSON.stringify(uninstallUrl)}; const result = await uninstallPurge(); console.log("RESULT:" + JSON.stringify(result));`;
    const result = resultJson(runChild(["--input-type=module", "-e", script], env));

    assert.equal(result.ok, true);
    assert.equal(result.applied, true);
    assert.equal(result.reverted, true);
    assert.deepEqual(result.errors, []);
    assert.deepEqual(result.patches.errors, []);
    assert.deepEqual(result.patches.reverted, [hostA.file, hostB.file]);
    for (const host of [hostA, hostB]) {
      assert.deepEqual(fs.readFileSync(host.file), host.original);
      assert.equal(fs.existsSync(`${host.file}${BAK_SUFFIX}`), false);
    }
  } finally {
    hostB.cleanup();
    hostA.cleanup();
  }
});

test("uninstall fails closed when any discovered host has an empty backup", () => {
  const hostA = makeHost(Buffer.from("fail-closed original a\n"));
  const hostB = makeHost(Buffer.from("fail-closed original b\n"));
  try {
    fs.writeFileSync(`${hostA.file}${BAK_SUFFIX}`, hostA.original);
    fs.writeFileSync(hostA.file, "fail-closed patched a\n");
    fs.writeFileSync(`${hostB.file}${BAK_SUFFIX}`, Buffer.alloc(0));
    fs.writeFileSync(hostB.file, "fail-closed user content must survive\n");
    const env = childEnvironment(hostA, {
      DSH_DESKTOP_INSTALL: [hostA.root, hostB.root].join(path.delimiter),
    });
    const script = `import { uninstallPurge } from ${JSON.stringify(uninstallUrl)}; const result = await uninstallPurge(); console.log("RESULT:" + JSON.stringify(result));`;
    const result = resultJson(runChild(["--input-type=module", "-e", script], env));

    assert.equal(result.ok, false);
    assert.equal(result.needRestart, false);
    assert.deepEqual(result.cleanup, []);
    assert.deepEqual(result.patches.errors, [[hostB.file, "empty_backup"]]);
    assert.deepEqual(fs.readFileSync(hostA.file), hostA.original);
    assert.equal(fs.readFileSync(hostB.file, "utf8"), "fail-closed user content must survive\n");
  } finally {
    hostB.cleanup();
    hostA.cleanup();
  }
});

test("uninstall fails closed when a clean primary has a failed secondary host", () => {
  const hostA = makeHost(Buffer.from("clean primary host content\n"));
  const hostB = makeHost(Buffer.from("failed secondary host content\n"));
  try {
    fs.writeFileSync(`${hostB.file}${BAK_SUFFIX}`, Buffer.alloc(0));
    fs.writeFileSync(hostB.file, "failed secondary user content must survive\n");
    const env = childEnvironment(hostA, {
      DSH_DESKTOP_INSTALL: [hostA.root, hostB.root].join(path.delimiter),
    });
    const script = `import { uninstallPurge } from ${JSON.stringify(uninstallUrl)}; const stages = []; const result = await uninstallPurge({ onStage: (stage) => stages.push(stage) }); result.stages = stages; console.log("RESULT:" + JSON.stringify(result));`;
    const result = resultJson(runChild(["--input-type=module", "-e", script], env));

    assert.equal(result.applied, false, "the clean primary must not mask secondary work");
    assert.equal(result.ok, false);
    assert.equal(result.needRestart, false);
    assert.deepEqual(result.stages, ["locate", "revert"]);
    assert.deepEqual(result.cleanup, []);
    assert.deepEqual(result.patches.errors, [[hostB.file, "empty_backup"]]);
    assert.equal(fs.readFileSync(hostA.file, "utf8"), "clean primary host content\n");
    assert.equal(fs.readFileSync(hostB.file, "utf8"), "failed secondary user content must survive\n");
    assert.equal(fs.existsSync(`${hostB.file}${BAK_SUFFIX}.bad`), true);
  } finally {
    hostB.cleanup();
    hostA.cleanup();
  }
});

test("CLI revert restores shims from every temporary PATH directory", async () => {
  const host = makeHost(Buffer.from("cli revert host original\n"));
  const shimDirA = path.join(host.root, "shim-a");
  const shimDirB = path.join(host.root, "shim-b");
  const envKeys = ["DSH_HOME", "DSH_SURFACE", "DSH_DESKTOP_INSTALL", "APPDATA", "LOCALAPPDATA", "HOME", "USERPROFILE", "PATH", "npm_config_prefix"];
  const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  try {
    const originals = [];
    for (const [index, dir] of [shimDirA, shimDirB].entries()) {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, "dsh");
      const original = `#!/bin/sh\nprintf 'original-${index}\\n'\n`;
      fs.writeFileSync(file, original);
      originals.push({ file, original });
    }
    const env = childEnvironment(host, { PATH: [shimDirA, shimDirB].join(path.delimiter) });
    for (const key of envKeys) {
      if (env[key] === undefined) delete process.env[key];
      else process.env[key] = env[key];
    }
    resetPathMemo();
    for (const dir of [shimDirA, shimDirB]) {
      const patched = await patchShim(dir);
      assert.equal(patched.dsh, "patched");
      assert.match(fs.readFileSync(path.join(dir, "dsh"), "utf8"), /dsh-purge shim begin/);
    }

    const result = runChild([cliPath, "--revert"], env);

    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
    for (const { file, original } of originals) {
      assert.equal(fs.readFileSync(file, "utf8"), original);
    }
  } finally {
    resetPathMemo();
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    host.cleanup();
  }
});


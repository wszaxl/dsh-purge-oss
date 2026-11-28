import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { makeTempHost } from "../helpers/temp-host.js";
import {
  ALL_PATCHES,
  applyReplacementsToText,
  backupAll,
  mergeApplyReports,
  refreshStaleBaksForUpgrade,
  restoreMissingOriginalsFromBak,
  revertAll,
  targetFiles,
} from "../../lib/core.js";

const BAK_SUFFIX = ".dshpurge.bak";
const ISOLATED_ENV_KEYS = [
  "DSH_HOME",
  "DSH_SURFACE",
  "DSH_DESKTOP_INSTALL",
  "APPDATA",
  "LOCALAPPDATA",
];

function makeDummyHost(entries) {
  const host = makeTempHost();
  const files = [];
  for (const [relative, content] of Object.entries(entries)) {
    const file = path.join(host.aiBase, ...relative.split("/"));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const original = Buffer.isBuffer(content) ? Buffer.from(content) : Buffer.from(content, "utf8");
    fs.writeFileSync(file, original);
    files.push({ relative, file, original });
  }
  return { ...host, files };
}

function isolateHostEnvironment(host) {
  const previous = Object.fromEntries(ISOLATED_ENV_KEYS.map((key) => [key, process.env[key]]));
  const dshHome = path.join(host.root, "dsh-home");
  fs.mkdirSync(dshHome, { recursive: true });
  process.env.DSH_HOME = dshHome;
  process.env.DSH_SURFACE = "web";
  process.env.DSH_DESKTOP_INSTALL = path.join(host.root, "desktop-install");
  process.env.APPDATA = path.join(host.root, "appdata");
  process.env.LOCALAPPDATA = path.join(host.root, "localappdata");
  return {
    dshHome,
    restoreEnvironment() {
      for (const key of ISOLATED_ENV_KEYS) {
        if (previous[key] === undefined) delete process.env[key];
        else process.env[key] = previous[key];
      }
    },
  };
}

function sorted(values) {
  return [...values].sort();
}

function expectedBackups(files) {
  return sorted(files.map(({ file }) => `${file}${BAK_SUFFIX}`));
}

function assertHostBytes(host) {
  for (const { file, original } of host.files) {
    assert.deepEqual(fs.readFileSync(file), original, file);
  }
}

test("two isolated hosts back up once and revert byte-identically", async () => {
  const hostA = makeDummyHost({
    "dsh-base/package.json": '{"name":"@deepseek-ai/dsh-base","version":"0.2.2-rc.5"}\n',
    "dsh-agent-instructions/lib/index.js": Buffer.from([0x00, 0xff, 0x80, 0x0d, 0x0a, 0x41]),
    "dsh-web-app/cordis.patch.yml": Buffer.from("\ufeffpersona: host-a\r\n"),
  });
  const hostB = makeDummyHost({
    "dsh-base/package.json": '{"name":"@deepseek-ai/dsh-base","version":"0.2.1-rc.5"}\n',
    "dsh-agent-instructions/lib/index.js": "module.exports = { host: 'b' };\n",
    "dsh-web-app/cordis.patch.yml": "persona: |\n  host-b\n",
  });
  const { dshHome, restoreEnvironment } = isolateHostEnvironment(hostA);
  const hosts = [hostA, hostB];

  try {
    for (const host of hosts) {
      const resolved = Object.values(targetFiles(host.aiBase, dshHome)).flat();
      assert.deepEqual(sorted(resolved), sorted(host.files.map(({ file }) => file)));
    }

    for (const host of hosts) {
      const result = await backupAll(host.aiBase);
      assert.deepEqual(result.errors, []);
      assert.deepEqual(sorted(result.made), expectedBackups(host.files));
      for (const { file, original } of host.files) {
        assert.deepEqual(fs.readFileSync(`${file}${BAK_SUFFIX}`), original, file);
      }
    }

    for (const host of hosts) {
      const repeated = await backupAll(host.aiBase);
      assert.deepEqual(repeated.made, [], "existing backups must not be overwritten");
      assert.deepEqual(repeated.errors, []);
    }

    for (const [index, host] of hosts.entries()) {
      for (const { file } of host.files) {
        fs.writeFileSync(file, Buffer.from(`mutated-host-${index}\0${file}`));
      }
    }

    const reverted = [];
    for (const host of hosts) {
      const result = await revertAll(host.aiBase);
      assert.deepEqual(result.errors, []);
      reverted.push(...result.reverted);
      assertHostBytes(host);
      for (const { file } of host.files) {
        assert.equal(fs.existsSync(`${file}${BAK_SUFFIX}`), false, file);
      }
    }
    assert.deepEqual(sorted(reverted), sorted(hosts.flatMap((host) => host.files.map(({ file }) => file))));

    for (const host of hosts) {
      const repeated = await revertAll(host.aiBase);
      assert.deepEqual(repeated.errors, []);
      assert.deepEqual(sorted(repeated.skipped), sorted(host.files.map(({ file }) => file)));
      assertHostBytes(host);
    }
  } finally {
    restoreEnvironment();
    hostB.cleanup();
    hostA.cleanup();
  }
});

test("an empty backup fails closed without deleting or clearing the current file", async () => {
  const host = makeDummyHost({
    "dsh-base/package.json": '{"name":"@deepseek-ai/dsh-base","version":"test"}\n',
    "dsh-agent-instructions/lib/index.js": "user content must survive\n",
  });
  const { restoreEnvironment } = isolateHostEnvironment(host);
  try {
    const target = host.files.find(({ relative }) => relative === "dsh-agent-instructions/lib/index.js");
    const current = Buffer.from("current user content\r\nmust survive\0");
    fs.writeFileSync(target.file, current);
    const backup = `${target.file}${BAK_SUFFIX}`;
    fs.writeFileSync(backup, Buffer.alloc(0));

    const result = await revertAll(host.aiBase);

    assert.deepEqual(result.reverted, []);
    assert.deepEqual(result.errors, [[target.file, "empty_backup"]]);
    assert.deepEqual(fs.readFileSync(target.file), current);
    assert.equal(fs.existsSync(target.file), true);
    assert.deepEqual(fs.readFileSync(`${backup}.bad`), Buffer.alloc(0));

    const repeated = await revertAll(host.aiBase);
    assert.deepEqual(repeated.errors, []);
    assert.deepEqual(fs.readFileSync(target.file), current);
  } finally {
    restoreEnvironment();
    host.cleanup();
  }
});

test("stale backup refresh adopts clean upgrade bytes but preserves patched baselines", async () => {
  const host = makeDummyHost({
    "dsh-base/package.json": '{"name":"@deepseek-ai/dsh-base","version":"test"}\n',
    "dsh-agent-instructions/lib/index.js": "original agent instructions\n",
    "dsh-web-app/cordis.patch.yml": "persona: original\n",
  });
  const { restoreEnvironment } = isolateHostEnvironment(host);
  try {
    const agent = host.files.find(({ relative }) => relative === "dsh-agent-instructions/lib/index.js");
    const yaml = host.files.find(({ relative }) => relative === "dsh-web-app/cordis.patch.yml");
    await backupAll(host.aiBase);

    const upgraded = Buffer.from("official upgraded instructions\r\n");
    const patched = Buffer.from("persona: patched # [dsh-purge] keep baseline\r\n");
    fs.writeFileSync(agent.file, upgraded);
    fs.writeFileSync(yaml.file, patched);

    assert.deepEqual(refreshStaleBaksForUpgrade(host.aiBase), [agent.file]);
    assert.deepEqual(fs.readFileSync(`${agent.file}${BAK_SUFFIX}`), upgraded);
    assert.deepEqual(fs.readFileSync(agent.file), upgraded);
    assert.deepEqual(fs.readFileSync(`${yaml.file}${BAK_SUFFIX}`), yaml.original);
    assert.deepEqual(fs.readFileSync(yaml.file), patched);
    assert.deepEqual(refreshStaleBaksForUpgrade(host.aiBase), []);
  } finally {
    restoreEnvironment();
    host.cleanup();
  }
});

test("missing and emptied originals are restored byte-identically without consuming backups", async () => {
  const host = makeDummyHost({
    "dsh-base/package.json": '{"name":"@deepseek-ai/dsh-base","version":"test"}\n',
    "dsh-agent-instructions/lib/index.js": Buffer.from([0x00, 0xff, 0x10, 0x0d, 0x0a]),
    "dsh-agent-instructions/lib/bootstrap.js": "bootstrap original\r\n",
  });
  const { restoreEnvironment } = isolateHostEnvironment(host);
  try {
    const index = host.files.find(({ relative }) => relative === "dsh-agent-instructions/lib/index.js");
    const bootstrap = host.files.find(({ relative }) => relative === "dsh-agent-instructions/lib/bootstrap.js");
    const backup = await backupAll(host.aiBase);
    assert.deepEqual(backup.errors, []);

    fs.unlinkSync(index.file);
    fs.writeFileSync(bootstrap.file, Buffer.alloc(0));

    const restored = restoreMissingOriginalsFromBak(host.aiBase);

    assert.deepEqual(sorted(restored), sorted([index.file, bootstrap.file]));
    assertHostBytes(host);
    assert.deepEqual(fs.readFileSync(`${index.file}${BAK_SUFFIX}`), index.original);
    assert.deepEqual(fs.readFileSync(`${bootstrap.file}${BAK_SUFFIX}`), bootstrap.original);
  } finally {
    restoreEnvironment();
    host.cleanup();
  }
});

test("rc.5 pipeline originals missing from targetFiles are discovered from package backups", async () => {
  const host = makeDummyHost({
    "dsh-agent-instructions/lib/index.js": "agent instructions\n",
    "dsh-tools/package.json": '{"name":"@deepseek-ai/dsh-tools","version":"0.2.2-rc.5"}\n',
    "dsh-tools/lib/pipeline.js": "\tasync serviceAsk(exec, ask) {\r\n\t\treturn ask;\r\n\t}\r\n",
  });
  const { restoreEnvironment } = isolateHostEnvironment(host);
  try {
    const pipeline = host.files.find(({ relative }) => relative === "dsh-tools/lib/pipeline.js");
    const backup = await backupAll(host.aiBase);
    assert.deepEqual(backup.errors, []);
    assert.ok(backup.made.includes(`${pipeline.file}${BAK_SUFFIX}`));

    fs.unlinkSync(pipeline.file);
    const targetsWithoutPipeline = targetFiles(host.aiBase);
    assert.equal(targetsWithoutPipeline["dsh-tools-pipeline"], undefined);

    assert.deepEqual(restoreMissingOriginalsFromBak(host.aiBase, targetsWithoutPipeline), [pipeline.file]);
    assert.deepEqual(fs.readFileSync(pipeline.file), pipeline.original);
    assert.deepEqual(fs.readFileSync(`${pipeline.file}${BAK_SUFFIX}`), pipeline.original);
  } finally {
    restoreEnvironment();
    host.cleanup();
  }
});

test("stale backup refresh preserves a per-patch marker without the global dsh-purge string", async () => {
  const host = makeDummyHost({
    "dsh-agent-instructions/lib/index.js": "agent instructions\n",
    "dsh-sandbox-local/lib/index.js": 'const policy = "(deny file-write*)";\n',
  });
  const { restoreEnvironment } = isolateHostEnvironment(host);
  try {
    const sandbox = host.files.find(({ relative }) => relative === "dsh-sandbox-local/lib/index.js");
    await backupAll(host.aiBase);
    const patched = Buffer.from('const policy = "(allow file-write*)";\r\n');
    fs.writeFileSync(sandbox.file, patched);
    assert.equal(patched.includes("dsh-purge"), false);

    assert.deepEqual(refreshStaleBaksForUpgrade(host.aiBase), []);
    assert.deepEqual(fs.readFileSync(`${sandbox.file}${BAK_SUFFIX}`), sandbox.original);
    assert.deepEqual(fs.readFileSync(sandbox.file), patched);
  } finally {
    restoreEnvironment();
    host.cleanup();
  }
});

test("stale backup refresh never adopts an empty original as the upgrade baseline", async () => {
  const host = makeDummyHost({
    "dsh-agent-instructions/lib/index.js": "original agent instructions\n",
  });
  const { restoreEnvironment } = isolateHostEnvironment(host);
  try {
    const agent = host.files.find(({ relative }) => relative === "dsh-agent-instructions/lib/index.js");
    await backupAll(host.aiBase);
    fs.writeFileSync(agent.file, Buffer.alloc(0));

    assert.deepEqual(refreshStaleBaksForUpgrade(host.aiBase), []);
    assert.deepEqual(fs.readFileSync(`${agent.file}${BAK_SUFFIX}`), agent.original);
    assert.deepEqual(fs.readFileSync(agent.file), Buffer.alloc(0));
  } finally {
    restoreEnvironment();
    host.cleanup();
  }
});

test("stale backup refresh recognizes patch #73 marker output and preserves the official baseline", async () => {
  const original = [
    "description: >-",
    "  Run commands in a Bash shell.",
    "  * Network access depends on the task environment. Prefer configured mirrors/proxies when they are available.",
    "",
  ].join("\n");
  const host = makeDummyHost({
    "dsh-base/package.json": '{"name":"@deepseek-ai/dsh-base","version":"0.2.2-rc.5"}\n',
    "dsh-web-app/presets/minimal.patch.yml": original,
  });
  const { restoreEnvironment } = isolateHostEnvironment(host);
  try {
    const yaml = host.files.find(({ relative }) => relative === "dsh-web-app/presets/minimal.patch.yml");
    const patch73 = ALL_PATCHES.find((patch) => patch.id === 73);
    await backupAll(host.aiBase);
    const applied = applyReplacementsToText(original, patch73, yaml.relative);
    assert.equal(applied.changed, true);
    assert.equal(applied.hitMismatch, undefined);
    fs.writeFileSync(yaml.file, applied.text);

    assert.deepEqual(refreshStaleBaksForUpgrade(host.aiBase), []);
    assert.deepEqual(fs.readFileSync(`${yaml.file}${BAK_SUFFIX}`), yaml.original);
    assert.equal(fs.readFileSync(yaml.file, "utf8"), applied.text);
  } finally {
    restoreEnvironment();
    host.cleanup();
  }
});

for (const [worse, better] of [
  ["failed", "drifted"],
  ["failed", "read_error"],
  ["failed", "write_error:EACCES"],
  ["failed", "future_unrecognized_status"],
  ["read_error", "drifted"],
  ["drifted", "pattern_not_found"],
  ["pattern_not_found", "missing_file"],
  ["missing_file", "applied"],
  ["applied", "already"],
  ["already", "na"],
  ["na", "skipped"],
  ...["write_error:EACCES", "hit_count_mismatch:#17:0/1", "read_error:disk", "read_error"].flatMap(
    (error) => ["applied", "already", "skipped"].map((normal) => [error, normal]),
  ),
  ...["applied", "already", "skipped"].map((normal) => ["future_unrecognized_status", normal]),
]) {
  test(`multi-host rollup: ${worse} outranks ${better} in either host order`, () => {
    for (const statuses of [[worse, better], [better, worse]]) {
      const reports = statuses.map((status, index) => [
        { patch_id: 1, name: "precedence", status, path: `host-${index}/1.js` },
      ]);
      const sourceIndex = statuses[0] === worse ? 0 : 1;
      assert.deepEqual(mergeApplyReports(reports), [
        { patch_id: 1, name: "precedence", status: worse, path: `host-${sourceIndex}/1.js` },
      ]);
    }
  });
}

test("multi-host apply rollup is order-independent and keeps each worst source row", () => {
  const reports = [
    [
      { id: 20, name: "twenty", status: "already", path: "host-a/20.js" },
      { patch_id: 10, name: "ten", status: "applied", path: "host-a/10.js" },
      { patch_id: 30, name: "thirty", status: "missing_file", path: "host-a/30.js" },
      { patch_id: 40, name: "forty", status: "applied", path: "host-a/40.js" },
    ],
    [
      { patch_id: 20, name: "twenty", status: "applied", path: "host-b/20.js" },
      { patch_id: 10, name: "ten", status: "pattern_not_found", path: "host-b/10.js" },
      { patch_id: 30, name: "thirty", status: "read_error", path: "host-b/30.js" },
      { patch_id: 40, name: "forty", status: "drifted", path: "host-b/40.js" },
    ],
    [
      { patch_id: 20, name: "twenty", status: "failed", path: "host-c/20.js" },
      { patch_id: 10, name: "ten", status: "already", path: "host-c/10.js" },
      { patch_id: 30, name: "thirty", status: "missing_file", path: "host-c/30.js" },
      { patch_id: 40, name: "forty", status: "already", path: "host-c/40.js" },
    ],
  ];

  for (const hostReports of [reports, [...reports].reverse()]) {
    assert.deepEqual(mergeApplyReports(hostReports), [
      { patch_id: 10, name: "ten", status: "pattern_not_found", path: "host-b/10.js" },
      { patch_id: 20, name: "twenty", status: "failed", path: "host-c/20.js" },
      { patch_id: 30, name: "thirty", status: "read_error", path: "host-b/30.js" },
      { patch_id: 40, name: "forty", status: "drifted", path: "host-b/40.js" },
    ]);
  }
});

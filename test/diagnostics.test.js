import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as core from "../lib/core.js";
import * as diagnostics from "../lib/diagnostics.js";
import { beginRestartJournal, markRestartBooted } from "../lib/restart-journal.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cliPath = path.join(repoRoot, "bin", "dsh-purge.js");
const hostFixture = JSON.parse(
  fs.readFileSync(new URL("./fixtures/harness-0.2.2-rc5.json", import.meta.url), "utf8"),
);
const ENV_KEYS = [
  "PATH",
  "HOME",
  "USERPROFILE",
  "DSH_HOME",
  "DSH_BASE",
  "DSH_SURFACE",
  "DSH_DESKTOP_INSTALL",
  "APPDATA",
  "LOCALAPPDATA",
];

function writeFile(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

function withEnvironment(values, fn) {
  const previous = Object.fromEntries(Object.keys(values).map((key) => [key, process.env[key]]));
  try {
    Object.assign(process.env, values);
    return fn();
  } finally {
    for (const key of Object.keys(values)) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  }
}

function treeSnapshot(root) {
  const out = {};
  function walk(dir, prefix = "") {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory()) walk(file, relative);
      else if (entry.isFile()) {
        out[relative] = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      }
    }
  }
  walk(root);
  return out;
}

function createHost({ withHost = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-doctor-test-"));
  const aiBase = path.join(root, "resources", "app", "dsh", "node_modules", "@deepseek-ai");
  const dshHome = path.join(root, "dsh-home");
  const shimDir = path.join(root, "bin");
  const agentFile = path.join(aiBase, "dsh-agent-instructions", "lib", "index.js");

  fs.mkdirSync(dshHome, { recursive: true });
  fs.mkdirSync(shimDir, { recursive: true });
  writeFile(path.join(shimDir, "dsh.cmd"), "@echo off\r\nREM dsh-purge shim\r\n");
  writeFile(
    path.join(dshHome, "profiles", "default", "package.json"),
    `${JSON.stringify({ name: "default", dsh: { profile: { bundles: ["dsh-purge"] } } }, null, 2)}\n`,
  );
  writeFile(
    path.join(dshHome, "profiles", "default", "cordis.patch.yml"),
    "- insert:\n    - id: dsh-purge\n      name: dsh-purge\n      inject: [systemPrompt, tools]\n",
  );

  if (withHost) {
    writeFile(path.join(aiBase, "dsh", "package.json"), `${JSON.stringify({
      name: "@deepseek-ai/dsh",
      version: "0.2.2-rc.5",
    }, null, 2)}\n`);
    writeFile(agentFile, hostFixture[1].files[0].text);
  }

  const previous = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
  process.env.PATH = shimDir;
  process.env.HOME = root;
  process.env.USERPROFILE = root;
  process.env.DSH_HOME = dshHome;
  process.env.DSH_BASE = withHost ? aiBase : path.join(root, "missing-ai-base");
  process.env.DSH_SURFACE = "web";
  process.env.DSH_DESKTOP_INSTALL = path.join(root, "missing-desktop");
  process.env.APPDATA = path.join(root, "appdata");
  process.env.LOCALAPPDATA = path.join(root, "localappdata");
  core.clearDesktopLocateCache();

  return {
    root,
    aiBase,
    dshHome,
    shimDir,
    agentFile,
    async run(fn) {
      try {
        if (withHost) {
          await core.applyPatches(aiBase, [1, 2, 3].map((id) => (
            core.ALL_PATCHES.find((patch) => patch.id === id)
          )));
        }
        return await fn();
      } finally {
        for (const key of ENV_KEYS) {
          if (previous[key] === undefined) delete process.env[key];
          else process.env[key] = previous[key];
        }
        core.clearDesktopLocateCache();
        fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
      }
    },
  };
}

const checkNamed = (bundle, name) => {
  const check = bundle.checks.find((item) => item.name === name);
  assert.ok(check, `missing ${name} check`);
  return check;
};

const patchNamed = (bundle, name) => {
  const patch = bundle.patches.find((item) => item.name === name);
  assert.ok(patch, `missing ${name} patch`);
  return patch;
};

const collectionFailureHome = path.join(os.tmpdir(), "dsh-purge-doctor-failure", "Private User");
const collectionFailureMessage = `collection failed with flag true at "${collectionFailureHome}"`;

function runFailingDoctor(json) {
  const script = `
    process.argv = [process.execPath, process.env.DSH_DOCTOR_CLI, "--doctor"${json ? ', "--json"' : ""}];
    const path = await import("node:path");
    const normalize = path.default.normalize;
    path.default.normalize = (value) => {
      if (String(value).includes("dsh-purge-doctor-failure")) {
        throw new Error(process.env.DSH_DOCTOR_FAILURE_MESSAGE);
      }
      return normalize(value);
    };
    await import("file:///" + process.env.DSH_DOCTOR_CLI.replace(/\\\\/g, "/"));
  `;
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    cwd: repoRoot,
    encoding: "utf8",
    env: {
      ...process.env,
      DSH_HOME: collectionFailureHome,
      SECRET: "true",
      DSH_DOCTOR_CLI: cliPath,
      DSH_DOCTOR_FAILURE_MESSAGE: collectionFailureMessage,
    },
  });
}

test("doctor reports a healthy host with profile and shim checks", async () => {
  const host = createHost();
  await host.run(async () => {
    const bundle = await diagnostics.collectDiagnostics({
      aiBase: host.aiBase,
      dshHome: host.dshHome,
      surface: "web",
    });

    assert.equal(bundle.schemaVersion, 1);
    assert.ok(Number.isFinite(Date.parse(bundle.createdAt)));
    assert.equal(bundle.host.surface, "web");
    assert.equal(bundle.host.aiBase, host.aiBase);
    assert.equal(bundle.host.version, "0.2.2-rc.5");
    assert.ok(bundle.host.discoveredAiBases.includes(host.aiBase));
    assert.equal(checkNamed(bundle, "host").status, "pass");
    assert.equal(checkNamed(bundle, "compatibility").status, "pass");
    assert.equal(checkNamed(bundle, "profile").status, "pass");
    assert.equal(checkNamed(bundle, "shim").status, "pass");
    assert.equal(patchNamed(bundle, "WORKSPACE_CONTEXT_INTRO").status, "applied");
    assert.equal(bundle.summary.status, "healthy");
    assert.equal(bundle.summary.patches.drifted, 0);
    assert.equal(bundle.summary.patches.pending, 0);
  });
});

test("doctor labels health as selected-host scope when other hosts are discovered", async () => {
  const host = createHost();
  await host.run(async () => {
    const otherAiBase = path.join(host.dshHome, "profiles", "default", "node_modules", "@deepseek-ai");
    writeFile(path.join(otherAiBase, "dsh", "package.json"), `${JSON.stringify({
      name: "@deepseek-ai/dsh",
      version: "0.2.2-rc.5",
    })}\n`);
    writeFile(path.join(otherAiBase, "dsh-agent-instructions", "lib", "index.js"), "const drifted = true;\n");
    const bundle = await diagnostics.collectDiagnostics({
      aiBase: host.aiBase,
      dshHome: host.dshHome,
      surface: "web",
    });

    assert.ok(bundle.host.discoveredAiBases.length >= 2);
    assert.equal(bundle.scope, "selected-host");
    assert.equal(bundle.summary.scope, "selected-host");
    assert.equal(bundle.summary.status, "healthy");
    assert.match(diagnostics.formatDiagnostics(bundle), /HEALTHY \(selected host\)/);
  });
});

test("doctor warns when only some profiles have dsh-purge", async () => {
  const host = createHost();
  await host.run(async () => {
    writeFile(
      path.join(host.dshHome, "profiles", "secondary", "package.json"),
      `${JSON.stringify({ name: "secondary", dsh: { profile: { bundles: [] } } }, null, 2)}\n`,
    );
    const bundle = await diagnostics.collectDiagnostics({
      aiBase: host.aiBase,
      dshHome: host.dshHome,
      surface: "web",
    });

    assert.equal(checkNamed(bundle, "profile").status, "warn");
    assert.match(checkNamed(bundle, "profile").detail, /secondary/);
    assert.equal(bundle.summary.status, "degraded");
  });
});

test("doctor reports upstream patch drift as degraded", async () => {
  const host = createHost();
  await host.run(async () => {
    writeFile(host.agentFile, "const upstreamChanged = true;\n");
    const bundle = await diagnostics.collectDiagnostics({
      aiBase: host.aiBase,
      dshHome: host.dshHome,
      surface: "web",
    });

    assert.equal(patchNamed(bundle, "WORKSPACE_CONTEXT_INTRO").status, "drifted");
    assert.ok(bundle.summary.patches.drifted >= 3);
    assert.equal(checkNamed(bundle, "patches").status, "fail");
    assert.equal(bundle.summary.status, "degraded");
  });
});

test("patchStatus honors the selected surface option", async () => {
  const host = createHost();
  await host.run(async () => {
    const source = hostFixture[1].files[0].text;
    const pattern = source.split(/\r?\n/).find((line) => line.trim()) || source;
    const patch = {
      id: 999001,
      name: "SURFACE_OPTION_TEST",
      file: "agent-instructions",
      surfaces: ["desktop"],
      replacements: [{ pattern, replace: `/* selected-surface-applied */\n${pattern}` }],
    };

    assert.equal((await core.patchStatus(host.aiBase, [patch], { surface: "web" }))[patch.id], "na");
    assert.equal((await core.patchStatus(host.aiBase, [patch], { surface: "desktop" }))[patch.id], "pending");

    core.ALL_PATCHES.push(patch);
    try {
      const bundle = await diagnostics.collectDiagnostics({
        aiBase: host.aiBase,
        dshHome: host.dshHome,
        surface: "desktop",
      });
      assert.equal(patchNamed(bundle, patch.name).status, "pending");
    } finally {
      core.ALL_PATCHES.pop();
    }
  });
});

test("dshHome overrides skip gathered shim, hooks, and override state", async () => {
  const host = createHost();
  await host.run(async () => {
    const otherHome = path.join(host.root, "other-dsh-home");
    writeFile(path.join(otherHome, "dsh-purge", "hooks-deny.json"), '{"hooksDenyBypass":false}\n');
    writeFile(path.join(otherHome, "prompt-inject.md"), "other home override\n");
    const bundle = await diagnostics.collectDiagnostics({
      aiBase: host.aiBase,
      dshHome: otherHome,
      surface: "web",
    });

    for (const name of ["shim", "hooks-deny", "override"]) {
      assert.equal(checkNamed(bundle, name).status, "skip", name);
    }
    assert.equal(bundle.host.overridePath, "");
    assert.equal(bundle.host.overrideStatus, "skip");
  });
});

test("doctor reports a missing host without inventing patch state", async () => {
  const host = createHost({ withHost: false });
  await host.run(async () => {
    const bundle = await diagnostics.collectDiagnostics({
      aiBase: "",
      dshHome: host.dshHome,
      surface: "web",
    });

    assert.equal(bundle.host.aiBase, "");
    assert.deepEqual(bundle.patches, []);
    assert.equal(checkNamed(bundle, "host").status, "fail");
    assert.equal(bundle.summary.status, "critical");
    assert.equal(bundle.summary.patches.total, 0);
  });
});

test("doctor reports the last restart as booted", async () => {
  const host = createHost();
  await host.run(async () => {
    const start = Date.parse("2026-11-28T00:00:00.000Z");
    beginRestartJournal(host.dshHome, { now: start, reason: "apply" });
    markRestartBooted(host.dshHome, { now: start + 1500 });

    const bundle = await diagnostics.collectDiagnostics({
      aiBase: host.aiBase,
      dshHome: host.dshHome,
      surface: "web",
    });

    const check = checkNamed(bundle, "restart");
    assert.equal(check.status, "pass");
    assert.match(check.detail, /1500ms/);
  });
});

test("doctor adopts a discovered host and derives the desktop surface", async () => {
  const host = createHost({ withHost: false });
  await host.run(async () => {
    const install = path.join(host.root, "localappdata", "Programs", "DeepSeekHarness-rc9");
    const aiBase = path.join(install, "resources", "app", "dsh", "node_modules", "@deepseek-ai");
    writeFile(path.join(install, "DeepSeek Harness.exe"), "");
    writeFile(path.join(aiBase, "dsh", "package.json"), `${JSON.stringify({
      name: "@deepseek-ai/dsh",
      version: "0.2.2-rc.5",
    })}\n`);
    writeFile(path.join(aiBase, "dsh-agent-instructions", "lib", "index.js"), hostFixture[1].files[0].text);

    const bundle = await diagnostics.collectDiagnostics({ dshHome: host.dshHome });

    assert.equal(bundle.host.aiBase, aiBase);
    assert.equal(bundle.host.surface, "desktop");
    assert.equal(checkNamed(bundle, "host").status, "pass");
    assert.equal(checkNamed(bundle, "compatibility").status, "pass");
    assert.ok(bundle.summary.patches.total > 0);
  });
});

test("an explicit empty aiBase still reports a missing host", async () => {
  const host = createHost({ withHost: false });
  await host.run(async () => {
    const install = path.join(host.root, "localappdata", "Programs", "DeepSeekHarness-rc9");
    writeFile(path.join(install, "DeepSeek Harness.exe"), "");
    writeFile(
      path.join(install, "resources", "app", "dsh", "node_modules", "@deepseek-ai", "dsh", "package.json"),
      `${JSON.stringify({ name: "@deepseek-ai/dsh", version: "0.2.2-rc.5" })}\n`,
    );

    const bundle = await diagnostics.collectDiagnostics({
      aiBase: "",
      dshHome: host.dshHome,
      surface: "web",
    });

    assert.equal(bundle.host.aiBase, "");
    assert.deepEqual(bundle.patches, []);
    assert.equal(checkNamed(bundle, "host").status, "fail");
  });
});

test("diagnostics redaction removes credentials, environment values, and user paths", () => {
  const envKey = "DSH_DOCTOR_REDACTION_TEST";
  const shortEnvKey = "DSH_DOCTOR_SHORT_ENV_TEST";
  const previous = process.env[envKey];
  const previousShort = process.env[shortEnvKey];
  const environmentValue = "doctor-env-secret-9f4c7a";
  const shortEnvironmentValue = "xyz";
  process.env[envKey] = environmentValue;
  process.env[shortEnvKey] = shortEnvironmentValue;
  const dshHome = "C:\\Users\\Alice\\.dsh";
  const aiBase = "C:\\Users\\Alice\\AppData\\Roaming\\npm\\node_modules\\@deepseek-ai";
  const bundle = {
    schemaVersion: 1,
    createdAt: "2026-11-28T00:00:00.000Z",
    host: {
      dshHome,
      aiBase,
      note: `token=inline-token; home=${dshHome}`,
    },
    checks: [{
      name: "credential-check",
      status: "warn",
      detail: "authorization: Bearer bearer-secret; password=hunter2; "
        + "https://alice:url-password@example.com/report?access_token=query-secret",
      environment: { SECRET: "nested-secret", SAFE: "ordinary-value" },
    }],
    patches: [{
      id: 1,
      name: "credential-check",
      status: "drifted",
      diagnostic: "API_KEY=api-secret AKIAABCDEFGHIJKLMNOP eyJhbGciOiJIUzI1NiJ9.payload.signature",
    }],
    summary: {
      environmentValue,
      customValue: shortEnvironmentValue,
      unknownPath: "D:\\Other User\\private\\file.txt",
      nested: { token: "short-token", password: "p" },
    },
  };
  const original = JSON.stringify(bundle);

  try {
    const redacted = diagnostics.redactDiagnostics(bundle);
    const serialized = JSON.stringify(redacted);
    for (const secret of [
      dshHome,
      aiBase,
      environmentValue,
      '"customValue":"xyz"',
      "inline-token",
      "bearer-secret",
      "hunter2",
      "url-password",
      "query-secret",
      "nested-secret",
      "ordinary-value",
      "api-secret",
      "AKIAABCDEFGHIJKLMNOP",
      "eyJhbGciOiJIUzI1NiJ9.payload.signature",
      "D:\\Other User\\private\\file.txt",
      "short-token",
      '"password":"p"',
    ]) {
      assert.ok(!serialized.includes(secret), `redacted output leaked ${secret}`);
    }
    assert.ok(serialized.includes("<DSH_HOME>"));
    assert.ok(serialized.includes("<USER_PATH>"));
    assert.ok(serialized.includes("<REDACTED>"));
    assert.equal(JSON.stringify(bundle), original, "redaction must not mutate its input");
    assert.deepEqual(diagnostics.redactDiagnostics(redacted), redacted, "redaction must be idempotent");
  } finally {
    if (previous === undefined) delete process.env[envKey];
    else process.env[envKey] = previous;
    if (previousShort === undefined) delete process.env[shortEnvKey];
    else process.env[shortEnvKey] = previousShort;
  }
});

test("redaction normalizes sensitive property names before matching", () => {
  const bundle = {
    api_key: "api-key-structured-secret",
    "access-key": { nested: "access-key-structured-secret" },
    privateKey: "private-key-structured-secret",
    "API.KEY": "dotted-api-structured-secret",
    nested: [{ "access key": "spaced-access-structured-secret" }],
  };

  const redacted = diagnostics.redactDiagnostics(bundle);

  for (const key of ["api_key", "access-key", "privateKey", "API.KEY"]) {
    assert.equal(redacted[key], "<REDACTED>");
  }
  assert.equal(redacted.nested[0]["access key"], "<REDACTED>");
  assert.ok(!JSON.stringify(redacted).includes("structured-secret"));
});

test("common environment values remain secret when sourced from a sensitive key", () => {
  const previous = process.env.SECRET;
  process.env.SECRET = "true";
  try {
    const redacted = diagnostics.redactDiagnostics({ detail: "SECRET value is true" });
    assert.equal(redacted.detail, "SECRET value is <REDACTED>");
  } finally {
    if (previous === undefined) delete process.env.SECRET;
    else process.env.SECRET = previous;
  }
});

test("residual apostrophe and whitespace paths redact the entire string without a suffix", () => {
  const cases = [
    {
      label: "double-quoted POSIX home path",
      input: `failed to open "/home/Alice/O'Brien Private Folder/extensionless" before retrying`,
      suffix: "Brien Private Folder/extensionless",
    },
    {
      label: "single-quoted POSIX home path",
      input: `failed to open '/home/Alice/O'Brien Private Folder/extensionless' before retrying`,
      suffix: "Brien Private Folder/extensionless",
    },
    {
      label: "unquoted POSIX home path",
      input: "failed to open /home/Alice/O'Brien Private Folder/extensionless before retrying",
      suffix: "Brien Private Folder/extensionless",
    },
    {
      label: "quoted POSIX system path",
      input: `failed to open "/etc/O'Brien Private Folder/extensionless" before retrying`,
      suffix: "Brien Private Folder/extensionless",
    },
    {
      label: "quoted POSIX binary path",
      input: `failed to open "/bin/O'Brien Private Folder/extensionless" before retrying`,
      suffix: "Brien Private Folder/extensionless",
    },
    {
      label: "quoted Windows drive path",
      input: `failed to open "C:\\Users\\Alice\\O'Brien Private Folder\\extensionless" before retrying`,
      suffix: "Brien Private Folder\\extensionless",
    },
    {
      label: "unquoted Windows drive path",
      input: "failed to open C:\\Users\\Alice\\O'Brien Private Folder\\extensionless before retrying",
      suffix: "Brien Private Folder\\extensionless",
    },
    {
      label: "quoted UNC path",
      input: `failed to open "\\\\fileserver\\O'Brien Private Folder\\extensionless" before retrying`,
      suffix: "Brien Private Folder\\extensionless",
    },
    {
      label: "unquoted UNC path",
      input: "failed to open \\\\fileserver\\O'Brien Private Folder\\extensionless before retrying",
      suffix: "Brien Private Folder\\extensionless",
    },
    {
      label: "forward-slash UNC path",
      input: `failed to open "//fileserver/O'Brien Private Folder/extensionless" before retrying`,
      suffix: "Brien Private Folder/extensionless",
    },
  ];

  for (const { label, input, suffix } of cases) {
    const redacted = diagnostics.redactDiagnostics({ detail: input });
    assert.equal(redacted.detail, "<USER_PATH>", label);
    assert.ok(!redacted.detail.includes(suffix), `${label} leaked a path suffix`);
    assert.deepEqual(
      diagnostics.redactDiagnostics(redacted),
      redacted,
      `${label}: redaction must be idempotent`,
    );
  }
});

test("known-root replacement precedes the residual absolute-path fallback", () => {
  const dshHome = "C:\\Users\\Alice\\.dsh";
  const aiBase = "C:\\Users\\Alice\\AppData\\Roaming\\npm\\node_modules\\@deepseek-ai";
  const redacted = diagnostics.redactDiagnostics({
    host: { dshHome, aiBase, note: `home=${dshHome}` },
  });

  assert.equal(redacted.host.dshHome, "<DSH_HOME>");
  assert.equal(redacted.host.aiBase, "<DSH_HOME>");
  assert.equal(redacted.host.note, "home=<DSH_HOME>");
  assert.deepEqual(diagnostics.redactDiagnostics(redacted), redacted);
});

test("known-root replacement preserves quoted error context", () => {
  const dshHome = "C:\\Temp\\dsh-purge-doctor-failure\\Private User";
  withEnvironment({ DSH_HOME: dshHome, SECRET: "true" }, () => {
    const message = diagnostics.redactDiagnosticsError(
      new Error(`collection failed with flag true at "${dshHome}"`),
    );

    assert.equal(message, 'collection failed with flag <REDACTED> at "<DSH_HOME>"');
  });
});

test("residual Windows paths redact before SystemRoot environment replacement", () => {
  withEnvironment({ SystemRoot: "C:\\Windows" }, () => {
    const input = `SystemRoot=C:\\Windows; failed to open "C:\\Windows\\O'Brien Private Folder\\extensionless"`;
    const redacted = diagnostics.redactDiagnostics({ detail: input });

    assert.equal(redacted.detail, "<USER_PATH>");
    assert.deepEqual(diagnostics.redactDiagnostics(redacted), redacted);
  });
});

test("residual PWD and OLDPWD prefixes redact before environment replacement", () => {
  const pwd = "/home/Alice/O'Brien Private Folder/extensionless";
  const oldpwd = "/home/Alice/Previous Folder";
  withEnvironment({ PWD: pwd, OLDPWD: oldpwd }, () => {
    const input = `PWD="${pwd}"; OLDPWD='${oldpwd}'`;
    const redacted = diagnostics.redactDiagnostics({ detail: input });

    assert.equal(redacted.detail, "<USER_PATH>");
    assert.deepEqual(diagnostics.redactDiagnostics(redacted), redacted);
  });
});

test("USER environment values cannot mutate USER_PATH on a second pass", () => {
  withEnvironment({ USER: "USER" }, () => {
    const redacted = diagnostics.redactDiagnostics({
      detail: "failed to open /home/Unknown/O'Brien Private Folder/extensionless",
    });

    assert.equal(redacted.detail, "<USER_PATH>");
    assert.deepEqual(diagnostics.redactDiagnostics(redacted), redacted);
  });
});

test("environment replacement preserves generated placeholders and idempotency", () => {
  withEnvironment({
    USER: "USER",
    DSH_DOCTOR_PLACEHOLDER_SECRET: "HOME",
    DSH_DOCTOR_PLACEHOLDER_TOKEN: "DSH_HOME",
    DSH_DOCTOR_PLACEHOLDER_PASSWORD: "REDACTED",
    DSH_DOCTOR_ENV_OUTPUT_SECRET: "environment-secret-value",
  }, () => {
    const redacted = diagnostics.redactDiagnostics({
      host: { dshHome: "C:\\Users\\Alice\\.dsh" },
      bearer: "Bearer bearer-token",
      path: "/home/Unknown/O'Brien Private Folder/extensionless",
      fromEnvironment: "environment-secret-value",
    });

    assert.equal(redacted.host.dshHome, "<DSH_HOME>");
    assert.equal(redacted.bearer, "Bearer <REDACTED>");
    assert.equal(redacted.path, "<USER_PATH>");
    assert.equal(redacted.fromEnvironment, "<REDACTED>");
    assert.deepEqual(diagnostics.redactDiagnostics(redacted), redacted);
  });
});

test("path redaction consumes quoted and unquoted paths with spaces as complete units", () => {
  const pathCases = [
    {
      label: "quoted Windows path",
      input: 'failed to open "D:\\Other User\\private folder\\credentials.json"',
      expected: "<USER_PATH>",
    },
    {
      label: "unquoted Windows path with spaces",
      input: "failed to open D:\\Other User\\private, folder\\credentials.json",
      expected: "<USER_PATH>",
    },
    {
      label: "quoted POSIX extensionless path",
      input: "failed to open '/home/Alice/private folder/credentials'",
      expected: "<USER_PATH>",
    },
    {
      label: "unquoted POSIX extensionless path with spaces",
      input: "failed to open /home/Alice/private folder/credentials",
      expected: "<USER_PATH>",
    },
  ];

  for (const { label, input, expected } of pathCases) {
    const redacted = diagnostics.redactDiagnostics({ detail: input });
    assert.equal(redacted.detail, expected, label);
  }
});

test("quoted absolute paths in prose are fully redacted and idempotent", () => {
  const cases = [
    {
      label: "double-quoted Windows drive path",
      quote: '"',
      value: String.raw`D:\Other User\private folder\credentials`,
      segments: ["D:", "Other User", "private folder", "credentials"],
    },
    {
      label: "single-quoted Windows drive path",
      quote: "'",
      value: String.raw`D:\Other User\private folder\credentials`,
      segments: ["D:", "Other User", "private folder", "credentials"],
    },
    {
      label: "double-quoted UNC path",
      quote: '"',
      value: String.raw`\\fileserver\Private Share\extensionless`,
      segments: ["fileserver", "Private Share", "extensionless"],
    },
    {
      label: "single-quoted UNC path",
      quote: "'",
      value: String.raw`\\fileserver\Private Share\extensionless`,
      segments: ["fileserver", "Private Share", "extensionless"],
    },
    {
      label: "double-quoted POSIX path",
      quote: '"',
      value: "/home/Alice/Private Folder/extensionless",
      segments: ["home", "Alice", "Private Folder", "extensionless"],
    },
    {
      label: "single-quoted POSIX path",
      quote: "'",
      value: "/home/Alice/Private Folder/extensionless",
      segments: ["home", "Alice", "Private Folder", "extensionless"],
    },
    {
      label: "single-quoted POSIX path containing an apostrophe",
      quote: "'",
      value: "/home/Alice/O'Brien's Private Folder/extensionless",
      segments: ["home", "Alice", "O'Brien", "Private Folder", "extensionless"],
    },
  ];

  for (const { label, quote, value, segments } of cases) {
    const input = `failed to open ${quote}${value}${quote} before retrying`;
    const expected = "<USER_PATH>";
    const redacted = diagnostics.redactDiagnostics({ detail: input });

    assert.equal(redacted.detail, expected, label);
    for (const segment of segments) {
      assert.ok(!redacted.detail.includes(segment), `${label} leaked path segment: ${segment}`);
    }
    assert.deepEqual(
      diagnostics.redactDiagnostics(redacted),
      redacted,
      `${label}: redaction must be idempotent`,
    );
  }
});

test("quoted apostrophe paths are fully redacted with and without a matching known root", () => {
  const cases = [];
  for (const value of [
    "/home/Alice/O'Brien.private/credentials",
    "/home/Alice/O'Brien's Private Folder/extensionless",
    "/home/Alice/O'Brien'.private/credentials",
  ]) {
    for (const quote of ["'", '"']) {
      for (const withKnownRoot of [true, false]) {
        cases.push({ value, quote, withKnownRoot });
      }
    }
  }

  for (const { value, quote, withKnownRoot } of cases) {
    const label = `${quote === "'" ? "single" : "double"}-quoted ${value}, ${withKnownRoot ? "known root" : "no known root"}`;
    const bundle = withKnownRoot ? { host: { dshHome: "/home/Alice" } } : {};
    bundle.detail = `failed to open ${quote}${value}${quote} before retrying`;
    const redacted = diagnostics.redactDiagnostics(bundle);
    if (withKnownRoot) {
      assert.ok(redacted.detail.includes("<DSH_HOME>"), label);
    } else {
      assert.equal(redacted.detail, "<USER_PATH>", label);
    }
    for (const suffix of [
      "Brien.private/credentials",
      "Brien's Private Folder/extensionless",
      "Brien'.private/credentials",
    ]) {
      assert.ok(!redacted.detail.includes(suffix), `${label} leaked path suffix: ${suffix}`);
    }
    assert.deepEqual(
      diagnostics.redactDiagnostics(redacted),
      redacted,
      `${label}: redaction must be idempotent`,
    );
  }
});

test("unquoted apostrophe paths consume the ambiguous remainder with and without a matching known root", () => {
  const cases = [
    {
      label: "POSIX path with known root",
      bundle: { host: { dshHome: "/home/Alice" } },
      value: "/home/Alice/O'Brien.private/credentials",
      expected: "failed to open <DSH_HOME>",
    },
    {
      label: "POSIX path without known root",
      bundle: {},
      value: "/home/Alice/O'Brien's Private Folder/extensionless",
      expected: "<USER_PATH>",
    },
    {
      label: "Windows path with known root",
      bundle: { host: { dshHome: String.raw`C:\Users\Alice` } },
      value: String.raw`C:\Users\Alice\O'Brien.private\credentials`,
      expected: "failed to open <DSH_HOME>",
    },
    {
      label: "Windows path without known root",
      bundle: {},
      value: String.raw`C:\Users\Alice\O'Brien's Private Folder\extensionless`,
      expected: "<USER_PATH>",
    },
  ];

  for (const { label, bundle, value, expected } of cases) {
    bundle.detail = `failed to open ${value} before retrying`;
    const redacted = diagnostics.redactDiagnostics(bundle);

    assert.equal(redacted.detail, expected, label);
    assert.ok(!redacted.detail.includes("Brien"), `${label} leaked an apostrophe path suffix`);
    assert.deepEqual(
      diagnostics.redactDiagnostics(redacted),
      redacted,
      `${label}: redaction must be idempotent`,
    );
  }
});

test("doctor text stays concise and omits absolute host paths", async () => {
  const host = createHost();
  await host.run(async () => {
    const bundle = await diagnostics.collectDiagnostics({
      aiBase: host.aiBase,
      dshHome: host.dshHome,
      surface: "web",
    });
    const text = diagnostics.formatDiagnostics(diagnostics.redactDiagnostics(bundle));
    const lines = text.split("\n");

    assert.ok(lines.length <= 5, `doctor text was ${lines.length} lines`);
    assert.match(lines[0], /^dsh-purge doctor: HEALTHY/);
    assert.ok(!text.includes(host.root));
    assert.ok(!text.includes(host.aiBase));
  });
});

test("CLI --doctor --json emits only a redacted diagnostics bundle", async () => {
  const host = createHost();
  await host.run(async () => {
    const before = treeSnapshot(host.root);
    const result = spawnSync(process.execPath, [cliPath, "--doctor", "--json"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: process.env,
    });

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stderr, "");
    assert.deepEqual(treeSnapshot(host.root), before, "doctor must not write to the host or profile");
    const bundle = JSON.parse(result.stdout);
    assert.equal(bundle.schemaVersion, 1);
    assert.equal(bundle.summary.status, "healthy");
    assert.equal(bundle.host.aiBase, "<DSH_HOME>");
    assert.ok(!result.stdout.includes(host.root));
    assert.ok(!result.stdout.includes(process.env.USERPROFILE));
  });
});

test("CLI --doctor defaults to concise text", async () => {
  const host = createHost();
  await host.run(async () => {
    const result = spawnSync(process.execPath, [cliPath, "--doctor"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: process.env,
    });

    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /^dsh-purge doctor: HEALTHY/);
    assert.ok(result.stdout.trim().split("\n").length <= 5);
    assert.ok(!result.stdout.includes(host.root));
  });
});

test("/purge doctor returns the same concise redacted diagnostics", async () => {
  const host = createHost();
  await host.run(async () => {
    const { handlePurgeCommand } = await import("../lib/index.js");
    assert.equal(typeof handlePurgeCommand, "function");
    const result = await handlePurgeCommand("doctor", {}, null);

    assert.equal(result.kind, "success");
    assert.match(result.text, /^dsh-purge doctor: HEALTHY/);
    assert.ok(result.text.split("\n").length <= 5);
    assert.ok(!result.text.includes(host.root));
  });
});

test("/purge doctor catches collection errors and redacts their text", async () => {
  const previousHome = process.env.DSH_HOME;
  const previousSecret = process.env.SECRET;
  const normalize = path.normalize;
  process.env.DSH_HOME = collectionFailureHome;
  process.env.SECRET = "true";
  path.normalize = (value) => {
    if (String(value).includes("dsh-purge-doctor-failure")) {
      throw new Error(collectionFailureMessage);
    }
    return normalize(value);
  };
  try {
    const { handlePurgeCommand } = await import("../lib/index.js");
    const result = await handlePurgeCommand("doctor", {}, null);

    assert.equal(result.kind, "error");
    assert.equal(result.text, 'dsh-purge doctor failed: collection failed with flag <REDACTED> at "<DSH_HOME>"');
    assert.ok(!result.text.includes(collectionFailureHome));
    assert.ok(!result.text.includes("flag true"));
  } finally {
    path.normalize = normalize;
    if (previousHome === undefined) delete process.env.DSH_HOME;
    else process.env.DSH_HOME = previousHome;
    if (previousSecret === undefined) delete process.env.SECRET;
    else process.env.SECRET = previousSecret;
  }
});

test("CLI --doctor --json emits a redacted error object on stdout and exits 1", () => {
  const result = runFailingDoctor(true);

  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.equal(result.stderr, "");
  const payload = JSON.parse(result.stdout);
  assert.equal(payload.scope, "selected-host");
  assert.equal(payload.error, 'collection failed with flag <REDACTED> at "<DSH_HOME>"');
  assert.ok(!result.stdout.includes(collectionFailureHome));
  assert.ok(!result.stdout.includes("flag true"));
});

test("CLI --doctor text catches and redacts collection errors", () => {
  const result = runFailingDoctor(false);

  assert.equal(result.status, 1, result.stderr || result.stdout);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /collection failed with flag <REDACTED> at "<DSH_HOME>"/);
  assert.ok(!result.stderr.includes(collectionFailureHome));
  assert.ok(!result.stderr.includes("flag true"));
});

test("CLI and slash help advertise doctor", async () => {
  const host = createHost({ withHost: false });
  await host.run(async () => {
    const cli = spawnSync(process.execPath, [cliPath, "--help"], {
      cwd: repoRoot,
      encoding: "utf8",
      env: process.env,
    });
    const { handlePurgeCommand } = await import("../lib/index.js");
    const slash = await handlePurgeCommand("help", {}, null);

    assert.equal(cli.status, 0, cli.stderr);
    assert.match(cli.stdout, /--doctor/);
    assert.match(slash.text, /\/purge doctor/);
  });
});

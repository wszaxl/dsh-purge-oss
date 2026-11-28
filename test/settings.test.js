import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import {
  PLUGIN_SETTING_KEYS,
  normalizePluginSettings,
  readPluginSettings,
  readPluginSettingsPatch,
  writePluginSettings,
} from "../lib/settings.js";
import { allowPluginRequest, handlePluginSettingsRequest, resolvePluginConfig } from "../lib/index.js";

const DEFAULTS = {
  autoApplyOnStart: false,
  autoReapplyOnDrift: false,
  autoUpdateOnStart: false,
  stripMnemon: true,
  verbose: false,
  autoRetry: true,
  retryMax: 3,
  autoContinue: false,
  continueMax: 3,
  postPromptOrder: 5100,
  capabilityProtocol: true,
  hooksDenyBypass: true,
  anchorMode: "auto",
  subagentControl: true,
};

function withTempHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-settings-test-"));
  try {
    return fn(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
}

async function withTempHomeAsync(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-settings-async-test-"));
  try {
    return await fn(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
}

function settingsFile(home) {
  return path.join(home, "dsh-purge", "settings.json");
}

function writeRaw(home, text) {
  fs.mkdirSync(path.dirname(settingsFile(home)), { recursive: true });
  fs.writeFileSync(settingsFile(home), text);
}

function responseCapture() {
  return {
    status: 0,
    headers: {},
    body: "",
    writeHead(status, headers) {
      this.status = status;
      this.headers = headers;
    },
    end(body = "") {
      this.body = body;
    },
    json() {
      return JSON.parse(this.body);
    },
  };
}

function request(method, body) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
  stream.method = method;
  stream.headers = {};
  return stream;
}

test("settings schema exposes only bounded keys and enabled is not persistable", () => {
  assert.deepEqual(PLUGIN_SETTING_KEYS, Object.keys(DEFAULTS));
  assert.equal(PLUGIN_SETTING_KEYS.includes("enabled"), false);
  assert.equal(PLUGIN_SETTING_KEYS.includes("postPrompt"), false);
  assert.equal(PLUGIN_SETTING_KEYS.includes("autoRevertOnMissing"), false);
  assert.equal(PLUGIN_SETTING_KEYS.includes("injectOnce"), false);
  assert.throws(() => normalizePluginSettings({ enabled: false }), /enabled/i);
  assert.throws(() => normalizePluginSettings({ autoRevertOnMissing: true }), /autoRevertOnMissing/);
  assert.throws(() => normalizePluginSettings({ injectOnce: true }), /injectOnce/);
  assert.throws(() => normalizePluginSettings({ unknownSetting: true }), /unknownSetting/);
});

test("normalization supplies exact defaults without mutating input", () => {
  const input = { retryMax: 7 };
  assert.deepEqual(normalizePluginSettings(), DEFAULTS);
  assert.deepEqual(normalizePluginSettings(input), { ...DEFAULTS, retryMax: 7 });
  assert.deepEqual(input, { retryMax: 7 });
});

test("boolean normalization accepts booleans and recognized YAML strings only", () => {
  for (const value of [true, "true", " TRUE ", "yes", "on", "1"]) {
    assert.equal(normalizePluginSettings({ stripMnemon: value }).stripMnemon, true, String(value));
  }
  for (const value of [false, "false", " FALSE ", "no", "off", "0"]) {
    assert.equal(normalizePluginSettings({ stripMnemon: value }).stripMnemon, false, String(value));
  }
  for (const value of [1, 0, null, "", "maybe", {}, []]) {
    assert.throws(() => normalizePluginSettings({ stripMnemon: value }), /stripMnemon/, String(value));
  }
});

test("numeric settings clamp to inclusive integer bounds", () => {
  assert.equal(normalizePluginSettings({ retryMax: -4 }).retryMax, 0);
  assert.equal(normalizePluginSettings({ retryMax: 99 }).retryMax, 20);
  assert.equal(normalizePluginSettings({ continueMax: "7.9" }).continueMax, 7);
  assert.equal(normalizePluginSettings({ postPromptOrder: 0 }).postPromptOrder, 1);
  assert.equal(normalizePluginSettings({ postPromptOrder: 2000000 }).postPromptOrder, 1000000);
  for (const value of [NaN, Infinity, "", null, true, {}]) {
    assert.throws(() => normalizePluginSettings({ retryMax: value }), /retryMax/);
  }
});

test("anchor mode is restricted to auto or off", () => {
  assert.equal(normalizePluginSettings({ anchorMode: "off" }).anchorMode, "off");
  assert.throws(() => normalizePluginSettings({ anchorMode: "always" }), /anchorMode/);
});

test("missing settings read as defaults and do not create state", () => {
  withTempHome((home) => {
    assert.deepEqual(readPluginSettings(home), DEFAULTS);
    assert.equal(readPluginSettingsPatch(home), null);
    assert.equal(fs.existsSync(path.join(home, "dsh-purge")), false);
  });
});

test("write merges a canonical schema-exact document and rejects enabled", () => {
  withTempHome((home) => {
    const saved = writePluginSettings(home, { stripMnemon: "false", retryMax: 50 });
    assert.deepEqual(saved, { stripMnemon: false, retryMax: 20 });
    const document = JSON.parse(fs.readFileSync(settingsFile(home), "utf8"));
    assert.deepEqual(Object.keys(document).sort(), ["schemaVersion", "settings"]);
    assert.equal(document.schemaVersion, 1);
    assert.deepEqual(document.settings, saved);
    assert.equal("enabled" in document.settings, false);
    assert.deepEqual(readPluginSettings(home), { ...DEFAULTS, stripMnemon: false, retryMax: 20 });
    assert.deepEqual(readPluginSettingsPatch(home), saved);
    assert.throws(() => writePluginSettings(home, { enabled: true }), /enabled/i);
    assert.deepEqual(JSON.parse(fs.readFileSync(settingsFile(home), "utf8")).settings, saved);
  });
});

test("invalid patches never partially modify an existing settings file", () => {
  withTempHome((home) => {
    writePluginSettings(home, { retryMax: 8 });
    const before = fs.readFileSync(settingsFile(home), "utf8");
    assert.throws(() => writePluginSettings(home, { retryMax: 4, typo: true }), /typo/);
    assert.equal(fs.readFileSync(settingsFile(home), "utf8"), before);
  });
});

for (const [name, text] of [
  ["invalid JSON", "{not-json"],
  ["wrong schema", JSON.stringify({ schemaVersion: 2, settings: { retryMax: 9 } })],
  ["extra envelope key", JSON.stringify({ schemaVersion: 1, settings: {}, path: "/private" })],
  ["unknown setting", JSON.stringify({ schemaVersion: 1, settings: { typo: true } })],
  ["persisted enabled", JSON.stringify({ schemaVersion: 1, settings: { enabled: false } })],
  ["non-object settings", JSON.stringify({ schemaVersion: 1, settings: [] })],
  ["invalid boolean", JSON.stringify({ schemaVersion: 1, settings: { stripMnemon: "maybe" } })],
]) {
  test(`corrupt file fails closed: ${name}`, () => {
    withTempHome((home) => {
      writeRaw(home, text);
      assert.deepEqual(readPluginSettings(home), DEFAULTS);
      assert.equal(readPluginSettingsPatch(home), null);
      assert.equal(fs.readFileSync(settingsFile(home), "utf8"), text);
    });
  });
}

test("corrupt settings files are never overwritten", () => {
  withTempHome((home) => {
    writeRaw(home, "{broken-json");
    assert.throws(() => writePluginSettings(home, { retryMax: 4 }), /corrupt|unsafe/i);
    assert.equal(fs.readFileSync(settingsFile(home), "utf8"), "{broken-json");
  });
});

test("oversized settings files fail closed", () => {
  withTempHome((home) => {
    writeRaw(home, JSON.stringify({ schemaVersion: 1, settings: { verbose: "x".repeat(70 * 1024) } }));
    assert.deepEqual(readPluginSettings(home), DEFAULTS);
    assert.equal(readPluginSettingsPatch(home), null);
  });
});

test("a held operation lock fails closed for reads and writes", () => {
  withTempHome((home) => {
    writePluginSettings(home, { retryMax: 6 });
    const before = fs.readFileSync(settingsFile(home), "utf8");
    fs.writeFileSync(path.join(home, "dsh-purge", "operations.lock"), "held");
    assert.deepEqual(readPluginSettings(home), DEFAULTS);
    assert.throws(() => writePluginSettings(home, { retryMax: 9 }), /operation is in progress/);
    assert.equal(fs.readFileSync(settingsFile(home), "utf8"), before);
  });
});

test("settings replacement writes a complete temporary file before atomic rename", () => {
  withTempHome((home) => {
    writePluginSettings(home, { retryMax: 4 });
    const file = settingsFile(home);
    const before = fs.readFileSync(file, "utf8");
    const originalRename = fs.renameSync;
    let observed = 0;
    fs.renameSync = (source, destination) => {
      assert.equal(destination, file);
      assert.notEqual(source, file);
      assert.equal(fs.readFileSync(file, "utf8"), before);
      assert.equal(JSON.parse(fs.readFileSync(source, "utf8")).settings.retryMax, 12);
      observed += 1;
      return originalRename(source, destination);
    };
    try {
      writePluginSettings(home, { retryMax: 12 });
    } finally {
      fs.renameSync = originalRename;
    }
    assert.equal(observed, 1);
    assert.equal(readPluginSettings(home).retryMax, 12);
    assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name.includes(".tmp")), []);
  });
});

test("persisted settings override normalized YAML while enabled remains YAML-owned", () => {
  withTempHome((home) => {
    writePluginSettings(home, { autoRetry: false, retryMax: 11 });
    const cfg = resolvePluginConfig({ enabled: "false", autoRetry: "true", retryMax: "2", verbose: "true" }, home);
    assert.equal(cfg.enabled, false);
    assert.equal(cfg.autoRetry, false);
    assert.equal(cfg.retryMax, 11);
    assert.equal(cfg.verbose, true);
  });
});

test("missing or corrupt persisted settings leave YAML values intact", () => {
  withTempHome((home) => {
    const yaml = { enabled: true, autoRetry: false, retryMax: 2 };
    assert.equal(resolvePluginConfig(yaml, home).autoRetry, false);
    writeRaw(home, "broken");
    assert.equal(resolvePluginConfig(yaml, home).autoRetry, false);
    assert.equal(resolvePluginConfig(yaml, home).retryMax, 2);
  });
});

test("GET settings returns effective path-free values and restart requirement", async () => {
  await withTempHomeAsync(async (home) => {
    writePluginSettings(home, { retryMax: 8 });
    const response = responseCapture();
    await handlePluginSettingsRequest({ method: "GET", headers: {} }, response, {
      enabled: true,
      autoRetry: "false",
      retryMax: 2,
    }, home);
    assert.equal(response.status, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    const payload = response.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.schemaVersion, 1);
    assert.equal(payload.settings.retryMax, 8);
    assert.equal(payload.settings.autoRetry, false);
    assert.equal(payload.restartRequired, true);
    assert.equal("enabled" in payload.settings, false);
    assert.equal(response.body.includes(home), false);
  });
});

test("POST settings validates, persists canonical values, and reports restartRequired", async () => {
  await withTempHomeAsync(async (home) => {
    const response = responseCapture();
    await handlePluginSettingsRequest(request("POST", JSON.stringify({ settings: { retryMax: 99, stripMnemon: "false" } })), response, {}, home);
    assert.equal(response.status, 200);
    const payload = response.json();
    assert.equal(payload.ok, true);
    assert.equal(payload.settings.retryMax, 20);
    assert.equal(payload.settings.stripMnemon, false);
    assert.equal(payload.restartRequired, true);
    assert.deepEqual(readPluginSettings(home), payload.settings);
  });
});

test("POST settings rejects malformed bodies, unknown keys, and enabled without writing", async () => {
  await withTempHomeAsync(async (home) => {
    for (const body of [
      "{bad-json",
      JSON.stringify({ settings: { typo: true } }),
      JSON.stringify({ settings: { enabled: false } }),
      JSON.stringify({ settings: {}, extra: true }),
    ]) {
      const response = responseCapture();
      await handlePluginSettingsRequest(request("POST", body), response, {}, home);
      assert.equal(response.status, 400, body);
      assert.equal(response.json().ok, false);
    }
    assert.equal(fs.existsSync(settingsFile(home)), false);
  });
});

test("settings route rejects unsupported methods", async () => {
  const response = responseCapture();
  await handlePluginSettingsRequest({ method: "DELETE", headers: {} }, response, {}, os.tmpdir());
  assert.equal(response.status, 405);
  assert.equal(response.headers.allow, "GET, POST");
});

test("browser plugin routes reject DNS-rebinding hosts and null origins", () => {
  const rebound = responseCapture();
  assert.equal(allowPluginRequest({
    headers: { host: "attacker.example", origin: "http://attacker.example", "sec-fetch-site": "same-origin" },
  }, rebound), false);
  assert.equal(rebound.status, 403);

  const nullOrigin = responseCapture();
  assert.equal(allowPluginRequest({
    headers: { host: "127.0.0.1:43120", origin: "null", "sec-fetch-site": "none" },
  }, nullOrigin), false);
  assert.equal(nullOrigin.status, 403);

  const loopback = responseCapture();
  assert.equal(allowPluginRequest({
    socket: { remoteAddress: "127.0.0.1" },
    headers: { host: "127.0.0.1:43120", origin: "http://127.0.0.1:43120", "sec-fetch-site": "same-origin" },
  }, loopback), true);
  assert.equal(loopback.status, 0);

  const forgedLocal = responseCapture();
  assert.equal(allowPluginRequest({
    socket: { remoteAddress: "203.0.113.10" },
    headers: { host: "localhost:43120", "sec-fetch-site": "none" },
  }, forgedLocal), false);
  assert.equal(forgedLocal.status, 403);
});

test("backend and browser source contract registers the official settings surface", () => {
  const backend = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.ok(/registerPluginRoute\(\{\s*kind: "exact",\s*path: "\/dsh-purge\/settings"/.test(backend), "settings route must use registerPluginRoute");
  assert.ok(/export function apply\(ctx, config\) \{\s*const cfg = resolvePluginConfig\(/.test(backend), "plugin apply must resolve persisted settings");
  assert.ok(/readPluginSettingsPatch\(/.test(backend), "backend must merge persisted settings");
  assert.ok(/restartRequired: true/.test(backend), "backend must report restartRequired");

  const client = fs.readFileSync(new URL("../client.js", import.meta.url), "utf8");
  assert.ok(/ctx\.slots\.inject\("settings\.section",\s*\(\) => ctx\.slots\.register\(\{\s*name: "settings\.section",\s*id: "dsh-purge",\s*order: 50,\s*label: t\("pluginSettings\.section"\)/.test(client), "official dsh-purge settings section must be registered");
  assert.ok(/function PluginSettingsSection\(\)/.test(client), "settings component must exist");
  assert.ok(/apiJson\("\/dsh-purge\/settings"/.test(client), "settings component must use the settings API");
  assert.equal((client.match(/name: "settings\.section",\s*id: "dsh-purge-skills"/g) || []).length, 1, "SkillsSection must be mounted exactly once");
});

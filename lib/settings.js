import fs from "node:fs";
import path from "node:path";
import { atomicWriteSync } from "./core.js";
import { withOperationLock } from "./operation-lock.js";

export const PLUGIN_SETTING_KEYS = Object.freeze([
  "autoApplyOnStart",
  "autoReapplyOnDrift",
  "autoUpdateOnStart",
  "stripMnemon",
  "verbose",
  "autoRetry",
  "retryMax",
  "autoContinue",
  "continueMax",
  "postPromptOrder",
  "capabilityProtocol",
  "hooksDenyBypass",
  "anchorMode",
  "subagentControl",
]);

const DEFAULTS = Object.freeze({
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
});

const BOOLEAN_KEYS = new Set([
  "autoApplyOnStart", "autoReapplyOnDrift", "autoUpdateOnStart",
  "stripMnemon", "verbose", "autoRetry", "autoContinue",
  "capabilityProtocol", "hooksDenyBypass", "subagentControl",
]);
const NUMERIC_BOUNDS = Object.freeze({
  retryMax: [0, 20],
  continueMax: [0, 20],
  postPromptOrder: [1, 1000000],
});
const ALLOWED_KEYS = new Set(PLUGIN_SETTING_KEYS);
const MAX_SETTINGS_BYTES = 64 * 1024;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeBoolean(key, value) {
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (["true", "yes", "on", "1"].includes(text)) return true;
    if (["false", "no", "off", "0"].includes(text)) return false;
  }
  throw new TypeError(`${key} must be a boolean or recognized YAML boolean string`);
}

function normalizeNumber(key, value) {
  if (typeof value !== "number" && typeof value !== "string") {
    throw new TypeError(`${key} must be a finite number`);
  }
  if (typeof value === "string" && !value.trim()) throw new TypeError(`${key} must be a finite number`);
  const number = Number(value);
  if (!Number.isFinite(number)) throw new TypeError(`${key} must be a finite number`);
  const [min, max] = NUMERIC_BOUNDS[key];
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function normalizePatch(raw) {
  if (raw === undefined) return {};
  if (!isRecord(raw)) throw new TypeError("settings must be an object");
  const patch = {};
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) throw new TypeError(`unknown plugin setting: ${key}`);
    const value = raw[key];
    if (BOOLEAN_KEYS.has(key)) patch[key] = normalizeBoolean(key, value);
    else if (Object.hasOwn(NUMERIC_BOUNDS, key)) patch[key] = normalizeNumber(key, value);
    else {
      if (value !== "auto" && value !== "off") throw new TypeError('anchorMode must be "auto" or "off"');
      patch[key] = value;
    }
  }
  return patch;
}

/** Validate a partial settings object and fill omitted values with plugin defaults. */
export function normalizePluginSettings(raw) {
  return { ...DEFAULTS, ...normalizePatch(raw) };
}

function settingsPath(dshHome) {
  return path.join(dshHome, "dsh-purge", "settings.json");
}

/** Return a validated persisted patch, or null when missing/corrupt/unsafe. */
function readSettingsDocument(dshHome) {
  if (typeof dshHome !== "string" || !dshHome.trim()) return null;
  const file = settingsPath(dshHome);
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_SETTINGS_BYTES) return null;
    const document = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!isRecord(document)
      || Object.keys(document).length !== 2
      || document.schemaVersion !== 1
      || !Object.hasOwn(document, "settings")
      || !isRecord(document.settings)) return null;
    return normalizePatch(document.settings);
  } catch {
    return null;
  }
}

function hasSettingsFile(dshHome) {
  if (typeof dshHome !== "string" || !dshHome.trim()) return false;
  try {
    const stat = fs.lstatSync(settingsPath(dshHome));
    return stat.isFile() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

/** Read effective persisted settings; unreadable state fails closed to defaults. */
export function readPluginSettings(dshHome) {
  let patch = null;
  try {
    if (hasSettingsFile(dshHome)) patch = withOperationLock(dshHome, () => readSettingsDocument(dshHome));
  } catch {
    // A missing/unsafe home or a held lock must never turn into trusted settings.
  }
  return normalizePluginSettings(patch || {});
}

/**
 * Read only explicitly persisted keys so an absent/corrupt file does not mask YAML.
 * This is used by plugin apply and the HTTP effective-settings response.
 */
export function readPluginSettingsPatch(dshHome) {
  try {
    if (!hasSettingsFile(dshHome)) return null;
    return withOperationLock(dshHome, () => readSettingsDocument(dshHome));
  } catch {
    return null;
  }
}

/** Merge and atomically replace the bounded settings document under the shared lock. */
export function writePluginSettings(dshHome, rawPatch) {
  const patch = normalizePatch(rawPatch);
  return withOperationLock(dshHome, () => {
    const file = settingsPath(dshHome);
    let exists = false;
    try {
      fs.lstatSync(file);
      exists = true;
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
    const current = exists ? readSettingsDocument(dshHome) : {};
    if (exists && current === null) {
      throw new Error("plugin settings file is corrupt or unsafe; refusing to overwrite it");
    }
    // Keep the document partial: writing one option must not mask unrelated YAML values.
    const settings = { ...current, ...patch };
    atomicWriteSync(file, `${JSON.stringify({ schemaVersion: 1, settings }, null, 2)}\n`);
    return settings;
  });
}

import fs from "node:fs";
import path from "node:path";
import { atomicWriteSync } from "./core.js";
import { withOperationLock } from "./operation-lock.js";

const MAX_PRESETS = 50;
const MAX_CONTENT_BYTES = 128 * 1024;
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
const MAX_ID_LENGTH = 64;
const MAX_NAME_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 1000;
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ISO_PATTERN = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const PRESET_KEYS = ["id", "name", "description", "content", "createdAt", "updatedAt"];
const SAVE_KEYS = ["id", "name", "description", "content"];

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function corruptState() {
  return new Error("prompt preset file is corrupt or unsafe; refusing to overwrite it");
}

function presetFile(dshHome) {
  if (typeof dshHome !== "string" || !dshHome.trim()) throw new TypeError("dshHome is required");
  return path.join(dshHome, "dsh-purge", "prompt-presets.json");
}

function validateId(id) {
  if (typeof id !== "string" || id.length > MAX_ID_LENGTH || !ID_PATTERN.test(id)) {
    throw new TypeError("id must be kebab-case and at most 64 characters");
  }
  return id;
}

function validateName(name) {
  if (typeof name !== "string" || !name.trim() || name.trim().length > MAX_NAME_LENGTH) {
    throw new TypeError("name must be nonempty and at most 120 characters");
  }
  return name.trim();
}

function validateDescription(description) {
  if (typeof description !== "string" || description.length > MAX_DESCRIPTION_LENGTH) {
    throw new TypeError("description must be a string of at most 1000 characters");
  }
  return description.trim();
}

function validateContent(content) {
  if (typeof content !== "string" || !content.trim()) throw new TypeError("content must be a nonempty string");
  if (Buffer.byteLength(content, "utf8") > MAX_CONTENT_BYTES) throw new TypeError("content exceeds 128 KiB");
  return content;
}

function validateTimestamp(value, field) {
  if (typeof value !== "string" || !ISO_PATTERN.test(value)) throw new TypeError(`${field} must be a strict ISO timestamp`);
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.toISOString() !== value) throw new TypeError(`${field} must be a strict ISO timestamp`);
  return value;
}

function exactKeys(value, allowed, label) {
  if (!isRecord(value)) throw new TypeError(`${label} must be an object`);
  const keys = Object.keys(value);
  if (keys.some((key) => !allowed.includes(key))) throw new TypeError(`unknown ${label} field`);
  return keys;
}

function normalizeSaveInput(raw) {
  exactKeys(raw, SAVE_KEYS, "preset");
  if (!Object.hasOwn(raw, "id") || !Object.hasOwn(raw, "name") || !Object.hasOwn(raw, "content")) {
    throw new TypeError("id, name, and content are required");
  }
  return {
    id: validateId(raw.id),
    name: validateName(raw.name),
    description: validateDescription(raw.description === undefined ? "" : raw.description),
    content: validateContent(raw.content),
  };
}

function validatePreset(raw) {
  exactKeys(raw, PRESET_KEYS, "preset");
  if (Object.keys(raw).length !== PRESET_KEYS.length) throw new TypeError("preset fields are incomplete");
  const preset = {
    id: validateId(raw.id),
    name: validateName(raw.name),
    description: validateDescription(raw.description),
    content: validateContent(raw.content),
    createdAt: validateTimestamp(raw.createdAt, "createdAt"),
    updatedAt: validateTimestamp(raw.updatedAt, "updatedAt"),
  };
  if (Date.parse(preset.updatedAt) < Date.parse(preset.createdAt)) throw new TypeError("updatedAt precedes createdAt");
  return preset;
}

function emptyDocument() {
  return { schemaVersion: 1, activeId: null, presets: [] };
}

function validateDocument(raw) {
  exactKeys(raw, ["schemaVersion", "activeId", "presets"], "preset document");
  if (Object.keys(raw).length !== 3 || raw.schemaVersion !== 1 || !Array.isArray(raw.presets)) {
    throw new TypeError("invalid preset document");
  }
  if (raw.presets.length > MAX_PRESETS) throw new TypeError("preset document exceeds 50 presets");
  if (raw.activeId !== null) validateId(raw.activeId);
  const presets = raw.presets.map(validatePreset);
  const ids = new Set();
  for (const preset of presets) {
    if (ids.has(preset.id)) throw new TypeError("duplicate preset id");
    ids.add(preset.id);
  }
  if (raw.activeId !== null && !ids.has(raw.activeId)) throw new TypeError("activeId does not reference a preset");
  const document = { schemaVersion: 1, activeId: raw.activeId, presets };
  if (Buffer.byteLength(serialize(document), "utf8") > MAX_DOCUMENT_BYTES) {
    throw new TypeError("preset document exceeds 2 MiB");
  }
  return document;
}

function serialize(document) {
  return `${JSON.stringify(document, null, 2)}\n`;
}

function readDocument(file) {
  let stat;
  try {
    stat = fs.lstatSync(file);
  } catch (error) {
    if (error.code === "ENOENT") return emptyDocument();
    throw corruptState();
  }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink > 1 || stat.size > MAX_DOCUMENT_BYTES) {
    throw corruptState();
  }
  try {
    return validateDocument(JSON.parse(fs.readFileSync(file, "utf8")));
  } catch {
    throw corruptState();
  }
}

function writeDocument(dshHome, document) {
  const file = presetFile(dshHome);
  const validated = validateDocument(document);
  const serialized = serialize(validated);
  if (Buffer.byteLength(serialized, "utf8") > MAX_DOCUMENT_BYTES) throw new TypeError("preset document exceeds 2 MiB");
  atomicWriteSync(file, serialized);
  return validated;
}

function mutate(dshHome, operation) {
  const file = presetFile(dshHome);
  return withOperationLock(dshHome, () => operation(readDocument(file), file));
}

function summary(preset) {
  return {
    id: preset.id,
    name: preset.name,
    description: preset.description,
    createdAt: preset.createdAt,
    updatedAt: preset.updatedAt,
  };
}

/** List metadata only; prompt content is returned solely by an explicit read/save. */
export function listPromptPresets(dshHome) {
  const file = presetFile(dshHome);
  const directory = path.dirname(file);
  let directoryStat;
  try {
    directoryStat = fs.lstatSync(directory);
  } catch (error) {
    if (error.code === "ENOENT") return { activeId: null, presets: [] };
    throw corruptState();
  }
  if (!directoryStat.isDirectory() || directoryStat.isSymbolicLink()) throw corruptState();
  const document = withOperationLock(dshHome, () => readDocument(file));
  return { activeId: document.activeId, presets: document.presets.map(summary) };
}

export function readPromptPreset(dshHome, id) {
  const presetId = validateId(id);
  const document = listPromptPresets(dshHome);
  const preset = document.presets.find((entry) => entry.id === presetId);
  if (!preset) throw new Error("prompt preset not found");
  // list intentionally excludes content, so fetch the validated full document under the lock.
  return mutate(dshHome, (current) => {
    const found = current.presets.find((entry) => entry.id === presetId);
    if (!found) throw new Error("prompt preset not found");
    return found;
  });
}

export function savePromptPreset(dshHome, raw) {
  const input = normalizeSaveInput(raw);
  return mutate(dshHome, (document) => {
    const index = document.presets.findIndex((preset) => preset.id === input.id);
    if (index < 0 && document.presets.length >= MAX_PRESETS) throw new TypeError("cannot store more than 50 presets");
    const now = new Date().toISOString();
    const existing = index < 0 ? null : document.presets[index];
    const preset = {
      ...input,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    };
    const presets = [...document.presets];
    if (index < 0) presets.push(preset);
    else presets[index] = preset;
    return writeDocument(dshHome, { ...document, presets }).presets[index < 0 ? presets.length - 1 : index];
  });
}

export function deletePromptPreset(dshHome, id) {
  const presetId = validateId(id);
  return mutate(dshHome, (document) => {
    const index = document.presets.findIndex((preset) => preset.id === presetId);
    if (index < 0) throw new Error("prompt preset not found");
    if (document.activeId === presetId) throw new TypeError("cannot delete the active prompt preset");
    const presets = document.presets.filter((preset) => preset.id !== presetId);
    const activeId = document.activeId === presetId ? null : document.activeId;
    writeDocument(dshHome, { ...document, activeId, presets });
    return { id: presetId, activeId };
  });
}

export function setActivePromptPreset(dshHome, id) {
  const presetId = validateId(id);
  return mutate(dshHome, (document) => {
    if (!document.presets.some((preset) => preset.id === presetId)) throw new Error("prompt preset not found");
    writeDocument(dshHome, { ...document, activeId: presetId });
    return { activeId: presetId };
  });
}

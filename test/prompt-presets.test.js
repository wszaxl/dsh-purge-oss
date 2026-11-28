import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import {
  deletePromptPreset,
  listPromptPresets,
  readPromptPreset,
  savePromptPreset,
  setActivePromptPreset,
} from "../lib/prompt-presets.js";
import { handlePromptPresetsRequest } from "../lib/index.js";
import {
  defaultOverrideText,
  peekCommittedOverride,
  readPromptInjectFileSync,
  saveOverrideContent,
  syncPromptInjectOnDiskSync,
} from "../lib/core.js";

const MAX_CONTENT_BYTES = 128 * 1024;
const MAX_DOCUMENT_BYTES = 2 * 1024 * 1024;
const VALID_TIME = "2026-11-28T10:20:30.000Z";

function withTempHome(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-prompts-test-"));
  try {
    return fn(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
}

async function withTempHomeAsync(fn) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-prompts-async-test-"));
  try {
    return await fn(home);
  } finally {
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
}

function presetFile(home) {
  return path.join(home, "dsh-purge", "prompt-presets.json");
}

function writeRaw(home, text) {
  fs.mkdirSync(path.dirname(presetFile(home)), { recursive: true });
  fs.writeFileSync(presetFile(home), text);
}

function storedPreset(id, content = "prompt", overrides = {}) {
  return {
    id,
    name: id,
    description: "",
    content,
    createdAt: VALID_TIME,
    updatedAt: VALID_TIME,
    ...overrides,
  };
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

function post(home, body, services) {
  const response = responseCapture();
  return handlePromptPresetsRequest(request("POST", JSON.stringify(body)), response, home, services)
    .then(() => response);
}

test("missing preset storage is a valid empty state without creating files", () => {
  withTempHome((home) => {
    assert.deepEqual(listPromptPresets(home), { activeId: null, presets: [] });
    assert.equal(fs.existsSync(path.join(home, "dsh-purge")), false);
  });
});

test("save creates and updates exact preset records while preserving creation time", () => {
  withTempHome((home) => {
    const created = savePromptPreset(home, {
      id: "safe-review", name: " Safe review ", description: " Review prompts ", content: "first prompt",
    });
    assert.deepEqual(Object.keys(created).sort(), ["content", "createdAt", "description", "id", "name", "updatedAt"]);
    assert.equal(created.id, "safe-review");
    assert.equal(created.name, "Safe review");
    assert.equal(created.description, "Review prompts");
    assert.equal(created.content, "first prompt");
    assert.match(created.createdAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.equal(new Date(created.createdAt).toISOString(), created.createdAt);

    const updated = savePromptPreset(home, { id: "safe-review", name: "Safe review", content: "second prompt" });
    assert.equal(updated.createdAt, created.createdAt);
    assert.equal(updated.content, "second prompt");
    assert.equal(updated.description, "");
    assert.deepEqual(readPromptPreset(home, "safe-review"), updated);

    const document = JSON.parse(fs.readFileSync(presetFile(home), "utf8"));
    assert.deepEqual(Object.keys(document).sort(), ["activeId", "presets", "schemaVersion"]);
    assert.equal(document.schemaVersion, 1);
    assert.equal(document.activeId, null);
    assert.deepEqual(document.presets, [updated]);
  });
});

test("list omits content and read requires an explicit id", () => {
  withTempHome((home) => {
    savePromptPreset(home, { id: "private-prompt", name: "Private", description: "secret description", content: "secret content" });
    const listed = listPromptPresets(home);
    assert.deepEqual(listed, {
      activeId: null,
      presets: [{
        id: "private-prompt", name: "Private", description: "secret description",
        createdAt: listed.presets[0].createdAt, updatedAt: listed.presets[0].updatedAt,
      }],
    });
    assert.equal(JSON.stringify(listed).includes("secret content"), false);
    assert.equal(readPromptPreset(home, "private-prompt").content, "secret content");
    assert.throws(() => readPromptPreset(home, "missing"), /not found/i);
  });
});

test("active selection is retained while inactive presets can be deleted", () => {
  withTempHome((home) => {
    savePromptPreset(home, { id: "first", name: "First", content: "one" });
    savePromptPreset(home, { id: "second", name: "Second", content: "two" });
    assert.deepEqual(setActivePromptPreset(home, "first"), { activeId: "first" });
    assert.equal(listPromptPresets(home).activeId, "first");
    assert.deepEqual(deletePromptPreset(home, "second"), { id: "second", activeId: "first" });
    assert.equal(listPromptPresets(home).activeId, "first");
    assert.throws(() => deletePromptPreset(home, "first"), /active/i);
    assert.equal(listPromptPresets(home).activeId, "first");
    assert.equal(readPromptPreset(home, "first").content, "one");
    assert.throws(() => setActivePromptPreset(home, "second"), /not found/i);
  });
});

test("save validates kebab-case ids, names, descriptions, and nonempty content", () => {
  withTempHome((home) => {
    for (const id of ["", "Upper", "two_words", "../escape", "-leading", "trailing-", "two--dash", "a".repeat(65)]) {
      assert.throws(() => savePromptPreset(home, { id, name: "Name", content: "content" }), /id/i, id);
    }
    for (const name of ["", "   ", "x".repeat(121), null, 4]) {
      assert.throws(() => savePromptPreset(home, { id: "valid-id", name, content: "content" }), /name/i, String(name));
    }
    for (const content of ["", " \n\t ", null, 4]) {
      assert.throws(() => savePromptPreset(home, { id: "valid-id", name: "Name", content }), /content/i, String(content));
    }
    assert.throws(() => savePromptPreset(home, { id: "valid-id", name: "Name", content: "x", description: "x".repeat(1001) }), /description/i);
    assert.throws(() => savePromptPreset(home, { id: "valid-id", name: "Name", content: "x", extra: true }), /unknown/i);
    assert.equal(fs.existsSync(presetFile(home)), false);
  });
});

test("preset content limit is 128 KiB measured in UTF-8 bytes", () => {
  withTempHome((home) => {
    const accepted = savePromptPreset(home, { id: "large", name: "Large", content: "x".repeat(MAX_CONTENT_BYTES) });
    assert.equal(Buffer.byteLength(accepted.content), MAX_CONTENT_BYTES);
    assert.throws(() => savePromptPreset(home, { id: "large", name: "Large", content: "x".repeat(MAX_CONTENT_BYTES + 1) }), /128 KiB/i);
    assert.throws(() => savePromptPreset(home, { id: "unicode", name: "Unicode", content: "界".repeat(MAX_CONTENT_BYTES / 3 + 1) }), /128 KiB/i);
    assert.equal(readPromptPreset(home, "large").content.length, MAX_CONTENT_BYTES);
  });
});

test("at most 50 unique presets can be stored", () => {
  withTempHome((home) => {
    for (let index = 0; index < 50; index += 1) {
      savePromptPreset(home, { id: `preset-${index}`, name: `Preset ${index}`, content: "x" });
    }
    assert.equal(listPromptPresets(home).presets.length, 50);
    assert.throws(() => savePromptPreset(home, { id: "preset-50", name: "Preset 50", content: "x" }), /50/i);
    savePromptPreset(home, { id: "preset-49", name: "Updated", content: "updated" });
    assert.equal(listPromptPresets(home).presets.length, 50);
  });
});

test("total serialized document limit is 2 MiB", () => {
  withTempHome((home) => {
    const presets = Array.from({ length: 15 }, (_, index) => storedPreset(`large-${index}`, "x".repeat(MAX_CONTENT_BYTES)));
    writeRaw(home, JSON.stringify({ schemaVersion: 1, activeId: null, presets }));
    assert.ok(fs.statSync(presetFile(home)).size < MAX_DOCUMENT_BYTES);
    assert.throws(() => savePromptPreset(home, { id: "overflow", name: "Overflow", content: "x".repeat(MAX_CONTENT_BYTES) }), /2 MiB/i);
    assert.equal(listPromptPresets(home).presets.length, 15);
  });
});

const corruptDocuments = [
  ["invalid JSON", "{broken"],
  ["wrong schema", JSON.stringify({ schemaVersion: 2, activeId: null, presets: [] })],
  ["extra envelope key", JSON.stringify({ schemaVersion: 1, activeId: null, presets: [], path: "/private" })],
  ["duplicate ids", JSON.stringify({ schemaVersion: 1, activeId: null, presets: [storedPreset("same"), storedPreset("same")] })],
  ["invalid preset id", JSON.stringify({ schemaVersion: 1, activeId: null, presets: [storedPreset("../unsafe")] })],
  ["empty content", JSON.stringify({ schemaVersion: 1, activeId: null, presets: [storedPreset("empty", "")] })],
  ["extra preset key", JSON.stringify({ schemaVersion: 1, activeId: null, presets: [storedPreset("extra", "x", { path: "/private" })] })],
  ["non-strict timestamp", JSON.stringify({ schemaVersion: 1, activeId: null, presets: [storedPreset("time", "x", { createdAt: "2026-11-28" })] })],
  ["impossible timestamp", JSON.stringify({ schemaVersion: 1, activeId: null, presets: [storedPreset("time", "x", { createdAt: "2026-02-30T00:00:00.000Z" })] })],
  ["dangling active id", JSON.stringify({ schemaVersion: 1, activeId: "missing", presets: [] })],
  ["non-array presets", JSON.stringify({ schemaVersion: 1, activeId: null, presets: {} })],
];

for (const [label, text] of corruptDocuments) {
  test(`corrupt preset storage fails closed and is never overwritten: ${label}`, () => {
    withTempHome((home) => {
      writeRaw(home, text);
      assert.throws(() => listPromptPresets(home), /corrupt|unsafe/i);
      assert.throws(() => readPromptPreset(home, "same"), /corrupt|unsafe/i);
      assert.throws(() => savePromptPreset(home, { id: "new", name: "New", content: "x" }), /corrupt|unsafe/i);
      assert.throws(() => deletePromptPreset(home, "same"), /corrupt|unsafe/i);
      assert.throws(() => setActivePromptPreset(home, "same"), /corrupt|unsafe/i);
      assert.equal(fs.readFileSync(presetFile(home), "utf8"), text);
    });
  });
}

test("oversized and non-file preset storage fail closed without replacement", () => {
  withTempHome((home) => {
    writeRaw(home, "x".repeat(MAX_DOCUMENT_BYTES + 1));
    assert.throws(() => listPromptPresets(home), /corrupt|unsafe/i);
    assert.throws(() => savePromptPreset(home, { id: "new", name: "New", content: "x" }), /corrupt|unsafe/i);
    assert.equal(fs.statSync(presetFile(home)).size, MAX_DOCUMENT_BYTES + 1);
  });
  withTempHome((home) => {
    fs.mkdirSync(presetFile(home), { recursive: true });
    assert.throws(() => listPromptPresets(home), /corrupt|unsafe/i);
    assert.throws(() => savePromptPreset(home, { id: "new", name: "New", content: "x" }), /corrupt|unsafe/i);
    assert.equal(fs.statSync(presetFile(home)).isDirectory(), true);
  });
});

test("symbolic-link preset storage is unsafe when links are supported", (t) => {
  withTempHome((home) => {
    const directory = path.join(home, "dsh-purge");
    fs.mkdirSync(directory);
    const target = path.join(home, "target.json");
    fs.writeFileSync(target, JSON.stringify({ schemaVersion: 1, activeId: null, presets: [] }));
    try {
      fs.symlinkSync(target, presetFile(home));
    } catch {
      t.skip("symbolic links are unavailable on this platform");
      return;
    }
    assert.throws(() => listPromptPresets(home), /corrupt|unsafe/i);
    assert.throws(() => savePromptPreset(home, { id: "new", name: "New", content: "x" }), /corrupt|unsafe/i);
    assert.equal(fs.lstatSync(presetFile(home)).isSymbolicLink(), true);
    assert.deepEqual(JSON.parse(fs.readFileSync(target, "utf8")), { schemaVersion: 1, activeId: null, presets: [] });
  });
});

test("a held operation lock blocks reads and writes without changing state", () => {
  withTempHome((home) => {
    savePromptPreset(home, { id: "held", name: "Held", content: "before" });
    const before = fs.readFileSync(presetFile(home), "utf8");
    fs.writeFileSync(path.join(home, "dsh-purge", "operations.lock"), "held");
    assert.throws(() => listPromptPresets(home), /operation is in progress/i);
    assert.throws(() => savePromptPreset(home, { id: "held", name: "Held", content: "after" }), /operation is in progress/i);
    assert.equal(fs.readFileSync(presetFile(home), "utf8"), before);
  });
});

test("a held operation lock blocks empty-store reads without creating preset state", () => {
  withTempHome((home) => {
    fs.mkdirSync(path.join(home, "dsh-purge"));
    fs.writeFileSync(path.join(home, "dsh-purge", "operations.lock"), "held");
    assert.throws(() => listPromptPresets(home), /operation is in progress/i);
    assert.throws(() => readPromptPreset(home, "missing"), /operation is in progress/i);
    assert.equal(fs.existsSync(presetFile(home)), false);
  });
});

test("replacement is atomic and leaves no temporary files", () => {
  withTempHome((home) => {
    savePromptPreset(home, { id: "atomic", name: "Atomic", content: "before" });
    const file = presetFile(home);
    const before = fs.readFileSync(file, "utf8");
    const originalRename = fs.renameSync;
    let observed = 0;
    fs.renameSync = (source, destination) => {
      assert.equal(destination, file);
      assert.notEqual(source, file);
      assert.equal(fs.readFileSync(file, "utf8"), before);
      assert.equal(JSON.parse(fs.readFileSync(source, "utf8")).presets[0].content, "after");
      observed += 1;
      return originalRename(source, destination);
    };
    try {
      savePromptPreset(home, { id: "atomic", name: "Atomic", content: "after" });
    } finally {
      fs.renameSync = originalRename;
    }
    assert.equal(observed, 1);
    assert.equal(readPromptPreset(home, "atomic").content, "after");
    assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((name) => name.includes(".tmp")), []);
  });
});

test("GET defaults to path-free list and list never includes content", async () => {
  await withTempHomeAsync(async (home) => {
    savePromptPreset(home, { id: "listed", name: "Listed", content: "do not list this" });
    const response = responseCapture();
    await handlePromptPresetsRequest({ method: "GET", headers: {} }, response, home);
    assert.equal(response.status, 200);
    assert.equal(response.headers["cache-control"], "no-store");
    assert.deepEqual(response.json(), { ok: true, activeId: null, presets: [response.json().presets[0]] });
    assert.equal("content" in response.json().presets[0], false);
    assert.equal(response.body.includes("do not list this"), false);
    assert.equal(response.body.includes(home), false);
  });
});

test("POST CRUD operations persist and return the expected records", async () => {
  await withTempHomeAsync(async (home) => {
    let response = await post(home, { op: "save", id: "crud", name: "CRUD", description: "desc", content: "body" });
    assert.equal(response.status, 200);
    const created = response.json().preset;
    assert.equal(created.id, "crud");
    assert.equal(created.content, "body");

    response = await post(home, { op: "read", id: "crud" });
    assert.equal(response.status, 200);
    assert.deepEqual(response.json().preset, created);

    response = await post(home, { op: "save", id: "crud", name: "CRUD updated", content: "new body" });
    assert.equal(response.status, 200);
    assert.equal(response.json().preset.createdAt, created.createdAt);
    assert.equal(response.json().preset.content, "new body");

    response = await post(home, { op: "delete", id: "crud" });
    assert.equal(response.status, 200);
    assert.deepEqual(response.json(), { ok: true, id: "crud", activeId: null });
    assert.deepEqual(listPromptPresets(home), { activeId: null, presets: [] });
  });
});

test("HTTP rejects unsupported methods, malformed JSON, and bodies over 1 MiB", async () => {
  await withTempHomeAsync(async (home) => {
    let response = responseCapture();
    await handlePromptPresetsRequest({ method: "DELETE", headers: {} }, response, home);
    assert.equal(response.status, 405);
    assert.equal(response.headers.allow, "GET, POST");

    response = responseCapture();
    await handlePromptPresetsRequest(request("POST", "{bad-json"), response, home);
    assert.equal(response.status, 400);
    assert.equal(response.json().ok, false);

    response = responseCapture();
    await handlePromptPresetsRequest(request("POST", JSON.stringify({ op: "save", id: "large", name: "Large", content: "x".repeat(1024 * 1024) })), response, home);
    assert.equal(response.status, 413);
    assert.equal(response.json().error, "request body too large");
    assert.equal(fs.existsSync(presetFile(home)), false);
  });
});

test("HTTP accepts maximum-size content when JSON escaping expands the body", async () => {
  await withTempHomeAsync(async (home) => {
    const content = "\u0000".repeat(MAX_CONTENT_BYTES);
    const response = await post(home, { op: "save", id: "escaped", name: "Escaped", content });
    assert.equal(response.status, 200);
    assert.equal(response.json().preset.content, content);
  });
});

test("HTTP validates exact request keys and required fields for every op", async () => {
  await withTempHomeAsync(async (home) => {
    const invalid = [
      null, [], {}, { op: "unknown" },
      { op: "list", id: "extra" },
      { op: "read" }, { op: "read", id: "x", content: "extra" },
      { op: "delete" }, { op: "delete", id: "x", name: "extra" },
      { op: "activate" }, { op: "activate", id: "x", content: "extra" },
      { op: "save", id: "x", name: "Name" },
      { op: "save", id: "x", content: "body" },
      { op: "save", name: "Name", content: "body" },
      { op: "save", id: "x", name: "Name", content: "body", extra: true },
      { op: "save", id: "../bad", name: "Name", content: "body" },
    ];
    for (const body of invalid) {
      const response = await post(home, body);
      assert.equal(response.status, 400, JSON.stringify(body));
      assert.equal(response.json().ok, false);
      assert.equal(response.body.includes(home), false);
    }
    assert.equal(fs.existsSync(presetFile(home)), false);
  });
});

test("HTTP validation and corrupt-state errors are path-free", async () => {
  await withTempHomeAsync(async (home) => {
    savePromptPreset(home, { id: "exists", name: "Exists", content: "body" });
    let response = await post(home, { op: "read", id: "missing" });
    assert.equal(response.status, 404);
    assert.equal(response.body.includes(home), false);
    writeRaw(home, "{broken secret-path " + home);
    response = await post(home, { op: "list" });
    assert.equal(response.status, 500);
    assert.equal(response.json().error, "prompt preset operation failed");
    assert.equal(response.body.includes(home), false);
    assert.equal(response.body.includes("secret-path"), false);
  });
});

test("activation writes override content before recording active and refreshing", async () => {
  await withTempHomeAsync(async (home) => {
    savePromptPreset(home, { id: "activate-me", name: "Activate", content: "replacement prompt" });
    const events = [];
    const response = await post(home, { op: "activate", id: "activate-me" }, {
      saveOverrideContent: async (receivedHome, content) => {
        events.push("override");
        assert.equal(receivedHome, home);
        assert.equal(content, "replacement prompt");
        assert.equal(listPromptPresets(home).activeId, null);
        return { defaultContent: "default" };
      },
      refreshHungOperator: (receivedHome) => {
        events.push("refresh");
        assert.equal(receivedHome, home);
        assert.equal(listPromptPresets(home).activeId, "activate-me");
        return { text: "replacement prompt" };
      },
    });
    assert.equal(response.status, 200);
    assert.equal(response.json().activeId, "activate-me");
    assert.equal(response.body.includes("replacement prompt"), false);
    assert.deepEqual(events, ["override", "refresh"]);
    assert.equal(listPromptPresets(home).activeId, "activate-me");
  });
});

test("default-derived custom prompts survive startup synchronization", async () => {
  await withTempHomeAsync(async (home) => {
    const base = defaultOverrideText();
    assert.ok(base.length > 0, "the embedded default prompt must be available");
    const custom = `${base.replace(/\r\n/g, "\n")}\nCUSTOM-PRESET-MARKER\n`;
    await saveOverrideContent(home, custom);
    assert.equal(readPromptInjectFileSync(home), custom);
    const synced = syncPromptInjectOnDiskSync(home);
    assert.equal(synced.action, "keep");
    assert.equal(synced.reason, "user_custom");
    assert.equal(readPromptInjectFileSync(home), custom);
  });
});

test("activation refuses a hard-linked override without copying its target into rollback state", async () => {
  await withTempHomeAsync(async (home) => {
    const promptFile = path.join(home, "prompt-inject.md");
    const secretFile = path.join(home, "secret.txt");
    fs.writeFileSync(secretFile, "SECRET-TARGET-CONTENT");
    fs.linkSync(secretFile, promptFile);
    savePromptPreset(home, { id: "safe", name: "Safe", content: "replacement\n" });
    const originalRename = fs.renameSync;
    let failed = false;
    fs.renameSync = (source, destination) => {
      if (!failed && String(destination).endsWith("prompt-presets.json")) {
        failed = true;
        throw new Error("simulated active-id rename failure");
      }
      return originalRename(source, destination);
    };
    let response;
    try {
      response = await post(home, { op: "activate", id: "safe" }, { refreshHungOperator: null });
      assert.equal(response.status, 500);
    } finally {
      fs.renameSync = originalRename;
    }
    assert.equal(fs.readFileSync(secretFile, "utf8"), "SECRET-TARGET-CONTENT");
    assert.equal(fs.readFileSync(promptFile, "utf8"), "SECRET-TARGET-CONTENT");
    assert.equal(fs.lstatSync(promptFile).nlink, 2, "the unsafe link must be left untouched");
    assert.notEqual(peekCommittedOverride(home), "SECRET-TARGET-CONTENT");
    assert.equal(listPromptPresets(home).activeId, null);
    assert.equal(response.body.includes("SECRET-TARGET-CONTENT"), false);
  });
});

test("rollback restores prompt content even when metadata rollback also fails", async () => {
  await withTempHomeAsync(async (home) => {
    const promptFile = path.join(home, "prompt-inject.md");
    fs.writeFileSync(promptFile, "before\n");
    savePromptPreset(home, { id: "rollback-twice", name: "Rollback", content: "after\n" });
    const originalRename = fs.renameSync;
    const originalAsyncRename = fs.promises.rename;
    let activeFailed = false;
    fs.renameSync = (source, destination) => {
      if (!activeFailed && String(destination).endsWith("prompt-presets.json")) {
        activeFailed = true;
        throw new Error("simulated active-id rename failure");
      }
      return originalRename(source, destination);
    };
    fs.promises.rename = async (source, destination) => {
      if (activeFailed && String(destination).endsWith("override-state.json")) {
        throw new Error("simulated rollback metadata rename failure");
      }
      return originalAsyncRename(source, destination);
    };
    let response;
    try {
      response = await post(home, { op: "activate", id: "rollback-twice" }, { refreshHungOperator: null });
      assert.equal(response.status, 500);
    } finally {
      fs.renameSync = originalRename;
      fs.promises.rename = originalAsyncRename;
    }
    assert.equal(fs.readFileSync(promptFile, "utf8"), "before\n");
    assert.equal(peekCommittedOverride(home), "before\n");
    assert.equal(listPromptPresets(home).activeId, null);
  });
});

test("the active injected preset cannot be deleted while it still represents the live prompt", async () => {
  await withTempHomeAsync(async (home) => {
    savePromptPreset(home, { id: "active", name: "Active", content: "active prompt" });
    setActivePromptPreset(home, "active");
    assert.throws(() => deletePromptPreset(home, "active"), /active/i);
    assert.equal(listPromptPresets(home).activeId, "active");
    assert.equal(readPromptPreset(home, "active").content, "active prompt");
  });
});

test("failed override write never activates a preset or refreshes", async () => {
  await withTempHomeAsync(async (home) => {
    savePromptPreset(home, { id: "do-not-activate", name: "Inactive", content: "body" });
    let refreshed = false;
    const response = await post(home, { op: "activate", id: "do-not-activate" }, {
      saveOverrideContent: async () => { throw new Error(`write failed at ${home}`); },
      refreshHungOperator: () => { refreshed = true; },
    });
    assert.equal(response.status, 500);
    assert.equal(response.json().error, "prompt preset operation failed");
    assert.equal(response.body.includes(home), false);
    assert.equal(refreshed, false);
    assert.equal(listPromptPresets(home).activeId, null);
  });
});

test("missing activation target never writes the override or refreshes", async () => {
  await withTempHomeAsync(async (home) => {
    let writes = 0;
    let refreshes = 0;
    const response = await post(home, { op: "activate", id: "missing" }, {
      saveOverrideContent: async () => { writes += 1; },
      refreshHungOperator: () => { refreshes += 1; },
    });
    assert.equal(response.status, 404);
    assert.equal(writes, 0);
    assert.equal(refreshes, 0);
  });
});

test("concurrent activations fail closed without desynchronizing override content and active id", async () => {
  await withTempHomeAsync(async (home) => {
    savePromptPreset(home, { id: "one", name: "One", content: "one" });
    savePromptPreset(home, { id: "two", name: "Two", content: "two" });
    let releaseFirst;
    const gate = new Promise((resolve) => { releaseFirst = resolve; });
    let markFirstWritten;
    const firstWritten = new Promise((resolve) => { markFirstWritten = resolve; });
    let current = "before";
    const services = {
      saveOverrideContent: async (_home, content) => {
        current = content;
        if (content === "one") {
          markFirstWritten();
          await gate;
        }
        return {};
      },
      refreshHungOperator: () => {},
    };
    const first = post(home, { op: "activate", id: "one" }, services);
    await firstWritten;
    const second = post(home, { op: "activate", id: "two" }, services);
    await new Promise((resolve) => setImmediate(resolve));
    releaseFirst();
    const responses = await Promise.all([first, second]);
    assert.deepEqual(responses.map((response) => response.status), [200, 409]);
    assert.equal(current, "one");
    assert.equal(listPromptPresets(home).activeId, "one");
  });
});

test("real override replacement is atomic when prompt rename fails", async () => {
  await withTempHomeAsync(async (home) => {
    const promptFile = path.join(home, "prompt-inject.md");
    fs.writeFileSync(promptFile, "before\n");
    const originalRename = fs.renameSync;
    fs.renameSync = (source, destination) => {
      if (String(destination).endsWith("prompt-inject.md")) throw new Error("simulated prompt rename failure");
      return originalRename(source, destination);
    };
    try {
      await assert.rejects(saveOverrideContent(home, "after\n"), /simulated prompt rename failure/);
    } finally {
      fs.renameSync = originalRename;
    }
    assert.equal(fs.readFileSync(promptFile, "utf8"), "before\n");
  });
});

test("real override replacement rolls back when metadata persistence fails", async () => {
  await withTempHomeAsync(async (home) => {
    const promptFile = path.join(home, "prompt-inject.md");
    fs.writeFileSync(promptFile, "before\n");
    const originalRename = fs.promises.rename;
    fs.promises.rename = async (source, destination) => {
      if (String(destination).endsWith("override-state.json")) throw new Error("simulated metadata rename failure");
      return originalRename(source, destination);
    };
    try {
      await assert.rejects(saveOverrideContent(home, "after\n"), /simulated metadata rename failure/);
    } finally {
      fs.promises.rename = originalRename;
    }
    assert.equal(fs.readFileSync(promptFile, "utf8"), "before\n");
  });
});

test("failed active-id commit restores the previous override content", async () => {
  await withTempHomeAsync(async (home) => {
    const promptFile = path.join(home, "prompt-inject.md");
    fs.writeFileSync(promptFile, "before\n");
    savePromptPreset(home, { id: "rollback", name: "Rollback", content: "after\n" });
    const originalRename = fs.renameSync;
    fs.renameSync = (source, destination) => {
      if (String(destination).endsWith("prompt-presets.json")) throw new Error("simulated active-id rename failure");
      return originalRename(source, destination);
    };
    try {
      const response = await post(home, { op: "activate", id: "rollback" }, { refreshHungOperator: null });
      assert.equal(response.status, 500);
    } finally {
      fs.renameSync = originalRename;
    }
    assert.equal(fs.readFileSync(promptFile, "utf8"), "before\n");
    assert.equal(listPromptPresets(home).activeId, null);
  });
});

test("activation succeeds when optional refresh is explicitly disabled", async () => {
  await withTempHomeAsync(async (home) => {
    savePromptPreset(home, { id: "optional-refresh", name: "Optional", content: "body" });
    const response = await post(home, { op: "activate", id: "optional-refresh" }, {
      saveOverrideContent: async () => ({}),
      refreshHungOperator: null,
    });
    assert.equal(response.status, 200);
    assert.equal(response.json().activeId, "optional-refresh");
  });
});

test("backend route and browser settings section source contracts are registered", () => {
  const backend = fs.readFileSync(new URL("../lib/index.js", import.meta.url), "utf8");
  assert.ok(/registerPluginRoute\(\{\s*kind: "exact",\s*path: "\/dsh-purge\/prompt-presets"/.test(backend), "preset route must use registerPluginRoute");
  const lockAt = backend.indexOf("const { activeId } = await withOperationLock(dshHome");
  const saveAt = backend.indexOf("await saveOverrideContent(dshHome, preset.content)", lockAt);
  const activeAt = backend.indexOf("return setActivePromptPreset(dshHome, body.id)", saveAt);
  const refreshAt = backend.indexOf("const refresh =", activeAt);
  assert.ok(lockAt >= 0 && saveAt > lockAt && activeAt > saveAt && refreshAt > activeAt, "activation must hold the lock across override write and active-id commit before refresh");
  assert.ok(!/else\s*\{\s*try\s*\{\s*refreshHungOperator\(dshHome\)/.test(backend), "explicit null refresh must not fall back to the production refresh");

  const client = fs.readFileSync(new URL("../client.js", import.meta.url), "utf8");
  assert.ok(/ctx\.slots\.inject\("settings\.section",\s*\(\) => ctx\.slots\.register\(\{\s*name: "settings\.section",\s*id: "dsh-purge-prompts",\s*order: 51,\s*label: t\("promptPresets\.section"\)/.test(client), "prompt presets section must be registered at order 51");
  assert.ok(/function PromptPresetsSection\(\)/.test(client), "prompt preset component must exist");
  assert.ok(/apiJson\("\/dsh-purge\/prompt-presets"/.test(client), "prompt preset component must use its API");
  assert.ok(/window\.confirm\(/.test(client), "activation must be explicitly confirmed");
  assert.ok(/"promptPresets\.section":/.test(client), "prompt preset labels must be localized");
  assert.ok(/"promptPresets\.activationWarning":/.test(client), "activation warning must be localized");
});

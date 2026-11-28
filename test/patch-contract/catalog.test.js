import test from "node:test";
import assert from "node:assert/strict";
import { ALL_PATCHES } from "../../lib/core.js";

test("patch catalog has stable unique identities", () => {
  assert.equal(ALL_PATCHES.length, 86);
  assert.equal(new Set(ALL_PATCHES.map((p) => p.id)).size, ALL_PATCHES.length);
  assert.equal(new Set(ALL_PATCHES.map((p) => p.name)).size, ALL_PATCHES.length);
});

test("compatibility patches retain both legacy and current file keys", () => {
  const expectedFiles = new Map([
    [54, ["deliverable-file-references", "deliverables-prompt"]],
    [60, ["dsh-tools-ptc", "dsh-tools"]],
    [62, ["dsh-tools-pipeline", "dsh-tools", "dsh-tools-types"]],
  ]);

  for (const [id, files] of expectedFiles) {
    const patch = ALL_PATCHES.find((entry) => entry.id === id);
    assert.ok(patch, `patch #${id} must exist`);
    assert.deepEqual(patch.file, files, `patch #${id} compatibility files`);
    assert.equal(patch.exclusiveFiles, true, `patch #${id} must select one host layout`);
  }
});

test("every patch declares an actionable contract", () => {
  for (const patch of ALL_PATCHES) {
    assert.ok(patch.file, `#${patch.id} file`);
    assert.ok(patch.name, `#${patch.id} name`);
    assert.ok(["提示词", "代码", "工具", "0.1.5 兼容", "0.2.0 兼容"].includes(patch.layer));
    if (!patch.optional && !patch.skipIfMarked) {
      assert.ok(patch.replacements?.length || patch.pattern || patch.probe, `#${patch.id} action`);
    }
  }
});

test("legacy patterns normalize to the same ordered shared-replacement pairs", () => {
  const legacyPatches = ALL_PATCHES.filter(
    (patch) => Array.isArray(patch.patterns) && typeof patch.replace === "string",
  );
  assert.deepEqual(legacyPatches.map((patch) => patch.id), [5, 6, 7, 8, 10, 15, 16]);

  for (const patch of legacyPatches) {
    const legacyPairs = patch.patterns.map((pattern) => ({ pattern, replace: patch.replace }));
    assert.deepEqual(patch.replacements, legacyPairs, `patch #${patch.id} replacement pairs`);
  }
});

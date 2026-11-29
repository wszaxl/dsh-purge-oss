import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { ALL_PATCHES } from "../core.js";
import { stable } from "./manifest.js";

export function loadHostPolicySuite(manifest) {
  const fixture = JSON.parse(fs.readFileSync(manifest.fixturePath, "utf8"));
  const ids = Object.keys(fixture).map(Number).sort((a, b) => a - b);
  assert.deepEqual(ids, ALL_PATCHES.map((patch) => patch.id).sort((a, b) => a - b));
  const cases = ids.map((patchId) => {
    const raw = fixture[String(patchId)];
    assert.ok(Array.isArray(raw.files) && raw.files.length > 0, `patch #${patchId} has no files`);
    const normalizedPaths = new Set();
    const files = raw.files.map((entry) => {
      assert.equal(typeof entry.file, "string");
      assert.equal(typeof entry.text, "string");
      assert.ok(["original", "derived", "no-action", "absent"].includes(entry.source));
      assert.equal(path.isAbsolute(entry.file), false);
      assert.equal(path.win32.isAbsolute(entry.file), false);
      assert.ok(!/^[A-Za-z]:/.test(entry.file), `patch #${patchId} contains a drive-relative fixture path`);
      assert.ok(!entry.file.split(/[\\/]/).includes(".."));
      const normalizedPath = path.posix.normalize(entry.file.replaceAll("\\", "/"));
      assert.ok(!normalizedPaths.has(normalizedPath), `patch #${patchId} contains duplicate normalized fixture paths`);
      normalizedPaths.add(normalizedPath);
      return { relativePath: entry.file, text: entry.text, source: entry.source };
    }).sort((a, b) => a.relativePath.localeCompare(b.relativePath));
    return { id: `patch-${patchId}`, patchId, files };
  });
  return { cases, caseCount: cases.length, suiteDigest: createHash("sha256").update(stable(cases)).digest("hex") };
}

import test from "node:test";
import assert from "node:assert/strict";
import {
  applyReplacementsToText,
  filePatchOutcome,
  rollupPatchStatus,
} from "../../lib/core.js";

function patchWith(replacements, extra = {}) {
  return { id: 999, file: "x", replacements, ...extra };
}

for (const [label, pattern] of [
  ["literal", "second"],
  ["regular expression", /second/g],
]) {
  test(`expect mismatch rolls back earlier replacements for a ${label} pattern`, () => {
    const source = "first\nsecond\n";
    const patch = patchWith([
      { pattern: "first", replace: "changed" },
      { pattern, replace: "changed", expect: 2 },
    ]);

    const result = applyReplacementsToText(source, patch, "x.js");

    assert.equal(result.text, source);
    assert.equal(result.changed, false);
    assert.deepEqual(result.hitMismatch, {
      patch_id: 999,
      expected: 2,
      actual: 1,
      file: "x.js",
    });
  });
}

test("expect mismatch also rolls back patch #42 preprocessing", () => {
  const block = "function legacyApplyPath(section, op) {\n  return section;\n}\n";
  const source = `${block}${block}anchor`;
  const patch = patchWith([
    { pattern: "anchor", replace: "changed", expect: 2 },
  ], { id: 42 });

  const result = applyReplacementsToText(source, patch, "settings.js");

  assert.equal(result.text, source);
  assert.equal(result.changed, false);
  assert.deepEqual(result.hitMismatch, {
    patch_id: 42,
    expected: 2,
    actual: 1,
    file: "settings.js",
  });
});

test("an exact expect count applies every declared match", () => {
  const patch = patchWith([
    { pattern: /old/g, replace: "new", expect: 2 },
  ]);

  const result = applyReplacementsToText("old\nold\n", patch, "x.js");

  assert.equal(result.text, "new\nnew\n");
  assert.equal(result.changed, true);
  assert.equal(result.hitMismatch, undefined);
});

test("CRLF is preserved when a multiline literal is replaced", () => {
  const patch = patchWith([
    { pattern: "a\r\nb", replace: "c" },
  ]);

  const result = applyReplacementsToText("before\r\na\r\nb\r\nafter\r\n", patch, "x.js");

  assert.equal(result.text, "before\r\nc\r\nafter\r\n");
  assert.equal(result.changed, true);
  assert.equal(/(^|[^\r])\n/.test(result.text), false);
});

test("an unchanged no-op preserves CRLF bytes", () => {
  const source = "a\r\nb\r\n";
  const patch = patchWith([{ pattern: "missing", replace: "new" }]);

  const result = applyReplacementsToText(source, patch, "x.js");

  assert.equal(result.text, source);
  assert.equal(result.changed, false);
});

test("YAML replacements convert JavaScript comments without touching quoted or tagged expressions", () => {
  const source = [
    'quoted: "old // literal"',
    "comment: old // literal",
    "tagged: !!js old // literal",
    "",
  ].join("\n");
  const patch = patchWith([
    {
      pattern: 'quoted: "old // literal"',
      replace: 'quoted: "new // literal"',
    },
    {
      pattern: "comment: old // literal",
      replace: "comment: new // [dsh-purge] converted",
    },
    {
      pattern: "tagged: !!js old // literal",
      replace: "tagged: !!js new // literal",
    },
  ]);

  const result = applyReplacementsToText(source, patch, "agent.cordis.yml");

  assert.equal(result.text, [
    'quoted: "new // literal"',
    "comment: new # [dsh-purge] converted",
    "tagged: !!js new // literal",
    "",
  ].join("\n"));
  assert.equal(result.changed, true);
});

test("dedupeDuplicates collapses legacy repeated suffix insertions", () => {
  const anchor = "child.once(\"close\", () => {";
  const inserted = "\n// [dsh-purge] host exit logged\nlogExit();";
  const patch = patchWith([{ pattern: anchor, replace: anchor + inserted }], {
    markers: ["[dsh-purge] host exit logged"],
    skipIfMarked: true,
    dedupeDuplicates: true,
  });
  const source = `${anchor}${inserted}${inserted}${inserted}\n`;

  const result = applyReplacementsToText(source, patch, "main.js");

  assert.equal(result.text, `${anchor}${inserted}\n`);
  assert.equal(result.changed, true);
  assert.equal(result.hitMismatch, undefined);
  assert.equal(filePatchOutcome(result.text, patch, "main.js"), "applied");

  const again = applyReplacementsToText(result.text, patch, "main.js");
  assert.equal(again.text, result.text);
  assert.equal(again.changed, false);
});

test("dedupeDuplicates collapses prefix insertions and preserves CRLF", () => {
  const anchor = "if (claimSingleInstance()) {\n\tfocus();\n}";
  const inserted = "/* [dsh-purge] desktop exit trace */\ntraceExit();\n";
  const patch = patchWith([{ pattern: anchor, replace: inserted + anchor }], {
    markers: ["[dsh-purge] desktop exit trace"],
    skipIfMarked: true,
    dedupeDuplicates: true,
  });
  const source = `${inserted}${inserted}${inserted}${anchor}\r\n`;
  const expected = `${inserted}${anchor}`.replace(/\n/g, "\r\n") + "\r\n";

  const result = applyReplacementsToText(source, patch, "main.js");

  assert.equal(result.text, expected);
  assert.equal(result.changed, true);
  assert.equal(/(^|[^\r])\n/.test(result.text), false);
});

test("duplicate collapse stays opt-in for patches without dedupeDuplicates", () => {
  const anchor = "anchor();";
  const inserted = "\n// [dsh-purge] kept twice\nkeep();";
  const patch = patchWith([{ pattern: anchor, replace: anchor + inserted }], {
    markers: ["[dsh-purge] kept twice"],
    skipIfMarked: true,
  });

  const result = applyReplacementsToText(`${anchor}${inserted}${inserted}\n`, patch, "x.js");

  assert.equal(result.text, `${anchor}${inserted}${inserted}\n`);
  assert.equal(result.changed, false);
});

test("drift is reported when source and marker are both absent", () => {
  const patch = patchWith([
    { pattern: "old", replace: "new // [dsh-purge] marker" },
  ], { markers: ["[dsh-purge] marker"] });

  assert.equal(filePatchOutcome("unrelated", patch, "x.js"), "drifted");
});

test("a marked replacement is idempotent and settles as applied", () => {
  const patch = patchWith([
    { pattern: "old", replace: "new // [dsh-purge] stable" },
  ], {
    markers: ["[dsh-purge] stable"],
    skipIfMarked: true,
  });
  const source = "old\n";

  assert.equal(filePatchOutcome(source, patch, "x.js"), "pending");
  const first = applyReplacementsToText(source, patch, "x.js");
  assert.equal(first.text, "new // [dsh-purge] stable\n");
  assert.equal(first.changed, true);
  assert.equal(filePatchOutcome(first.text, patch, "x.js"), "applied");

  const second = applyReplacementsToText(first.text, patch, "x.js");
  assert.equal(second.text, first.text);
  assert.equal(second.changed, false);
  assert.equal(second.hitMismatch, undefined);
});

test("settled marker output bypasses regex expect checks", () => {
  const source = "new // [dsh-purge] stable\n";
  const patch = patchWith([
    { pattern: /old/g, replace: "new // [dsh-purge] stable", expect: 1 },
  ], { markers: ["[dsh-purge] stable"] });

  const result = applyReplacementsToText(source, patch, "x.js");

  assert.equal(result.text, source);
  assert.equal(result.changed, false);
  assert.equal(result.hitMismatch, undefined);
});

test("a settled regex replacement does not block a pending sibling", () => {
  const settledOutput = "first // [dsh-purge] mixed settled";
  const source = `${settledOutput}\nsecond-source\n`;
  const patch = patchWith([
    {
      pattern: /first-source/g,
      replace: settledOutput,
      expect: 1,
    },
    {
      pattern: /second-source/g,
      replace: "second // [dsh-purge] mixed pending",
      expect: 1,
    },
  ], { markers: ["[dsh-purge] mixed settled", "[dsh-purge] mixed pending"] });

  const result = applyReplacementsToText(source, patch, "x.js");

  assert.equal(result.hitMismatch, undefined);
  assert.equal(result.changed, true);
  assert.equal(result.text, `${settledOutput}\nsecond // [dsh-purge] mixed pending\n`);
  assert.equal(filePatchOutcome(result.text, patch, "x.js"), "applied");
});

test("a settled literal replacement does not block a pending sibling", () => {
  const settledOutput = "first // [dsh-purge] literal settled";
  const source = `${settledOutput}\nsecond-source\n`;
  const patch = patchWith([
    {
      pattern: "first-source",
      replace: settledOutput,
      expect: 1,
    },
    {
      pattern: "second-source",
      replace: "second // [dsh-purge] literal pending",
      expect: 1,
    },
  ], { markers: ["[dsh-purge] literal settled", "[dsh-purge] literal pending"] });

  const result = applyReplacementsToText(source, patch, "x.js");

  assert.equal(result.hitMismatch, undefined);
  assert.equal(result.changed, true);
  assert.equal(result.text, `${settledOutput}\nsecond // [dsh-purge] literal pending\n`);
  assert.equal(filePatchOutcome(result.text, patch, "x.js"), "applied");
});

test("a settled insertProbe does not block a pending sibling", () => {
  const settledOutput = "first-settled";
  const source = `${settledOutput}\nsecond-source\n`;
  const patch = patchWith([
    {
      pattern: "first-source",
      replace: settledOutput,
      insertProbe: settledOutput,
      expect: 1,
    },
    {
      pattern: "second-source",
      replace: "second-settled",
      expect: 1,
    },
  ], { markers: [settledOutput, "second-settled"] });

  const result = applyReplacementsToText(source, patch, "x.js");

  assert.equal(result.hitMismatch, undefined);
  assert.equal(result.changed, true);
  assert.equal(result.text, `${settledOutput}\nsecond-settled\n`);
});

test("a marker shared by replacement outputs does not settle either sibling", () => {
  const source = "first // [dsh-purge] shared\nsecond-source\n";
  const patch = patchWith([
    {
      pattern: /first-source/g,
      replace: "first // [dsh-purge] shared",
      expect: 1,
    },
    {
      pattern: /second-source/g,
      replace: "second // [dsh-purge] shared",
      expect: 1,
    },
  ], { markers: ["[dsh-purge] shared"] });

  const result = applyReplacementsToText(source, patch, "x.js");

  assert.equal(result.text, source);
  assert.equal(result.changed, false);
  assert.deepEqual(result.hitMismatch, {
    patch_id: 999,
    expected: 1,
    actual: 0,
    file: "x.js",
  });
});

for (const [name, input, expected] of [
  [
    "a write error outranks every non-error result",
    { applied: 1, already: 1, missing: 0, notFound: 1, drifted: 1, lastError: "read_error", keyCount: 2 },
    "read_error",
  ],
  [
    "a strict missing pattern outranks applied and drifted files",
    { applied: 1, already: 0, missing: 0, notFound: 1, drifted: 1, keyCount: 2, strictFiles: true },
    "pattern_not_found",
  ],
  [
    "drift outranks a successfully applied sibling file",
    { applied: 1, already: 0, missing: 0, notFound: 0, drifted: 1, keyCount: 2 },
    "drifted",
  ],
  [
    "an applied sibling outranks already and missing files",
    { applied: 1, already: 1, missing: 1, notFound: 1, keyCount: 3 },
    "applied",
  ],
  [
    "all missing targets report missing_file",
    { applied: 0, already: 0, missing: 2, notFound: 0, keyCount: 2 },
    "missing_file",
  ],
]) {
  test(`per-file rollup: ${name}`, () => {
    assert.equal(rollupPatchStatus(input), expected);
  });
}

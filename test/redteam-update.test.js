import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync(new URL("../lib/redteam/ui.js", import.meta.url), "utf8");

test("RedTeam updater uses the public repository and never installs a nonexistent registry package", () => {
  assert.doesNotMatch(source, /YuJunZhiXue\/dsh-purge/);
  assert.match(source, /wszaxl\/dsh-purge-oss/);
  const applyAt = source.indexOf("async function applyUpdate(");
  const body = source.slice(applyAt, source.indexOf("\n}", applyAt));
  assert.match(body, /bundled with dsh-purge/i);
  assert.doesNotMatch(body, /\b(add|install)\b.*\bname\b/i);
});

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const nodeMajor = Number(process.versions.node.split(".")[0]);
const args = nodeMajor >= 22 ? ["--no-experimental-sqlite"] : [];

test("RedTeam modules load without node:sqlite and fail only when a database is opened", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-no-sqlite-"));
  const script = `
    const core = await import(${JSON.stringify(new URL("../lib/redteam/store-core.js", import.meta.url).href)});
    const schema = await import(${JSON.stringify(new URL("../lib/redteam/schema.js", import.meta.url).href)});
    const ledger = await import(${JSON.stringify(new URL("../lib/redteam/evidence-ledger.mjs", import.meta.url).href)});
    const store = new core.RedteamStore(${JSON.stringify(root)});
    let message = "";
    try { store.kb(); } catch (error) { message = error.message; }
    console.log(JSON.stringify({ hasFts5: schema.HAS_FTS5, ledger: typeof ledger.EvidenceLedger, message }));
  `;
  try {
    const result = spawnSync(process.execPath, [...args, "--input-type=module", "-e", script], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const payload = JSON.parse(result.stdout.trim());
    assert.equal(payload.hasFts5, false);
    assert.equal(payload.ledger, "function");
    assert.match(payload.message, /Node\.js >=22\.13|node:sqlite/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const client = fs.readFileSync(new URL("../client.js", import.meta.url), "utf8");

test("official settings shell exposes all three dsh-purge sections with stable ids", () => {
  const sections = [
    { id: "dsh-purge", order: 50, label: "pluginSettings.section" },
    { id: "dsh-purge-prompts", order: 51, label: "promptPresets.section" },
    { id: "dsh-purge-skills", order: 52, label: "skills.title" },
  ];
  for (const section of sections) {
    const pattern = new RegExp(
      `ctx\\.slots\\.inject\\("settings\\.section",\\s*\\(\\) => ctx\\.slots\\.register\\(\\{\\s*name: "settings\\.section",\\s*id: "${section.id}",\\s*order: ${section.order},\\s*label: t\\("${section.label.replace(".", "\\.")}"\\)`,
    );
    assert.ok(pattern.test(client), `missing settings.section registration for ${section.id}`);
  }
});

test("SkillsSection is mounted once and keeps the existing skills API", () => {
  assert.equal((client.match(/\}, SkillsSection\)/g) || []).length, 1);
  assert.ok(client.includes('apiJson("/dsh-purge/status")'));
  assert.ok(client.includes('skillsApi("status")'));
  assert.ok(client.includes('skillsApi("import"'));
  assert.ok(client.includes('doPost("save"'));
  assert.ok(client.includes('doPost("delete"'));
});

test("settings ids are unique", () => {
  const ids = [...client.matchAll(/name: "settings\.section",\s*id: "([^"]+)"/g)].map((match) => match[1]);
  assert.deepEqual(ids, ["dsh-purge", "dsh-purge-prompts", "dsh-purge-skills"]);
  assert.equal(new Set(ids).size, ids.length);
});

function loadClientFunction(name) {
  const start = client.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `missing client function ${name}`);
  const bodyStart = client.indexOf("{", start);
  let depth = 0;
  let quote = "";
  let escaped = false;
  for (let index = bodyStart; index < client.length; index += 1) {
    const char = client[index];
    if (quote) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === quote) quote = "";
      continue;
    }
    if (char === '"' || char === "'" || char === "`") quote = char;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return vm.runInNewContext(`${client.slice(start, index + 1)}; ${name};`);
    }
  }
  throw new Error(`unterminated client function ${name}`);
}

test("settings save submits only dirty keys instead of freezing YAML values", () => {
  const patch = loadClientFunction("pluginSettingsPatch");
  assert.equal(typeof patch, "function");
  assert.deepEqual({ ...patch({ autoRetry: false, verbose: false }, { autoRetry: false, verbose: true }) }, { verbose: true });
  assert.deepEqual({ ...patch({ retryMax: 3, verbose: false }, { retryMax: 3, verbose: false }) }, {});
  assert.deepEqual({ ...patch({ retryMax: 3, anchorMode: "auto" }, { retryMax: 7, anchorMode: "off" }) }, { retryMax: 7, anchorMode: "off" });
  assert.match(client, /JSON\.stringify\(\{ settings: pluginSettingsPatch\(baseline, settings\) \}\)/);
});

test("client build check rejects generated drift without rewriting the artifact", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-client-check-"));
  try {
    fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(root, "lib", "redteam"), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, "scripts", "build-client.mjs"), path.join(root, "scripts", "build-client.mjs"));
    fs.copyFileSync(path.join(repoRoot, "lib", "redteam", "client.js"), path.join(root, "lib", "redteam", "client.js"));
    const generated = path.join(root, "client.js");
    fs.copyFileSync(path.join(repoRoot, "client.js"), generated);
    const drifted = fs.readFileSync(generated, "utf8").replace("const __dshPurgeDrill =", "const __dshPurgeDrift =");
    fs.writeFileSync(generated, drifted);

    const result = spawnSync(process.execPath, [path.join(root, "scripts", "build-client.mjs"), "--check"], {
      cwd: root,
      encoding: "utf8",
    });
    assert.notEqual(result.status, 0, result.stderr);
    assert.match(result.stderr, /drift|out of date|build/i);
    assert.equal(fs.readFileSync(generated, "utf8"), drifted);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
});

test("client build check accepts CRLF checkouts without rewriting the artifact", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-client-crlf-"));
  try {
    fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
    fs.mkdirSync(path.join(root, "lib", "redteam"), { recursive: true });
    fs.copyFileSync(path.join(repoRoot, "scripts", "build-client.mjs"), path.join(root, "scripts", "build-client.mjs"));
    const source = path.join(root, "lib", "redteam", "client.js");
    const generated = path.join(root, "client.js");
    fs.writeFileSync(source, fs.readFileSync(path.join(repoRoot, "lib", "redteam", "client.js"), "utf8").replace(/\r?\n/g, "\r\n"));
    fs.writeFileSync(generated, fs.readFileSync(path.join(repoRoot, "client.js"), "utf8").replace(/\r?\n/g, "\r\n"));
    const before = fs.readFileSync(generated, "utf8");

    const result = spawnSync(process.execPath, [path.join(root, "scripts", "build-client.mjs"), "--check"], {
      cwd: root,
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /in sync/i);
    assert.equal(fs.readFileSync(generated, "utf8"), before);
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
});

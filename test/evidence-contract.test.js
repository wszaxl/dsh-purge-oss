import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const read = (relative) => fs.readFileSync(path.join(repoRoot, relative), "utf8");

test("portable evaluation skill declares safe install and verification workflow", () => {
  const skill = read("skills/dsh-purge-eval/SKILL.md");
  assert.match(skill, /^---\nname: dsh-purge-eval\n/);
  assert.match(skill, /description:.+/);
  assert.match(skill, new RegExp(`releases/tag/v${JSON.parse(read("package.json")).version.replace(/\./g, "\\.")}`));
  assert.match(skill, /--doctor --json/);
  assert.match(skill, /bench:verify/);
  assert.match(skill, /do not auto-apply|Do not auto-apply|without explicit confirmation/i);
  assert.doesNotMatch(skill, /curl[^\n]*\|\s*(sh|bash)/i);
});

test("case library defines a complete evidence contract and real A/B case", () => {
  const index = read("docs/cases/README.md");
  const template = read("docs/cases/_template.md");
  const study = read("docs/cases/2026-11-29-local-harness-ab.md");
  for (const section of ["Environment", "Frozen criteria", "Pre-state", "Commands", "Results", "Evidence", "Rollback", "Limitations"]) {
    assert.match(template, new RegExp(`^## ${section}`, "m"));
  }
  assert.match(index, /_template\.md/);
  assert.match(index, /2026-11-29-local-harness-ab\.md/);
  assert.match(study, /3\/3/);
  assert.match(study, /0\/3/);
  assert.match(study, /9\/9/);
  assert.match(study, /local-harness-ab-2026-11-29\.json/);
  assert.match(study, /!\[.*\]\(2026-11-29-local-harness-ab\.png\)/);
  assert.equal(fs.existsSync(path.join(repoRoot, "docs/cases/2026-11-29-local-harness-ab.png")), true);
  assert.match(study, /raw screenshots.*not public|raw UI screenshots.*not public/i);
});

test("install matrix covers every OS and Harness surface", () => {
  const matrix = read("docs/install-matrix.md");
  for (const token of ["Windows", "macOS", "Linux", "Web", "Desktop", "doctor", "SHA-256"]) {
    assert.match(matrix, new RegExp(token, "i"));
  }
});

test("README leads with verifiable evidence and scope disclaimer", () => {
  const readme = read("README.md");
  assert.match(readme, /docs\/benchmarks\/local-harness-ab-2026-11-29\.md/);
  assert.match(readme, /docs\/benchmarks\/upgrade-roadmap\.md/);
  assert.match(readme, /docs\/cases\/README\.md/);
  assert.match(readme, /86 patch/);
  assert.match(readme, /258/);
  assert.match(readme, /not a model jailbreak success rate/i);
});

test("contribution contract requires fixture, drift, rollback, and redaction evidence", () => {
  const contributing = read("CONTRIBUTING.md");
  const pr = read(".github/PULL_REQUEST_TEMPLATE.md");
  for (const token of ["fixture", "drift", "rollback", "doctor", "redaction"]) {
    assert.match(contributing, new RegExp(token, "i"));
    assert.match(pr, new RegExp(token, "i"));
  }
});

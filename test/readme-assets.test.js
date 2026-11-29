import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

for (const file of ["README.md", "README.zh-CN.md", "README.ja.md"]) {
  test(`${file} links only to existing local images`, () => {
    const text = fs.readFileSync(path.join(repoRoot, file), "utf8");
    const images = [...text.matchAll(/!\[[^\]]*\]\(([^)]+)\)/g)].map((match) => match[1]);
    assert.ok(images.length > 0, `${file} must contain real preview images`);
    for (const image of images) {
      if (/^(?:https?:|data:)/i.test(image)) continue;
      const target = image.split("#")[0].split("?")[0];
      assert.equal(fs.existsSync(path.resolve(repoRoot, target)), true, `${file} references missing image ${target}`);
    }
  });
}

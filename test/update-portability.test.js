import test from "node:test";
import assert from "node:assert/strict";
import { repositorySlug, updateCopyNames } from "../lib/update.js";

test("updater defaults to the public OSS repository and accepts an explicit fork override", () => {
  const previous = process.env.DSH_PURGE_REPO;
  try {
    delete process.env.DSH_PURGE_REPO;
    assert.equal(repositorySlug(), "wszaxl/dsh-purge-oss");
    process.env.DSH_PURGE_REPO = "https://github.com/example/dsh-purge-fork.git";
    assert.equal(repositorySlug(), "example/dsh-purge-fork");
    process.env.DSH_PURGE_REPO = "example/another-fork";
    assert.equal(repositorySlug(), "example/another-fork");
  } finally {
    if (previous === undefined) delete process.env.DSH_PURGE_REPO;
    else process.env.DSH_PURGE_REPO = previous;
  }
});

test("ZIP overlay includes every distributed runtime and legal directory", () => {
  const names = updateCopyNames();
  for (const required of ["lib", "bin", "docs", "presets", "scripts", "client.js", "cordis.patch.yml", "package.json", "README.md", "README.zh-CN.md", "README.ja.md", "LICENSE", "NOTICE"]) {
    assert.ok(names.includes(required), `missing update copy entry: ${required}`);
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import {
  latestPublishedRelease,
  resolveStableTarget,
  selectLatestPublishedRelease,
} from "../lib/update.js";

test("selectLatestPublishedRelease skips drafts and prereleases and picks the newest published release", () => {
  const rows = [
    { tag_name: "v1.3.0", draft: false, prerelease: false, published_at: "2026-11-28T13:51:04Z" },
    { tag_name: "v1.4.0-rc.1", draft: false, prerelease: true, published_at: "2026-12-02T00:00:00Z" },
    { tag_name: "v9.9.9", draft: true, prerelease: false, published_at: "2026-12-03T00:00:00Z" },
    { tag_name: "nightly", draft: false, prerelease: false, published_at: "2026-12-04T00:00:00Z" },
    { tag_name: "v1.3.1", draft: false, prerelease: false, published_at: "2026-11-29T03:08:25Z" },
  ];
  assert.equal(selectLatestPublishedRelease(rows)?.tag_name, "v1.3.1");
  assert.equal(selectLatestPublishedRelease([]), null);
  assert.equal(selectLatestPublishedRelease(null), null);
});

test("latestPublishedRelease resolves the release tag to an immutable commit", async () => {
  const calls = [];
  const fakeFetchJson = async (url) => {
    calls.push(url);
    if (url.includes("/releases?")) {
      return [
        { tag_name: "v1.3.1", draft: false, prerelease: false, published_at: "2026-11-29T03:08:25Z" },
      ];
    }
    if (url.includes("/commits/v1.3.1")) return { sha: "0123456789abcdef0123456789abcdef01234567" };
    throw new Error(`unexpected url: ${url}`);
  };
  const release = await latestPublishedRelease(fakeFetchJson);
  assert.deepEqual(release, {
    tag: "v1.3.1",
    sha: "0123456789abcdef0123456789abcdef01234567",
    publishedAt: "2026-11-29T03:08:25Z",
  });
  assert.equal(calls.length, 2);
  assert.ok(calls[0].includes("/repos/wszaxl/dsh-purge-oss/releases?"));
});

test("resolveStableTarget pins the release commit and falls back to master only when no release exists", async () => {
  const release = await resolveStableTarget({
    fetchJsonImpl: async (url) => {
      if (url.includes("/releases?")) {
        return [{ tag_name: "v1.3.1", draft: false, prerelease: false, published_at: "2026-11-29T03:08:25Z" }];
      }
      return { sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa" };
    },
  });
  assert.deepEqual(release, {
    ref: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    sha: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    tag: "v1.3.1",
    release: true,
  });

  const fallback = await resolveStableTarget({
    fetchJsonImpl: async () => [],
    headShaImpl: async (ref) => { assert.equal(ref, "master"); return "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"; },
  });
  assert.deepEqual(fallback, {
    ref: "master",
    sha: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    tag: "",
    release: false,
  });
});

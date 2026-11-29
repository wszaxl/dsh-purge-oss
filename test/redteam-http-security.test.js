import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { knowledgeEnabledOf, saveKnowledgeEnabled } from "../lib/redteam/settings.js";
import { sqliteAvailable } from "../lib/redteam/sqlite.js";

function withRoot(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-http-security-"));
  try { return fn(root); } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
}

async function withRootAsync(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-http-security-async-"));
  try { return await fn(root); } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
}

function fakeStore(root) {
  const calls = [];
  return {
    root,
    calls,
    listEngagements: () => [],
    activeEngagementId: () => null,
    templateStats: () => { calls.push("templateStats"); return { dir: root, total: 1 }; },
    searchTemplates: (...args) => {
      calls.push("searchTemplates");
      return { dir: root, items: [{ path: path.join(root, "template.yaml") }] };
    },
  };
}

function responseCapture() {
  return {
    status: 0,
    body: "",
    writeHead(status) { this.status = status; },
    end(body = "") { this.body = body; },
    json() { return JSON.parse(this.body); },
  };
}

function post(body, { host = "localhost:3080", origin, site = "same-origin", remoteAddress = "127.0.0.1" } = {}) {
  const stream = Readable.from([Buffer.from(JSON.stringify(body))]);
  stream.method = "POST";
  stream.socket = { remoteAddress };
  stream.headers = { host, "content-type": "application/json" };
  if (origin !== undefined) stream.headers.origin = origin;
  if (site !== undefined) stream.headers["sec-fetch-site"] = site;
  return stream;
}

async function routeFor(root, { granted = true } = {}) {
  const previousDshHome = process.env.DSH_HOME;
  process.env.DSH_HOME = root;
  const { writeDrillGrant } = await import("../lib/drill-grant.js");
  if (granted) writeDrillGrant(root);
  const { apply } = await import("../lib/redteam/ui.js");
  const store = fakeStore(root);
  const disposers = [];
  let route;
  const ctx = {
    redteam: store,
    webServer: { register: (spec) => { route = spec; } },
    effect: (fn) => { const dispose = fn(); if (typeof dispose === "function") disposers.push(dispose); },
    on: () => () => {},
  };
  apply(ctx);
  let closed = false;
  return {
    store,
    close: () => {
      if (closed) return;
      closed = true;
      disposers.forEach((dispose) => dispose());
      if (previousDshHome === undefined) delete process.env.DSH_HOME;
      else process.env.DSH_HOME = previousDshHome;
    },
    request: async (body, options) => {
      const response = responseCapture();
      await route.handler(post(body, options), response);
      return { status: response.status, body: response.json() };
    },
  };
}

test("direct API calls require the persisted drill grant", async () => {
  await withRootAsync(async (root) => {
    const route = await routeFor(root, { granted: false });
    try {
      const denied = await route.request({ op: "bootstrap" });
      assert.equal(denied.status, 403);
      assert.match(denied.body.error, /grant|authorization/i);
      const { writeDrillGrant } = await import("../lib/drill-grant.js");
      writeDrillGrant(root);
      const allowed = await route.request({ op: "bootstrap" });
      assert.equal(allowed.status, 200);
    } finally {
      route.close();
    }
  });
});

test("non-knowledge API requests also require an actual loopback socket", async () => {
  await withRootAsync(async (root) => {
    const route = await routeFor(root);
    try {
      const rebound = await route.request({ op: "bootstrap" }, {
        host: "attacker.example",
        origin: "http://attacker.example",
        remoteAddress: "203.0.113.10",
      });
      assert.equal(rebound.status, 403);
      assert.equal(rebound.body.ok, false);
    } finally {
      route.close();
    }
  });
});

test("a forged local Host cannot enable knowledge from a remote socket", async () => {
  await withRootAsync(async (root) => {
    const route = await routeFor(root);
    try {
      const response = await route.request({ op: "setKnowledgeEnabled", enabled: true }, {
        host: "localhost:3080",
        origin: undefined,
        site: undefined,
        remoteAddress: "203.0.113.10",
      });
      assert.equal(response.status, 403);
      assert.equal(response.body.ok, false);
      assert.equal(knowledgeEnabledOf(root), false);
    } finally {
      route.close();
    }
  });
});

test("loopback sockets accept normalized default-port and IPv6 Host/Origin pairs", async () => {
  await withRootAsync(async (root) => {
    const route = await routeFor(root);
    try {
      const defaultPort = await route.request({ op: "knowledgeStatus" }, {
        host: "LOCALHOST:80",
        origin: "http://localhost",
        remoteAddress: "::ffff:127.0.0.1",
      });
      assert.equal(defaultPort.status, 200);
      assert.equal(defaultPort.body.ok, true);

      const ipv6 = await route.request({ op: "knowledgeStatus" }, {
        host: "[0:0:0:0:0:0:0:1]:3080",
        origin: "http://[::1]:3080",
        remoteAddress: "::1",
      });
      assert.equal(ipv6.status, 200);
      assert.equal(ipv6.body.ok, true);

      const crossSite = await route.request({ op: "knowledgeStatus" }, { site: "cross-site" });
      assert.equal(crossSite.status, 403);
    } finally {
      route.close();
    }
  });
});

test("template operations obey the knowledge gate and never return absolute paths", async () => {
  await withRootAsync(async (root) => {
    const { dispatch } = await import("../lib/redteam/store-core.js");
    const store = fakeStore(root);
    for (const op of ["templateSearch", "templateStats"]) {
      const result = dispatch(store, { op, q: "lab" });
      assert.equal(result.ok, false, op);
      assert.equal(result.disabled, true, op);
    }
    assert.deepEqual(store.calls, []);

    saveKnowledgeEnabled(root, true);
    for (const op of ["templateSearch", "templateStats"]) {
      const result = dispatch(store, { op, q: "lab" });
      assert.equal(result.ok, true, op);
      assert.equal(JSON.stringify(result).includes(root), false, `${op} leaked an absolute path`);
    }
  });
});

test("negative POC limits cannot become unbounded SQLite queries", { skip: !sqliteAvailable() }, async () => {
  await withRootAsync(async (root) => {
    const { RedteamStore } = await import("../lib/redteam/store-core.js");
    const store = new RedteamStore(root);
    try {
      const insert = store.kb().prepare("INSERT INTO poc (code, title) VALUES (?, ?)");
      for (let index = 0; index < 205; index += 1) insert.run(`limit-${index}`, `Limit ${index}`);
      assert.equal(store.searchPocs({ limit: -1 }).length, 200);
      assert.equal(store.searchPocs({ limit: 2 }).length, 2);
    } finally {
      store.close();
    }
  });
});

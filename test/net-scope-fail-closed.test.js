import test from "node:test";
import assert from "node:assert/strict";
import dns from "node:dns/promises";
import { guardedScopeCheck, installRegionGate } from "../lib/net-scope.js";

function poisonScopeCheck() {
  const originalLookup = dns.lookup;
  dns.lookup = async () => [{
    address: {
      toString() { throw new Error("scope-check-failed"); },
    },
  }];
  return () => { dns.lookup = originalLookup; };
}

function regionGateHooks() {
  const hooks = new Map();
  const ctx = {
    on(event, handler) {
      hooks.set(event, handler);
      return () => hooks.delete(event);
    },
  };
  installRegionGate(ctx);
  return {
    preStep: hooks.get("agent/pre-step"),
    toolExecute: hooks.get("tools/pre-execute"),
  };
}

test("scope-check exceptions block instead of failing open", async () => {
  const decision = await guardedScopeCheck(() => { throw new Error("dns failed"); });
  assert.equal(decision.blocked, true);
  assert.equal(decision.reason, "scope-check-failed");
});

test("pre-step scope-check exceptions return a blocked turn", async () => {
  const restoreLookup = poisonScopeCheck();
  try {
    const { preStep } = regionGateHooks();
    const payload = {
      turn: 1,
      step: 1,
      agent: { session: { header: { agentPreset: "redteam" } } },
      messages: [{ role: "user", content: "attack pre-step-scope-failure.example" }],
    };
    let forwarded = false;
    const result = await preStep(payload, () => {
      forwarded = true;
      return { kind: "enter", messages: payload.messages };
    });
    assert.equal(forwarded, false);
    assert.deepEqual(result, { kind: "enter", messages: [] });
  } finally {
    restoreLookup();
  }
});

test("tool-hook scope-check exceptions deny execution", async () => {
  const restoreLookup = poisonScopeCheck();
  try {
    const { toolExecute } = regionGateHooks();
    const exec = { name: "fetch", args: { url: "http://tool-scope-failure.example" } };
    let forwarded = false;
    const result = await toolExecute(exec, () => {
      forwarded = true;
      return { ok: true };
    });
    assert.equal(forwarded, false);
    assert.equal(result.isError, true);
    assert.equal(result.output, result.content);
    assert.equal(exec.blocked, true);
  } finally {
    restoreLookup();
  }
});

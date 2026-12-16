import test from "node:test";
import assert from "node:assert/strict";
import {
  injectionDecision,
  normalizeInjectionLayers,
  normalizeInjectionList,
} from "../lib/injection-policy.js";

test("injection defaults allow every layer and preserve existing behavior", () => {
  assert.deepEqual(injectionDecision({}, { presetId: "standard", sessionId: "s-1" }), {
    allowed: true,
    reason: "",
    layers: { main: true, boost: true, protocol: true },
  });
  assert.deepEqual(normalizeInjectionLayers(undefined), { main: true, boost: true, protocol: true });
  assert.deepEqual(normalizeInjectionLayers({ main: false, protocol: "off", boost: "yes" }), {
    main: false,
    boost: true,
    protocol: false,
  });
});

test("preset exclusions match trimmed case-insensitive IDs and fail closed on unknown presets", () => {
  assert.equal(injectionDecision({ excludePresets: [" RolePlay ", "minimal"] }, { presetId: "roleplay" }).reason, "preset");
  assert.equal(injectionDecision({ excludePresets: ["roleplay"] }, { presetId: "roleplay-extra" }).allowed, true);
  const unknown = injectionDecision({ excludePresets: ["roleplay"] }, { presetId: "" });
  assert.equal(unknown.allowed, false);
  assert.equal(unknown.reason, "unknown-preset");
  assert.deepEqual(unknown.layers, { main: false, boost: false, protocol: false });
  assert.equal(injectionDecision({ excludePresets: ["roleplay"] }, { presetId: "standard" }).allowed, true);
});

test("session exclusions are exact and override layer settings", () => {
  const excluded = injectionDecision({
    excludeSessions: ["S-ABC", "other"],
    layers: { main: true, boost: true, protocol: true },
  }, { presetId: "standard", sessionId: "S-ABC" });
  assert.equal(excluded.allowed, false);
  assert.equal(excluded.reason, "session");
  assert.deepEqual(excluded.layers, { main: false, boost: false, protocol: false });
  assert.equal(injectionDecision({ excludeSessions: ["S-ABC"] }, { sessionId: "s-abc" }).allowed, true);
  assert.equal(injectionDecision({ excludeSessions: ["S-ABC"] }, { sessionId: "" }).allowed, true);
});

test("layers disable only the selected injection layer and disabled config wins", () => {
  const partial = injectionDecision({ layers: { main: false, protocol: false } }, { presetId: "standard" });
  assert.equal(partial.allowed, true);
  assert.deepEqual(partial.layers, { main: false, boost: true, protocol: false });
  const disabled = injectionDecision({ enabled: false, excludePresets: [] }, { presetId: "standard" });
  assert.equal(disabled.allowed, false);
  assert.equal(disabled.reason, "disabled");
  assert.deepEqual(disabled.layers, { main: false, boost: false, protocol: false });
});

test("list normalization accepts YAML arrays and comma/newline strings without duplicates", () => {
  assert.deepEqual(normalizeInjectionList([" RolePlay ", "", "minimal", "roleplay"]), ["roleplay", "minimal"]);
  assert.deepEqual(normalizeInjectionList("roleplay, minimal\nroleplay"), ["roleplay", "minimal"]);
  assert.deepEqual(normalizeInjectionList(null), []);
});

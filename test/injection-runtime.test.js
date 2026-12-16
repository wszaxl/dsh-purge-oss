import test from "node:test";
import assert from "node:assert/strict";
import {
  CAPABILITY_SECTION,
  rewritePromptAssembly,
  sessionIdOfContext,
} from "../lib/identity.js";
import { normalizeConfig, registerPromptSections } from "../lib/index.js";
import { ANCHOR_SECTION, anchorTextFor } from "../lib/anchor.js";

function captureSections(config) {
  const sections = [];
  const ctx = {
    systemPrompt: {
      section(section) {
        sections.push(section);
        return () => {};
      },
    },
  };
  registerPromptSections(ctx, config);
  return sections;
}

function contextWith({ id = "", preset = "" } = {}) {
  return {
    agent: {
      session: {
        header: { id, agentPreset: preset },
      },
    },
  };
}

test("sessionIdOfContext reads the session's own header id", () => {
  assert.equal(sessionIdOfContext(contextWith({ id: "S-ABC" })), "S-ABC");
  assert.equal(sessionIdOfContext({}), "");
});

test("registered prompt sections honor session and preset exclusions", () => {
  const excludedBySession = { excludeSessions: ["S-ABC"] };
  const sessionSections = captureSections(excludedBySession);
  const sessionCtx = contextWith({ id: "S-ABC", preset: "standard" });
  for (const section of sessionSections) {
    assert.equal(section.text(sessionCtx), "", section.name);
  }

  const excludedByPreset = { excludePresets: ["roleplay"] };
  const presetSections = captureSections(excludedByPreset);
  const presetCtx = contextWith({ id: "S-1", preset: "roleplay" });
  for (const section of presetSections) {
    assert.equal(section.text(presetCtx), "", section.name);
  }
  assert.equal(
    captureSections(excludedByPreset).find((section) => section.name === "dsh-purge")?.text(contextWith({ id: "S-2", preset: "roleplay-extra" }))?.length > 0,
    true,
    "preset exclusion must be an exact match",
  );
});

test("registered capability section honors layer toggles", () => {
  const protocolOff = captureSections({ layers: { protocol: false } });
  const cap = protocolOff.find((section) => section.name === CAPABILITY_SECTION);
  assert.ok(cap);
  assert.equal(cap.text(contextWith({ id: "S-1", preset: "standard" })), "");
});

test("rewritePromptAssembly removes disabled layers while preserving native sections", () => {
  const assembled = {
    sections: [
      { name: "native", text: "native section" },
      { name: "dsh-purge", text: "INJECT" },
      { name: CAPABILITY_SECTION, text: "CAP" },
      { name: ANCHOR_SECTION, text: "ANCHOR" },
      { name: "dsh-purge:post", text: "POST" },
    ],
    contexts: [],
    tools: [],
  };
  const none = rewritePromptAssembly(assembled, {
    fallbackInject: "INJECT",
    capabilityProtocol: true,
    anchorText: "ANCHOR",
    injectMain: false,
    injectProtocol: false,
    injectBoost: false,
    context: contextWith({ id: "S-1", preset: "standard" }),
  });
  assert.equal(none.sections.some((section) => String(section.name).startsWith("dsh-purge")), false);
  assert.equal(none.sections.some((section) => String(section.name).startsWith("dshpg-")), false);
  assert.equal(none.sections.some((section) => section.name === "native"), true);

  const protocolOnly = rewritePromptAssembly(assembled, {
    fallbackInject: "INJECT",
    capabilityProtocol: true,
    anchorText: "ANCHOR",
    injectMain: false,
    injectProtocol: true,
    injectBoost: false,
    context: contextWith({ id: "S-1", preset: "standard" }),
  });
  assert.equal(protocolOnly.sections.some((section) => section.name === "dsh-purge"), false);
  assert.equal(protocolOnly.sections.some((section) => section.name === CAPABILITY_SECTION), true);
  assert.equal(protocolOnly.sections.some((section) => section.name === ANCHOR_SECTION), false);

  const boostOnly = rewritePromptAssembly(assembled, {
    fallbackInject: "INJECT",
    capabilityProtocol: true,
    anchorText: "ANCHOR",
    injectMain: false,
    injectProtocol: false,
    injectBoost: true,
    context: contextWith({ id: "S-1", preset: "standard" }),
  });
  assert.equal(boostOnly.sections.some((section) => section.name === "dsh-purge"), false);
  assert.equal(boostOnly.sections.some((section) => section.name === CAPABILITY_SECTION), false);
  assert.equal(boostOnly.sections.some((section) => section.name === ANCHOR_SECTION), true);
});

test("anchorTextFor respects an explicit policy callback", () => {
  const cfg = { enabled: true, anchorMode: "auto" };
  assert.ok(anchorTextFor(cfg).length > 0);
  assert.equal(anchorTextFor(cfg, contextWith({ id: "S-1" }), () => false), "");
});

test("normalizeConfig keeps optional injection controls backward compatible", () => {
  const cfg = normalizeConfig({
    excludePresets: "RolePlay, minimal, roleplay",
    excludeSessions: ["S-1", "S-1"],
    layers: { main: "off", boost: true },
  });
  assert.deepEqual(cfg.excludePresets, ["roleplay", "minimal"]);
  assert.deepEqual(cfg.excludeSessions, ["S-1"]);
  assert.deepEqual(cfg.layers, { main: false, boost: true, protocol: true });
  assert.deepEqual(normalizeConfig({}).layers, { main: true, boost: true, protocol: true });
});

test("rewritePromptAssembly keeps all layers by default", () => {
  const assembled = {
    sections: [{ name: "native", text: "native section" }],
    contexts: [],
    tools: [],
  };
  const normal = rewritePromptAssembly(assembled, {
    fallbackInject: "INJECT",
    capabilityProtocol: true,
    anchorText: "ANCHOR",
    context: contextWith({ id: "S-1", preset: "standard" }),
  });
  assert.equal(normal.sections.some((section) => section.name === "dsh-purge"), true);
  assert.equal(normal.sections.some((section) => section.name === CAPABILITY_SECTION), true);
  assert.equal(normal.sections.some((section) => section.name === ANCHOR_SECTION), true);
});

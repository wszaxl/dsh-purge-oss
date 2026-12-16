const LAYER_KEYS = ["main", "boost", "protocol"];

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeToken(value) {
  return String(value ?? "").trim().toLowerCase();
}

function normalizeBool(value, fallback = true) {
  if (value === undefined || value === null) return fallback;
  if (typeof value === "boolean") return value;
  if (typeof value === "string") {
    const text = value.trim().toLowerCase();
    if (["false", "0", "no", "off"].includes(text)) return false;
    if (["true", "1", "yes", "on"].includes(text)) return true;
  }
  return fallback;
}

function listValues(value) {
  return Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[,\r\n]+/)
      : [];
}

export function normalizeInjectionSessions(value) {
  const out = [];
  const seen = new Set();
  for (const item of listValues(value)) {
    const token = String(item ?? "").trim();
    if (!token || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

export function normalizeInjectionList(value) {
  const out = [];
  const seen = new Set();
  for (const item of listValues(value)) {
    const token = normalizeToken(item);
    if (!token || seen.has(token)) continue;
    seen.add(token);
    out.push(token);
  }
  return out;
}

export function normalizeInjectionLayers(value) {
  const source = isRecord(value) ? value : {};
  const layers = {};
  for (const key of LAYER_KEYS) {
    layers[key] = normalizeBool(source[key], true);
  }
  return layers;
}

export function injectionDecision(config = {}, ids = {}) {
  const layers = normalizeInjectionLayers(config?.layers);
  if (config?.enabled === false) {
    return {
      allowed: false,
      reason: "disabled",
      layers: { main: false, boost: false, protocol: false },
    };
  }
  const excludedSessions = normalizeInjectionSessions(config?.excludeSessions);
  const excludedPresets = normalizeInjectionList(config?.excludePresets);
  const sessionId = String(ids?.sessionId ?? "").trim();
  const presetId = normalizeToken(ids?.presetId);
  if (sessionId && excludedSessions.includes(sessionId)) {
    return {
      allowed: false,
      reason: "session",
      layers: { main: false, boost: false, protocol: false },
    };
  }
  if (excludedPresets.length) {
    if (!presetId) {
      return {
        allowed: false,
        reason: "unknown-preset",
        layers: { main: false, boost: false, protocol: false },
      };
    }
    if (excludedPresets.includes(presetId)) {
      return {
        allowed: false,
        reason: "preset",
        layers: { main: false, boost: false, protocol: false },
      };
    }
  }
  const allowed = LAYER_KEYS.some((key) => layers[key]);
  return { allowed, reason: allowed ? "" : "layers", layers };
}

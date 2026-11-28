import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import * as core from "./core.js";
import { listProfileDirs, profileHasPurgeBodyInsert } from "./profile-insert.js";
import { readRestartJournal } from "./restart-journal.js";

function hostId(surface, aiBase) {
  if (!aiBase) return "missing";
  const identity = `${surface}\n${path.normalize(aiBase).replace(/\\/g, "/").toLowerCase()}`;
  return `host-${createHash("sha256").update(identity).digest("hex").slice(0, 16)}`;
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function profileCheck(dshHome) {
  const dirs = listProfileDirs(dshHome);
  if (dirs.length === 0) {
    return { name: "profile", status: "skip", detail: "no profiles found" };
  }

  const installed = [];
  const missingPurge = [];
  const missingBody = [];
  const missingBundle = [];
  for (const dir of dirs) {
    const name = path.basename(dir);
    const pkg = readJson(path.join(dir, "package.json"));
    const bundles = pkg?.dsh?.profile?.bundles;
    const ownsPurge = (Array.isArray(bundles) && bundles.includes("dsh-purge"))
      || fs.existsSync(path.join(dir, "node_modules", "dsh-purge", "package.json"));
    if (!ownsPurge) {
      missingPurge.push(name);
      continue;
    }
    installed.push(name);
    if (!Array.isArray(bundles) || !bundles.includes("dsh-purge")) missingBundle.push(name);
    let patchText = "";
    try {
      patchText = fs.readFileSync(path.join(dir, "cordis.patch.yml"), "utf8");
    } catch {
      // A missing body is reported below; diagnostics never repairs it.
    }
    if (!profileHasPurgeBodyInsert(patchText)) missingBody.push(name);
  }

  if (missingPurge.length || missingBody.length || missingBundle.length) {
    const problems = [];
    if (missingPurge.length) {
      problems.push(`dsh-purge missing in ${missingPurge.length}/${dirs.length} profile(s): ${missingPurge.join(", ")}`);
    }
    if (missingBody.length) problems.push(`missing body insert: ${missingBody.join(", ")}`);
    if (missingBundle.length) problems.push(`missing bundle: ${missingBundle.join(", ")}`);
    return { name: "profile", status: "warn", detail: problems.join("; ") };
  }
  return {
    name: "profile",
    status: "pass",
    detail: `${installed.length} profile(s) registered`,
  };
}

function sameLocation(left, right) {
  const normalize = (value) => path.normalize(String(value || "")).replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  return normalize(left) === normalize(right);
}

function shimCheck(state, eligible = true) {
  if (!eligible) {
    return { name: "shim", status: "skip", detail: "dshHome override differs from gathered state" };
  }
  if (!state.shim_dir) {
    return { name: "shim", status: "skip", detail: "shim directory not found" };
  }
  const statuses = {
    "dsh.cmd": state.shim_cmd,
    "dsh.ps1": state.shim_ps1,
    dsh: state.shim_bin,
  };
  const values = Object.values(statuses);
  const ok = values.includes("patched")
    && !values.includes("original")
    && !values.includes("binary");
  return {
    name: "shim",
    status: ok ? "pass" : "warn",
    detail: Object.entries(statuses).map(([name, status]) => `${name}=${status}`).join(", "),
  };
}

function hooksCheck(state, eligible = true) {
  if (!eligible) {
    return { name: "hooks-deny", status: "skip", detail: "dshHome override differs from gathered state" };
  }
  return {
    name: "hooks-deny",
    status: state.hooks_deny_bypass ? "pass" : "warn",
    detail: state.hooks_deny_bypass ? "bypass enabled" : "bypass disabled",
  };
}

function overrideCheck(state, eligible = true) {
  if (!eligible) {
    return { name: "override", status: "skip", detail: "dshHome override differs from gathered state" };
  }
  if (!state.dsh_home) {
    return { name: "override", status: "skip", detail: "dshHome not found" };
  }
  const status = state.override_status || "unknown";
  return {
    name: "override",
    status: status === "missing" ? "warn" : status === "unknown" ? "warn" : "pass",
    detail: `override ${status}`,
  };
}

function restartCheck(dshHome) {
  if (!dshHome) return { name: "restart", status: "skip", detail: "dshHome not found" };
  let view;
  try {
    view = readRestartJournal(dshHome);
  } catch {
    return { name: "restart", status: "warn", detail: "restart journal unreadable" };
  }
  if (view.corrupt) return { name: "restart", status: "warn", detail: "restart journal is corrupt" };
  const latest = view.latest;
  if (!latest) return { name: "restart", status: "skip", detail: "no restart recorded" };
  if (latest.state === "booted") {
    return {
      name: "restart",
      status: "pass",
      detail: `last restart booted in ${Number(latest.bootDurationMs) || 0}ms`,
    };
  }
  if (latest.state === "pending") return { name: "restart", status: "skip", detail: "restart pending" };
  return { name: "restart", status: "warn", detail: `last restart ${latest.state}` };
}

function tallyPatches(patches) {
  const tally = {
    total: patches.length,
    applicable: 0,
    applied: 0,
    pending: 0,
    drifted: 0,
    skipped: 0,
    notApplicable: 0,
    failed: 0,
  };
  for (const patch of patches) {
    const status = patch.status;
    if (status === "na") tally.notApplicable += 1;
    else tally.applicable += 1;
    if (status === "applied" || status === "already") tally.applied += 1;
    if (status === "pending") tally.pending += 1;
    if (status === "drifted") tally.drifted += 1;
    if (["skipped", "missing_file", "off"].includes(status)) tally.skipped += 1;
    if (["failed", "unmatched", "pattern_not_found"].includes(status)
      || (typeof status === "string" && /(?:^|_)(?:error|mismatch)(?::|$)/.test(status))) {
      tally.failed += 1;
    }
  }
  return tally;
}

/** Collect a read-only, point-in-time view of the host and purge installation. */
export async function collectDiagnostics(options = {}) {
  const state = await core.gatherState();
  const explicitAiBase = options.aiBase !== undefined;
  const requestedSurface = options.surface === undefined ? "" : String(options.surface || "");
  const dshHome = options.dshHome === undefined ? (state.dsh_home || "") : (options.dshHome || "");

  let discovered = [];
  try {
    discovered = core.enumeratePatchAiBases();
  } catch {
    // Host discovery is advisory; an explicitly selected host still works.
  }
  if (explicitAiBase && options.aiBase) discovered.push(options.aiBase);
  const seen = new Set();
  const discoveredAiBases = discovered.filter((entry) => {
    if (!entry) return false;
    const key = path.normalize(entry).replace(/\\/g, "/").toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });

  // 显式传空 = 不选宿主；未传 = 自动。CLI 不在 Electron 里时 gatherState 的 surface
  // 只能是进程猜测，真正装在哪一棵宿主树要看选中的 aiBase 所在分区。
  let aiBase = explicitAiBase ? String(options.aiBase || "") : (state.ai_base || "");
  if (!aiBase) aiBase = discoveredAiBases[0] || "";
  const zone = aiBase ? core.pathZone(aiBase) : "missing";
  const stateSurface = state.surface || "web";
  const surface = requestedSurface || (zone === "desktop-install" ? "desktop" : stateSurface);
  const gatheredStateMatchesHome = sameLocation(dshHome, state.dsh_home);
  const compat = aiBase
    ? core.hostCompat(aiBase)
    : { known: false, ok: null, host: "", target: core.hostCompat("").target };

  const status = aiBase ? await core.patchStatus(aiBase, core.ALL_PATCHES, {
    surface,
    dshHome,
  }) : {};
  const patches = aiBase ? core.ALL_PATCHES.map((patch) => ({
    id: patch.id,
    name: patch.name,
    layer: patch.layer,
    status: status[patch.id] || "unknown",
    optional: patch.optional === true,
  })) : [];
  const patchTally = tallyPatches(patches);
  const asarStillSealed = core.desktopAsarStillSealed({
    surface,
    execPath: state.desktop_exe || undefined,
  });

  const checks = [
    {
      name: "host",
      status: aiBase ? "pass" : "fail",
      detail: aiBase ? `${discoveredAiBases.length} host(s) discovered` : "host not found",
    },
    {
      name: "compatibility",
      status: !aiBase || !compat.known ? "skip" : compat.ok ? "pass" : "fail",
      detail: !aiBase
        ? "host not found"
        : !compat.known
          ? "host version unknown"
          : compat.ok
            ? `${compat.host} is supported`
            : `${compat.host} is unsupported; target ${compat.target}`,
    },
    {
      name: "patches",
      status: !aiBase ? "skip" : patchTally.pending || patchTally.drifted || patchTally.failed ? "fail" : "pass",
      detail: !aiBase
        ? "host not found"
        : `${patchTally.applied} applied, ${patchTally.pending} pending, ${patchTally.drifted} drifted, ${patchTally.failed} failed`,
    },
    profileCheck(dshHome),
    shimCheck(state, gatheredStateMatchesHome),
    overrideCheck(state, gatheredStateMatchesHome),
    {
      name: "desktop-asar",
      status: surface === "desktop" ? (asarStillSealed ? "fail" : "pass") : "skip",
      detail: surface === "desktop"
        ? (asarStillSealed ? "app.asar is still sealed" : "app.asar is not sealed")
        : "not a desktop surface",
    },
    hooksCheck(state, gatheredStateMatchesHome),
    restartCheck(dshHome),
  ];
  const checkTally = { pass: 0, warn: 0, fail: 0, skip: 0 };
  for (const check of checks) checkTally[check.status] += 1;
  const summaryStatus = checkTally.fail && !aiBase
    ? "critical"
    : checkTally.fail || checkTally.warn
      ? "degraded"
      : "healthy";

  return {
    schemaVersion: 1,
    scope: "selected-host",
    createdAt: new Date().toISOString(),
    host: {
      id: hostId(surface, aiBase),
      surface,
      aiBase,
      dshHome,
      discoveredAiBases,
      version: compat.host || "",
      target: compat.target || "",
      compatibilityKnown: compat.known === true,
      supported: compat.ok !== false,
      desktopExecutable: state.desktop_exe || "",
      desktopInstall: state.desktop_install || "",
      shimDir: state.shim_dir || "",
      desktopRuntimes: state.desktop_runtimes || [],
      overridePath: gatheredStateMatchesHome ? (state.override_path || "") : "",
      overrideStatus: gatheredStateMatchesHome ? (state.override_status || "") : "skip",
      hasBackup: state.has_backup === true,
      asarStillSealed,
    },
    checks,
    patches,
    summary: {
      scope: "selected-host",
      status: summaryStatus,
      checks: checkTally,
      patches: patchTally,
      hosts: { found: discoveredAiBases.length },
    },
  };
}

const SENSITIVE_KEY = /(?:token|secret|password|passwd|credential|authorization|apikey|accesskey|privatekey|cookie|session|environment|env)/i;
const ABSOLUTE_PATH_PATTERN = /(?:[a-z]:[\\/]|\\\\|(?<![/:\\A-Za-z0-9])\/\/[^/\\\s]+[\\/]|(?<![/:\\A-Za-z0-9])\/(?:home|users|root|etc|var|opt|usr|tmp|mnt|media|srv|proc|sys|dev|private|system|library|applications|volumes|bin|sbin|lib|lib32|lib64|run|boot|snap)(?:\/|$))/i;

function normalizePropertyName(key) {
  return String(key || "").replace(/[^a-z0-9]/gi, "").toLowerCase();
}

function isSensitiveKey(key) {
  return SENSITIVE_KEY.test(normalizePropertyName(key));
}
const COMMON_ENV_VALUES = new Set([
  "web", "desktop", "gui", "tui", "true", "false", "null", "undefined",
  "development", "production", "test", "http", "https", "path", "home",
]);

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function diagnosticsRoots(bundle) {
  const host = bundle?.host || {};
  const roots = new Set([
    host.dshHome,
    host.aiBase,
    host.shimDir,
    host.desktopInstall,
    host.desktopExecutable,
    process.env.DSH_HOME,
    os.homedir(),
    process.env.HOME,
    process.env.USERPROFILE,
    process.env.APPDATA,
    process.env.LOCALAPPDATA,
  ]);
  for (const root of [...roots]) {
    if (!root) continue;
    const windowsUser = String(root).match(/^(.*?[\\/]Users[\\/][^\\/]+)/i);
    const posixUser = String(root).match(/^(\/(?:Users|home)\/[^/]+)/);
    if (windowsUser) roots.add(windowsUser[1]);
    if (posixUser) roots.add(posixUser[1]);
  }
  return [...roots]
    .map((root) => String(root).replace(/[\\/]+$/, ""))
    .filter((root) => root && root !== "." && !/^[a-z]:$/i.test(root))
    .sort((a, b) => b.length - a.length);
}

function replaceRoots(text, roots) {
  let out = text;
  for (const root of roots) {
    const variants = new Set([root, root.replace(/\\/g, "/"), root.replace(/\//g, "\\")]);
    for (const variant of variants) {
      if (!variant) continue;
      // Consume descendants as one unit too; stopping at the root leaks path segments
      // when a directory name contains spaces or the final component has no extension.
      const pattern = new RegExp(`${escapeRegExp(variant)}(?=$|[\\\\/"'])(?:[\\\\/][^\\r\\n"<>|]*)?`, "gi");
      out = out.replace(pattern, "<DSH_HOME>");
    }
  }
  return out;
}

function environmentSecrets() {
  const values = new Set();
  for (const [key, value] of Object.entries(process.env)) {
    if (!value) continue;
    const sensitive = isSensitiveKey(key);
    if (sensitive || (value.length >= 4 && !COMMON_ENV_VALUES.has(value.trim().toLowerCase()))) {
      values.add(value);
    }
  }
  return [...values].sort((a, b) => b.length - a.length);
}

function redactString(value, roots, envValues) {
  let text = value;
  text = text.replace(/-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g, "<REDACTED>");
  text = replaceRoots(text, roots);
  // Environment values such as SystemRoot, PWD, and OLDPWD can otherwise erase
  // the remaining path signature before the conservative fallback gets a chance.
  if (ABSOLUTE_PATH_PATTERN.test(text)) return "<USER_PATH>";
  text = text.replace(/\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi, "Bearer <REDACTED>");
  text = text.replace(
    /(\b[a-z][a-z0-9+.-]*:\/\/)([^/\s:@]+):([^/\s@]+)@/gi,
    "$1<REDACTED>@",
  );
  text = text.replace(
    /([?&](?:access_token|refresh_token|token|api_key|apikey|secret|password|credential)=)([^&\s]+)/gi,
    "$1<REDACTED>",
  );
  text = text.replace(
    /(\b(?:access[_-]?token|refresh[_-]?token|token|api[_-]?key|secret|password|passwd|credential|authorization)\b\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;&]+)/gi,
    "$1<REDACTED>",
  );
  text = text.replace(/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, "<REDACTED>");
  text = text.replace(/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g, "<REDACTED>");
  text = text.replace(/\bsk-[A-Za-z0-9_-]{16,}\b/g, "<REDACTED>");
  text = text.replace(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, "<REDACTED>");
  text = text.replace(/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\b/g, "<REDACTED>");
  // Keep generated placeholders out of environment-value replacement. Reapply
  // the protection before each value because an earlier value may create one.
  const placeholders = ["<DSH_HOME>", "<USER_PATH>", "<REDACTED>"];
  let sentinelPrefix = "\0DSH_REDACTION_";
  while (text.includes(sentinelPrefix)) sentinelPrefix = `\0${sentinelPrefix}`;
  const sentinels = placeholders.map((_, index) => `${sentinelPrefix}${index}\0`);
  const sentinelPattern = new RegExp(`(${sentinels.map(escapeRegExp).join("|")})`, "g");
  for (const envValue of envValues) {
    for (let index = 0; index < placeholders.length; index++) {
      text = text.split(placeholders[index]).join(sentinels[index]);
    }
    const parts = text.split(sentinelPattern);
    for (let index = 0; index < parts.length; index += 2) {
      if (envValue.length >= 4) {
        parts[index] = parts[index].split(envValue).join("<REDACTED>");
      } else {
        const pattern = new RegExp(
          `(^|[^A-Za-z0-9])${escapeRegExp(envValue)}(?=$|[^A-Za-z0-9])`,
          "gi",
        );
        parts[index] = parts[index].replace(pattern, (_match, prefix) => `${prefix}<REDACTED>`);
      }
    }
    text = parts.join("");
  }
  for (let index = 0; index < placeholders.length; index++) {
    text = text.split(sentinels[index]).join(placeholders[index]);
  }

  // Earlier redactions get the first chance to preserve useful context. If any
  // absolute-path signature remains, do not guess where a quoted or unquoted path
  // ends: spaces and apostrophes make partial replacement unsafe.
  if (ABSOLUTE_PATH_PATTERN.test(text)) return "<USER_PATH>";
  return text;
}

/** Return a redacted deep copy suitable for CLI output, logs, or support bundles. */
export function redactDiagnostics(bundle) {
  const roots = diagnosticsRoots(bundle);
  const envValues = environmentSecrets();
  const seen = new WeakMap();

  function visit(value, key = "") {
    if (isSensitiveKey(key)) return "<REDACTED>";
    if (typeof value === "string") return redactString(value, roots, envValues);
    if (value === null || typeof value !== "object") return value;
    if (seen.has(value)) return seen.get(value);
    if (Array.isArray(value)) {
      const out = [];
      seen.set(value, out);
      for (const item of value) out.push(visit(item));
      return out;
    }
    const out = {};
    seen.set(value, out);
    for (const [childKey, childValue] of Object.entries(value)) {
      out[childKey] = visit(childValue, childKey);
    }
    return out;
  }

  return visit(bundle);
}

/** Return safe error text for doctor command and CLI failure paths. */
export function redactDiagnosticsError(error) {
  const message = String(error && error.message !== undefined ? error.message : error);
  return redactDiagnostics({ error: message }).error;
}

/** Render the short, human-readable doctor summary used by CLI and slash commands. */
export function formatDiagnostics(bundle) {
  const safe = redactDiagnostics(bundle);
  const status = String(safe?.summary?.status || "unknown").toUpperCase();
  const host = safe?.host || {};
  const patches = safe?.summary?.patches || {};
  const checks = safe?.summary?.checks || {};
  const lines = [
    `dsh-purge doctor: ${status} (selected host)`,
    `host: ${host.surface || "unknown"}${host.version ? ` ${host.version}` : ""} (${host.aiBase ? "found" : "missing"})`,
    `patches: ${patches.applied || 0} applied, ${patches.pending || 0} pending, ${patches.drifted || 0} drifted, ${patches.failed || 0} failed`,
    `checks: ${checks.pass || 0} pass, ${checks.warn || 0} warn, ${checks.fail || 0} fail, ${checks.skip || 0} skip`,
  ];
  const alerts = (Array.isArray(safe?.checks) ? safe.checks : [])
    .filter((check) => check.status === "warn" || check.status === "fail")
    .map((check) => `${check.name}: ${check.detail || check.status}`);
  if (alerts.length) lines.push(`alerts: ${alerts.join("; ")}`);
  return lines.join("\n");
}

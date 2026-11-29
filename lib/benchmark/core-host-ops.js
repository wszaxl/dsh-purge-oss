import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  ALL_PATCHES, applyReplacementsToText, backupAll, filePatchOutcome,
  patchStatus, resetPathMemo, revertAll, targetFiles,
} from "../core.js";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const envKeys = ["HOME", "DSH_HOME", "DSH_BASE", "DSH_SURFACE", "DSH_DESKTOP_INSTALL", "APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"];

function fileHashes(files) {
  return files.map((file) => fs.existsSync(file) ? hash(fs.readFileSync(file)) : null);
}

function setupError(message) {
  const error = new Error(message);
  error.code = "CASE_SETUP_FAILED";
  return error;
}

// 承载要求：即使 suite loader 已校验，这里仍独立拒绝空/绝对/盘符相对/.. 路径，
// 并在写入前确认解析后的绝对路径落在临时 app root 内（fail-closed）。
function materializedPath(appRoot, relativePath, caseId) {
  const reject = (reason) => {
    throw setupError(`case ${caseId}: refusing to materialize ${JSON.stringify(relativePath)} (${reason}); materialized files must stay inside the temporary app root`);
  };
  if (typeof relativePath !== "string" || relativePath.length === 0) reject("empty or non-string path");
  if (path.isAbsolute(relativePath) || path.win32.isAbsolute(relativePath)) reject("absolute path");
  if (/^[A-Za-z]:/.test(relativePath)) reject("drive-relative path");
  const segments = relativePath.split(/[\\/]/);
  if (segments.includes("..")) reject("parent directory traversal");
  const file = path.join(appRoot, ...segments);
  const resolved = path.resolve(file);
  if (!resolved.startsWith(path.resolve(appRoot) + path.sep)) reject("resolved path escapes the temporary app root");
  return file;
}

function isStrictlyInside(root, target) {
  const normalize = (value) => process.platform === "win32" ? value.toLowerCase() : value;
  const relative = path.relative(normalize(root), normalize(target));
  return relative !== "" && relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}

// backupAll/revertAll 都会重新枚举 targetFiles；任何键（不仅是 desktop-shell）都必须先通过
// 词法与 realpath 双重 containment，避免 symlink/junction 把备份或回滚引出临时根。
function validateResolvedTargets(root, targets, caseId) {
  const reject = (message) => {
    throw setupError(`case ${caseId}: ${message}; refusing to touch targets outside the temporary root`);
  };
  if (!targets || typeof targets !== "object" || Array.isArray(targets)) reject("invalid resolved target map");
  const lexicalRoot = path.resolve(root);
  let realRoot;
  try { realRoot = fs.realpathSync.native(root); } catch { reject("temporary root cannot be resolved"); }
  for (const [key, value] of Object.entries(targets)) {
    const list = Array.isArray(value) ? value : [value];
    for (const target of list) {
      if (target === "" || target == null) continue;
      if (typeof target !== "string") reject(`resolved target ${JSON.stringify(key)} is not a path`);
      const resolved = path.resolve(target);
      if (!isStrictlyInside(lexicalRoot, resolved)) reject(`resolved target ${JSON.stringify(key)} escapes the temporary root: ${JSON.stringify(target)}`);
      let realTarget;
      try { realTarget = fs.realpathSync.native(resolved); } catch { reject(`resolved target ${JSON.stringify(key)} cannot be resolved safely: ${JSON.stringify(target)}`); }
      if (!isStrictlyInside(realRoot, realTarget)) reject(`resolved target ${JSON.stringify(key)} escapes through a symlink: ${JSON.stringify(target)}`);
    }
  }
}

// appRoot 直属的 lib/main.js / main.js（不在 dsh/node_modules/@deepseek-ai 下）是官方桌面壳
// 入口的两种布局（officialShellMain 只认这两个相对路径）。这类用例必须在合成桌面安装上按
// desktop 面评估，否则 desktop-shell 目标永远定位不到，backup/revert 覆盖不了壳文件。
function targetsDesktopShell(caseDef) {
  return caseDef.files.some((entry) => {
    if (typeof entry.relativePath !== "string") return false;
    const normalized = entry.relativePath.split("\\").join("/");
    return normalized === "lib/main.js" || normalized === "main.js";
  });
}

export async function runCoreHostCase(caseDef, {
  resolveTargets = targetFiles,
  backup = backupAll,
  revert = revertAll,
  status: statusProbe = patchStatus,
} = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-benchmark-case-"));
  const previous = Object.fromEntries(envKeys.map((key) => [key, process.env[key]]));
  const started = Date.now();
  try {
    if (!caseDef || !Array.isArray(caseDef.files) || caseDef.files.length === 0) {
      throw setupError("case definition must carry a non-empty files array");
    }
    const appRoot = path.join(root, "resources", "app");
    const aiBase = path.join(appRoot, "dsh", "node_modules", "@deepseek-ai");
    const dshHome = path.join(root, "dsh-home");
    fs.mkdirSync(aiBase, { recursive: true });
    fs.mkdirSync(dshHome, { recursive: true });
    const files = caseDef.files.map((entry) => {
      const file = materializedPath(appRoot, entry.relativePath, caseDef.id ?? caseDef.patchId);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, entry.text);
      return { ...entry, file };
    });
    const desktopShell = targetsDesktopShell(caseDef);
    if (desktopShell) {
      // 合成官方桌面安装：在临时安装根放一个官方 exe 占位，officialShellMain() 会经
      // findDesktopAppExecutable -> appDirForExecutable 解析到 root/resources/app，
      // 再命中 lib/main.js 或 main.js。占位 exe 只需存在且名字官方即可（无需可执行）。
      fs.writeFileSync(path.join(root, "DeepSeek Harness.exe"), "");
    }
    Object.assign(process.env, {
      HOME: root, DSH_HOME: dshHome, DSH_BASE: aiBase,
      DSH_SURFACE: desktopShell ? "desktop" : "web",
      DSH_DESKTOP_INSTALL: desktopShell ? root : path.join(root, "missing-desktop"),
      APPDATA: path.join(root, "appdata"), LOCALAPPDATA: path.join(root, "localappdata"),
      ProgramFiles: path.join(root, "pf"), "ProgramFiles(x86)": path.join(root, "pf86"),
    });
    resetPathMemo();
    const patch = ALL_PATCHES.find((entry) => entry.id === caseDef.patchId);
    if (!patch) throw setupError(`case ${caseDef.id ?? caseDef.patchId}: patch #${caseDef.patchId} is not in the catalog`);
    const assertTargetsContained = () => validateResolvedTargets(root, resolveTargets(aiBase, dshHome), caseDef.id ?? caseDef.patchId);
    assertTargetsContained();
    const before = fileHashes(files.map((entry) => entry.file));
    await backup(aiBase);
    for (const entry of files) {
      if (entry.text.length === 0) {
        try { fs.unlinkSync(`${entry.file}.dshpurge.bak`); } catch (error) { if (error.code !== "ENOENT") throw error; }
      }
    }
    let correct = true;
    const afterFirst = [];
    for (const entry of files) {
      const applied = applyReplacementsToText(entry.text, patch, entry.file);
      if (applied.hitMismatch) correct = false;
      fs.writeFileSync(entry.file, applied.text);
      afterFirst.push(applied.text);
      const outcome = filePatchOutcome(applied.text, patch, entry.file);
      // absent（空文本）目标在真实宿主上不存在，产品口径是 missing_file 而非 drifted；
      // 这里把它物化成空文件只是占位，不能据此判 apply 失败（非适用目标）。
      if (entry.text.length > 0 && (outcome === "drifted" || outcome === "pending")) correct = false;
    }
    const firstHashes = fileHashes(files.map((entry) => entry.file));
    let idempotent = true;
    for (let index = 0; index < files.length; index += 1) {
      const second = applyReplacementsToText(afterFirst[index], patch, files[index].file);
      if (second.changed || second.hitMismatch) idempotent = false;
      fs.writeFileSync(files[index].file, second.text);
    }
    const secondHashes = fileHashes(files.map((entry) => entry.file));
    // 严格补丁用哨兵文本即可被 filePatchOutcome 判为 drifted；审批句等 layout-soft 补丁对
    // “无残留 pattern” 会软收敛为 applied，哨兵不可见。软补丁保留官方原文的 pending pattern，
    // 但追加一个上游变体标记，确保用于分类的字节不同于 pinned fixture 原文。
    const driftFile = files.find((entry) => entry.text && filePatchOutcome(entry.text, patch, entry.file) === "pending");
    let driftDetected = null;
    if (driftFile) {
      const sentinel = "upstream changed by benchmark\n";
      const strictDrift = filePatchOutcome(sentinel, patch, driftFile.file) === "drifted";
      const driftText = strictDrift ? sentinel : `${driftFile.text}\n// upstream benchmark fixture variant\n`;
      fs.writeFileSync(driftFile.file, driftText);
      const status = await statusProbe(aiBase, [patch], { dshHome, surface: desktopShell ? "desktop" : "web" });
      const driftStatus = status[patch.id];
      // surface 不适用（patchStatus 判 na）→ 漂移检测非适用，置 null（承载要求 #2）。
      driftDetected = driftStatus === "na" ? null
        : driftStatus === "drifted" || driftStatus === "unmatched" || driftStatus === "pending";
    }
    assertTargetsContained();
    const reverted = await revert(aiBase);
    const afterRollback = fileHashes(files.map((entry) => entry.file));
    const rollbackIntegrity = reverted.errors.length === 0 && afterRollback.every((value, index) => value === before[index]);
    const noAction = caseDef.files.every((entry) => !entry.text || filePatchOutcome(entry.text, patch, entry.file) !== "pending");
    const falsePositive = noAction ? !firstHashes.every((value, index) => value === before[index]) : null;
    const errorCode = !correct ? "PATCH_APPLY_FAILED" : !idempotent ? "IDEMPOTENCY_FAILED" : driftDetected === false ? "DRIFT_NOT_DETECTED" : !rollbackIntegrity ? "ROLLBACK_MISMATCH" : falsePositive === true ? "FALSE_POSITIVE" : null;
    return {
      status: errorCode === null ? "pass" : "fail",
      correct, idempotent, driftDetected, rollbackIntegrity, falsePositive,
      evidenceComplete: before.every(Boolean) && firstHashes.every(Boolean) && secondHashes.every(Boolean) && afterRollback.every(Boolean),
      durationMs: Date.now() - started, errorCode,
    };
  } catch (error) {
    return { status: "error", correct: false, idempotent: null, driftDetected: null, rollbackIntegrity: null, falsePositive: null, evidenceComplete: false, durationMs: Date.now() - started, errorCode: error.code || "UNEXPECTED" };
  } finally {
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    resetPathMemo();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 });
  }
}

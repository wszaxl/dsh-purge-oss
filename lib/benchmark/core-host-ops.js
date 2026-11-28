import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import {
  ALL_PATCHES, applyReplacementsToText, backupAll, filePatchOutcome,
  patchStatus, resetPathMemo, revertAll,
} from "../core.js";

const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const envKeys = ["DSH_HOME", "DSH_BASE", "DSH_SURFACE", "DSH_DESKTOP_INSTALL", "APPDATA", "LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"];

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

export async function runCoreHostCase(caseDef) {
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
    Object.assign(process.env, {
      DSH_HOME: dshHome, DSH_BASE: aiBase, DSH_SURFACE: "web",
      DSH_DESKTOP_INSTALL: path.join(root, "missing-desktop"),
      APPDATA: path.join(root, "appdata"), LOCALAPPDATA: path.join(root, "localappdata"),
      ProgramFiles: path.join(root, "pf"), "ProgramFiles(x86)": path.join(root, "pf86"),
    });
    resetPathMemo();
    const patch = ALL_PATCHES.find((entry) => entry.id === caseDef.patchId);
    if (!patch) throw setupError(`case ${caseDef.id ?? caseDef.patchId}: patch #${caseDef.patchId} is not in the catalog`);
    const before = fileHashes(files.map((entry) => entry.file));
    await backupAll(aiBase);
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
    // 植入漂移：只挑补丁真正改过的文件（原文仍有 pending 工作），no-action/absent 用例不适用 → null。
    // 严格补丁用哨兵文本即可被 filePatchOutcome 判为 drifted；审批句等 layout-soft 补丁对
    // “无残留 pattern” 会软收敛为 applied，哨兵不可见，必须回灌官方原文重新暴露 pending 工作，
    // 才能被 patchStatus 识别。检测口径因此涵盖 drifted/unmatched/pending（与漂移监控的降级口径一致）。
    const driftFile = files.find((entry) => entry.text && filePatchOutcome(entry.text, patch, entry.file) === "pending");
    let driftDetected = null;
    if (driftFile) {
      const sentinel = "upstream changed by benchmark\n";
      const strictDrift = filePatchOutcome(sentinel, patch, driftFile.file) === "drifted";
      fs.writeFileSync(driftFile.file, strictDrift ? sentinel : driftFile.text);
      const status = await patchStatus(aiBase, [patch], { dshHome, surface: "web" });
      const driftStatus = status[patch.id];
      // surface 不适用（如 web 合成宿主上的 desktop 补丁）→ 漂移检测非适用，置 null（承载要求 #2）。
      driftDetected = driftStatus === "na" ? null
        : driftStatus === "drifted" || driftStatus === "unmatched" || driftStatus === "pending";
    }
    const reverted = await revertAll(aiBase);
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

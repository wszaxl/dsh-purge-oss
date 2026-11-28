#!/usr/bin/env node

import * as core from "../lib/core.js";
import * as rules from "../lib/rules.js";
import * as reapply from "../lib/reapply.js";
import {
  collectDiagnostics,
  formatDiagnostics,
  redactDiagnostics,
  redactDiagnosticsError,
} from "../lib/diagnostics.js";
import {
  formatDriftHistory,
  readDriftHistory,
  recordDriftSnapshot,
} from "../lib/drift-monitor.js";
import { createSnapshot, listSnapshots, restoreSnapshot } from "../lib/snapshots.js";

const args = process.argv.slice(2);

function printStatus(state) {
  const out = [];
  out.push("dsh-purge 状态 / Status");
  out.push("  宿主 / surface " + (state.surface || "web"));
  out.push("  DSH_HOME      " + state.dsh_home);
  if (state.desktop_install) out.push("  桌面安装       " + state.desktop_install);
  if (state.ai_base) {
    out.push("  插件根 / root  " + state.ai_base);
    for (const [key, fp] of Object.entries(state.files)) {
      out.push(`    ${key.padEnd(22)} ${fp}`);
    }
  } else {
    out.push("  插件根 / root  " + core.missingAiBaseMessage());
  }
  out.push(`  shim 目录      ${state.shim_dir || "未定位 / not found"}`);
  out.push(`  备份 / backup  ${state.has_backup ? "有 / yes" : "无 / no"}`);
  out.push(`  注入文件       ${state.override_path}`);
  out.push(`  注入状态       ${state.override_status}`);
  out.push("");
  out.push(`  补丁 ${state.patches_applied}/${core.ALL_PATCHES.length} 已清洗, ${state.patches_pending} 待清洗`
    + (state.patches_drifted ? `, ${state.patches_drifted} 漂移（官方原文已改，需更新 pattern）` : ""));
  if (state.host_version) {
    const compat = state.host_supported === false ? `  ← 未适配：插件声明 ${state.host_target || "?"}` : "";
    out.push(`  宿主版本 / host  ${state.host_version}${compat}`);
  }
  for (const p of core.ALL_PATCHES) {
    const s = state.patch_status[p.id];
    const mark = s === "applied" ? "✓" : s === "pending" ? "✗" : s === "drifted" ? "!" : "·";
    out.push(`    ${mark} [#${String(p.id).padEnd(2)}] ${p.name.padEnd(30)} ${p.layer}/${p.layer_en} — ${s}`);
  }
  out.push("");
  out.push(`  shim: dsh.cmd=${state.shim_cmd}  dsh.ps1=${state.shim_ps1}  dsh=${state.shim_bin}`);
  return out.join("\n");
}

async function main() {
  const mode = args.find((a) => ["--apply", "--revert", "--uninstall", "--status", "--doctor", "--drift", "--snapshot", "--snapshots", "--rollback", "--edit", "--help"].includes(a));

  if (mode === "--help" || args.includes("-h")) {
    console.log(`dsh-purge 用法:
  dsh-purge --status     显示状态
  dsh-purge --doctor [--json]  只读诊断（JSON / 简明文本）
  dsh-purge --drift [--json]   记录并显示漂移历史（JSON / 简明文本）
  dsh-purge --snapshot [label] [--json]  创建宿主文件快照
  dsh-purge --snapshots [--json]         列出宿主文件快照
  dsh-purge --rollback <id> [--json]     回滚到指定快照
  dsh-purge --apply      应用全部清洗（提示词+代码+shim+override）
  dsh-purge --revert [--discover]  回滚全部宿主（--discover 深度发现）
  dsh-purge --uninstall  卸载插件（已应用则先还原）
  dsh-purge --edit       编辑注入文件 prompt-inject.md
  dsh-purge --help       帮助`);
    return;
  }

  if (mode === "--doctor") {
    try {
      const bundle = await collectDiagnostics();
      if (args.includes("--json")) console.log(JSON.stringify(redactDiagnostics(bundle), null, 2));
      else console.log(formatDiagnostics(bundle));
    } catch (error) {
      const message = redactDiagnosticsError(error);
      if (args.includes("--json")) {
        console.log(JSON.stringify({ schemaVersion: 1, scope: "selected-host", error: message }, null, 2));
      } else {
        console.error("[dsh-purge] error:", message);
      }
      process.exitCode = 1;
    }
    return;
  }

  if (mode === "--drift") {
    try {
      const bundle = await collectDiagnostics();
      const dshHome = bundle.host?.dshHome || core.findDshHome();
      const snapshot = recordDriftSnapshot(dshHome, bundle);
      const snapshots = readDriftHistory(dshHome)
        .filter((entry) => entry.hostId === snapshot.hostId)
        .slice(-20);
      if (args.includes("--json")) {
        console.log(JSON.stringify({
          schemaVersion: 1,
          scope: "selected-host",
          hostId: snapshot.hostId,
          snapshots,
        }, null, 2));
      } else {
        console.log(formatDriftHistory(snapshots));
      }
    } catch (error) {
      const message = redactDiagnosticsError(error);
      if (args.includes("--json")) {
        console.log(JSON.stringify({ schemaVersion: 1, scope: "selected-host", error: message }, null, 2));
      } else {
        console.error("[dsh-purge] error:", message);
      }
      process.exitCode = 1;
    }
    return;
  }

  if (mode === "--snapshot" || mode === "--snapshots") {
    try {
      if (mode === "--snapshots") {
        const snapshots = listSnapshots(core.findDshHome());
        if (args.includes("--json")) console.log(JSON.stringify(snapshots, null, 2));
        else if (snapshots.length === 0) console.log("dsh-purge snapshots: (none)");
        else {
          console.log("dsh-purge snapshots:");
          for (const snapshot of snapshots) {
            console.log(`  ${snapshot.id}  ${snapshot.createdAt}  ${snapshot.label || "(unlabeled)"}  ${snapshot.fileCount} file(s), ${snapshot.totalBytes} bytes`);
          }
        }
        return;
      }
      const index = args.indexOf("--snapshot");
      const label = args.slice(index + 1).filter((value) => !value.startsWith("--")).join(" ");
      const summary = createSnapshot({
        dshHome: core.findDshHome(),
        label,
      });
      if (args.includes("--json")) console.log(JSON.stringify(summary, null, 2));
      else console.log(`dsh-purge snapshot: ${summary.id} (${summary.fileCount} file(s), ${summary.totalBytes} bytes, version ${summary.packageVersion || "?"})`);
    } catch (error) {
      const message = redactDiagnosticsError(error);
      if (args.includes("--json")) console.log(JSON.stringify({ schemaVersion: 1, scope: "selected-host", error: message }, null, 2));
      else console.error("[dsh-purge] error:", message);
      process.exitCode = 1;
    }
    return;
  }

  if (mode === "--rollback") {
    const index = args.indexOf("--rollback");
    const id = args.slice(index + 1).find((value) => !value.startsWith("--")) || "";
    if (!id) {
      console.error("[dsh-purge] error: --rollback requires a snapshot id");
      process.exitCode = 1;
      return;
    }
    try {
      const result = restoreSnapshot(core.findDshHome(), id);
      if (args.includes("--json")) console.log(JSON.stringify(result, null, 2));
      else console.log(`dsh-purge rollback: ${result.id} restored ${result.restored} file(s)`);
    } catch (error) {
      const message = redactDiagnosticsError(error);
      if (args.includes("--json")) console.log(JSON.stringify({ schemaVersion: 1, scope: "selected-host", error: message }, null, 2));
      else console.error("[dsh-purge] error:", message);
      process.exitCode = 1;
    }
    return;
  }

  const state = await core.gatherState();
  console.log(printStatus(state));
  console.log("");

  if (mode === "--apply") {
    if (!state.ai_base) {
      console.log("[ERROR] " + core.missingAiBaseMessage());
      console.log("  fix: 把 DSH_BASE 指到含 dsh-agent-instructions/lib 的 @deepseek-ai 目录");
      process.exit(1);
    }
    const inject = rules.resolveInjectText(state.dsh_home);
    if (!inject.text) {
      console.log("[ERROR] 提示词和规则集都是空的，必须先添加提示词");
      process.exit(1);
    }
    const { hosts, report } = await core.applyPatchesAllHosts(core.ALL_PATCHES, {
      preserveClientBundles: false,
      forApply: true,
    });
    for (const h of hosts) console.log(`  宿主 / host → ${h.aiBase}`);
    for (const r of report) {
      const m = r.status === "applied" ? "✓ 已清洗" : r.status === "already" ? "- 已是最新" : r.status === "missing_file" ? "⚠ 文件缺失" : `✗ ${r.status}`;
      console.log(`  ${m} patch #${String(r.patch_id).padEnd(2)} ${r.name}`);
    }
    const flashHost = hosts[0]?.aiBase || state.ai_base;
    const flash = core.silenceCmdFlash(flashHost);
    console.log(`  cmd-flash=${flash.entry} phase-1=${flash.phase1} ok=${flash.ok}`);
    if (hosts.length > 1) {
      console.log(`  多宿主 / multi-host: ${hosts.length} 份 @deepseek-ai 已清洗`);
    }
    console.log(inject.source === "rule"
      ? "  - 使用当前规则集，不改写提示词文件"
      : "  - 使用已有提示词文件");
    if (state.shim_dir) {
      const r = await core.patchShim(state.shim_dir);
      for (const [fname, st] of Object.entries(r)) {
        if (st === "patched") console.log(`  ✓ shim ${fname} 注入 / injected`);
        else if (st === "already_patched") console.log(`  - shim ${fname} 已注入 / already injected`);
        else if (st === "missing") console.log(`  - shim ${fname} 不存在 / missing`);
        else console.log(`  ⚠ shim ${fname}: ${st}`);
      }
    } else {
      console.log("  ⚠ 未定位 shim 目录，跳过注入");
    }
    const failed = core.summarizeApplyReport(report).failed || [];
    console.log("");
    if (failed.length > 0) {
      console.log(`✗ 完成但有 ${failed.length} 个补丁失败 / finished with ${failed.length} failed patch(es)`);
      process.exit(1);
    }
    // 面板点应用会打戳；CLI 也要打，否则下次启动 settle 以为没对齐又重打一遍（#202）。
    try {
      reapply.markPatchesApplied();
    } catch (e) {
      console.log(`  ⚠ 写入应用记录失败 / failed to write applied stamp: ${e && e.message ? e.message : e}`);
    }
    console.log("全部完成 / All done。重启 dsh 生效 / Restart dsh to take effect.");
  } else if (mode === "--revert") {
    const { reverted, errors } = await core.revertAllHosts({ discover: args.includes("--discover") });
    for (const p of reverted) console.log(`  ✓ 已还原 / Reverted ${p}`);
    for (const [p, e] of errors) console.log(`  ⚠ 还原失败 ${p}: ${e}`);
    if (reverted.length === 0) console.log("  - 没有补丁备份可还原 / no patch backup");
    const shims = await core.revertAllShims();
    for (const [dir, result] of Object.entries(shims)) {
      if (dir === "_desktop_scrub") {
        console.log(`  ✓ desktop shim scrub: ${result.join(", ")}`);
        continue;
      }
      console.log(`  shim ${dir}`);
      for (const [fname, st] of Object.entries(result)) {
        if (st === "reverted" || st === "stripped_inject") console.log(`    ✓ shim ${fname}: ${st}`);
        else console.log(`    - shim ${fname}: ${st}`);
      }
    }
    console.log("");
    console.log("回滚完成 / Revert done。重启 dsh 后恢复 / restart to restore.");
    console.log("注: prompt-inject.md 保留（用户文件）/ prompt-inject.md kept (user file)");
  } else if (mode === "--uninstall") {
    const { uninstallPurge } = await import("../lib/uninstall.js");
    const result = await uninstallPurge();
    if (result.applied) console.log("  已检测到补丁，已还原回原版。");
    else console.log("  未检测到已应用补丁，仍会清除插件文件。");
    if (result.override?.removed) console.log(`  已删除 ${result.override.path}`);
    if (result.stripped?.length) console.log(`  已从 profile 移除: ${result.stripped.join(", ")}`);
    for (const e of result.errors || []) console.log(`  ⚠ ${e}`);
    if (!result.ok) {
      console.log("  卸载中止：还原失败，插件文件未删除。");
      process.exit(1);
    }
    /* 命令行卸载没有「重启后助手」这一步：插件目录不会自己消失，得在这里删。
       （界面卸载是把这一步交给独立助手，等端口释放后再删。） */
    const fs = await import("node:fs");
    for (const dir of result.cleanup || []) {
      try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 120 }); }
      catch (e) { console.log(`  ⚠ 未能删除 ${dir}: ${e && e.message ? e.message : e}`); }
    }
    console.log("");
    console.log("卸载完成。请重启 dsh。");
  } else if (mode === "--edit") {
    const r = core.editOverride(state.dsh_home);
    if (!r.ok && r.needCreate) {
      await core.installOverride(state.dsh_home, true);
      console.log(`  ✓ 已创建默认注入文件：${state.override_path}`);
      core.editOverride(state.dsh_home);
    } else {
      console.log(`  → 已打开 ${r.editor} 编辑注入文件：${r.path}`);
    }
    console.log("  编辑完成后重启 dsh 生效。");
  } else {
    console.log("默认不清洗，使用 --apply 应用清洗。");
  }
}

main().catch((e) => {
  if (args.includes("--doctor") || args.includes("--drift") || args.includes("--snapshot") || args.includes("--snapshots") || args.includes("--rollback")) {
    const message = redactDiagnosticsError(e);
    if (args.includes("--json")) {
      console.log(JSON.stringify({ schemaVersion: 1, scope: "selected-host", error: message }, null, 2));
    } else {
      console.error("[dsh-purge] error:", message);
    }
  } else {
    console.error("[dsh-purge] error:", e);
  }
  process.exit(1);
});

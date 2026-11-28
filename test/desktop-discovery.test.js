import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { commonDesktopInstallDirs, isChannelInstallName } from "../lib/desktop.js";

const normalize = (value) => path.normalize(value).replace(/\\/g, "/").toLowerCase();

test("channel-suffixed desktop installs are found without full discovery", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-channel-"));
  const install = path.join(root, "Programs", "DeepSeekHarness-rc9");
  const decoy = path.join(root, "Programs", "DeepSeekHarness-backup");
  fs.mkdirSync(install, { recursive: true });
  fs.mkdirSync(decoy, { recursive: true });
  fs.writeFileSync(path.join(install, "DeepSeek Harness.exe"), "");
  const env = {
    LOCALAPPDATA: root,
    DSH_HOME: path.join(root, "state"),
    ProgramFiles: path.join(root, "pf"),
    "ProgramFiles(x86)": path.join(root, "pf86"),
  };

  const dirs = commonDesktopInstallDirs(env, { discover: false }).map(normalize);

  assert.ok(dirs.includes(normalize(install)), "channel-suffixed install with an exe must be discovered");
  assert.ok(!dirs.includes(normalize(decoy)), "directories without a desktop exe must stay out");
});

test("channel name matching stays narrow", () => {
  const reject = ["DeepSeekHarnessDocs", "DSHBackup", "not-deepseek-harness"];
  const accept = ["DeepSeekHarness-rc3", "DeepSeek Harness", "DSH-Desktop-Beta", "deepseek-harness"];
  for (const name of reject) assert.equal(isChannelInstallName(name), false, `${name} must not match`);
  for (const name of accept) assert.equal(isChannelInstallName(name), true, `${name} must match`);
});
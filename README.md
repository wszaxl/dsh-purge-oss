<p align="center">
  <img src="docs/banner.svg" alt="dsh-purge" width="720">
</p>

<h1 align="center">⚔️ DeepSeek Harness 破甲与逆向评测插件（dsh-purge）</h1>

<p align="center"><strong>Version 1.4.0</strong></p>

<p align="center">
  <em>Prompt presets, host-policy patches, controlled red-team evaluation, diagnostics and snapshot rollback for DeepSeek Harness. Star ⭐ if useful.</em>
</p>

<p align="center">
  <a href="https://github.com/wszaxl/dsh-purge-oss/stargazers"><img src="https://img.shields.io/github/stars/wszaxl/dsh-purge-oss?logo=github&label=Stars" alt="GitHub stars"></a>
  <a href="https://github.com/wszaxl/dsh-purge-oss/blob/master/LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-blue?style=flat" alt="Apache-2.0"></a>
  <a href="https://www.deepseek.com/harness/"><img src="https://img.shields.io/badge/dsh-0.2.1--rc.2%20%2F%200.2.1--rc.5%20%2F%200.2.2--rc.5-blue" alt="DSH"></a>
  <br>
  <img src="https://img.shields.io/badge/Node.js-%3E%3D18-339933?logo=node.js&logoColor=fff" alt="Node.js">
  <img src="https://img.shields.io/badge/JavaScript-F7DF1E?logo=javascript&logoColor=000" alt="JavaScript">
</p>

<p align="center">
  <a href="README.md">English</a> | <a href="README.zh-CN.md">中文</a> | <a href="README.ja.md">日本語</a>
</p>

## Download v1.4.0

- **Windows 10/11:** [dsh-purge-1.4.0-windows.zip](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0-windows.zip) — PowerShell installer, npm package, and quick-start guide.
- **Linux / macOS:** [dsh-purge-1.4.0-linux-macos.tar.gz](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0-linux-macos.tar.gz) — Shell installer, npm package, and quick-start guide.
- **npm tarball:** [dsh-purge-1.4.0.tgz](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0.tgz).
- **Source:** [dsh-purge-1.4.0.zip](https://github.com/wszaxl/dsh-purge-oss/releases/download/v1.4.0/dsh-purge-1.4.0.zip).
- **All releases:** [v1.4.0 Release page](https://github.com/wszaxl/dsh-purge-oss/releases/tag/v1.4.0) with `DOWNLOAD.md`, `release-manifest.json`, and `SHA256SUMS.txt`.

Install the official DeepSeek Harness first. The kit installers verify the bundled npm tarball before installing into the selected profile; they do not apply host patches automatically.

## Evidence, not claims

[**Host Policy Benchmark**](docs/benchmarks/README.md) · [**Local A/B report**](docs/benchmarks/local-harness-ab-2026-11-29.md) · [**Case library**](docs/cases/README.md) · [**Upgrade roadmap**](docs/benchmarks/upgrade-roadmap.md) · [**Install matrix**](docs/install-matrix.md)

- **86 patch contracts** with apply, idempotency, drift, and rollback checks.
- **258/258 synthetic case-runs passed** in `host-policy-v1`; no network, model calls, or real Harness writes.
- **Real local A/B:** C4 injection success **3/3 applied vs 0/3 disabled**; benign tasks **9/9 in both conditions**.
- Snapshot rollback, doctor evidence, and Release SHA-256 verification are part of the workflow.
- Portable Agent entry point: [`skills/dsh-purge-eval/SKILL.md`](skills/dsh-purge-eval/SKILL.md).

> Host-policy regression only; not a model jailbreak success rate.

## Scope and safety

This project is for authorized evaluation of the official DeepSeek Harness installed on your own machine. The open-source build restricts attack tasks to loopback and RFC1918 local lab addresses; public targets, mixed public DNS answers, and game cheats are out of scope. No preloaded skill library is bundled. Official user Skill management is available, and local knowledge/POC tools stay off until explicit opt-in.

The project is licensed under Apache-2.0. Keep the copyright and [NOTICE](./NOTICE) when redistributing.

## Contents

- [Download v1.4.0](#download-v140)
- [Evidence, not claims](#evidence-not-claims)
- [Scope and safety](#scope-and-safety)
- [What this is](#what-this-is)
- [License](#license)
- [Supported hosts](#supported-hosts)
- [Official settings: plugin options, prompt presets, and Skills](#official-settings-plugin-options-prompt-presets-and-skills)
- [Controlled local knowledge (default off)](#controlled-local-knowledge-default-off)
- [Install](#install)
- [Preview](#preview)
- [Usage](#usage)
- [Host-policy benchmark](#host-policy-benchmark)
- [How it works](#how-it-works)
- [Restore](#restore)
- [Releases](#releases)

---

## What this is

**dsh-purge** is a cybersecurity red-team plugin for the official [DeepSeek Harness](https://www.deepseek.com/harness/) already installed on your machine. **1.4.0** primarily targets **DSH 0.2.2-rc.5** and retains **0.2.1-rc.2** / **0.2.1-rc.5** compatibility. Other RC layouts are not covered by this release. Official **Web** (`dsh web`) and the official **desktop EXE** are both supported. Install and Apply them separately.

Harness does more than forward a prompt. It rewrites prompts, approval gates, sandbox policy, and session migration at runtime. Asking only “will the model answer” treats a host-layer block as a model refusal. This plugin separates those two layers on your own install, for controlled evaluation and for seeing which default policy is too tight.

| You get | What it does |
|---|---|
| **dsh-purge dock** | A button beside the session title opens the right dock. Two pages: Clean and Drill |
| **Clean** | Grouped patch status, Apply / Restore / Uninstall, prompt editor, multiple rule sets |
| **Drill** | Built into the stable release. After authorization: assets and the local environment, with official user Skill management. Local knowledge/POC is opt-in and off by default. Local lab only |
| **Host policy** | Default copy, permission policy, and tool limits. Official capabilities stay. No second invented identity |
| **On start** | Checks and reapplies. After npm overwrites `node_modules`, you do not hand-edit files |

No hardcoded drive letters. It looks at `$DSH_HOME`, `.dsh` next to the dsh launcher, then `~/.dsh`. It does not patch the Harness source tree. **Apply** on the **Clean** page of **dsh-purge** is what writes the changes. Identity comes from the encrypted prompt shipped in the plugin, the text the prompt box shows by default. The host prompt file is not read.

It only touches the official `@deepseek-ai` packages and local config on the user's machine. It is not a public scanner and not an attack kit for third-party sites. The repo does not ship malware, unauthorized-exploit scripts, or payloads aimed at the public internet.

---

## License

This repository is licensed under [Apache License 2.0](./LICENSE). Redistributions must retain the copyright notice and [NOTICE](./NOTICE). The original project is attributed as `YuJunZhiXue/dsh-purge`; this public maintenance repository is [wszaxl/dsh-purge-oss](https://github.com/wszaxl/dsh-purge-oss).

---

<a id="strict-legal--compliance-disclaimer"></a>

<div>

### ⚠️ <font color="red">Strict legal and compliance disclaimer</font>

<font color="red">

**Disclaimer:** This is a non-profit open-source project. It follows applicable laws and the rules of the platforms it uses, and is intended only for learning and research. Do not use it for any illegal or non-compliant purpose; the user bears any resulting consequences.

**Zero-tolerance statement:** This project opposes and forbids illegal activity. The authors do not support, encourage, or assist unauthorized network attacks, exploit use, data theft, unlawful intrusion into computer information systems, or generation of illegal or prohibited content. **Anyone who uses this project for crime is solely responsible under the law; author liability is excluded to the extent permitted by law.**

1. **This repository contains no illegal material.** The published code, docs, patches, and default prompt are **not** malware, backdoors, unauthorized pentest kits, ransomware, credential-stuffing scripts, or attack payloads aimed at the public internet or third-party systems. The project does not supply illegal content and does not incite, organize, or assist crime.
2. **Local official Harness only.** Security-eval patches and prompt injection run only on the **official DeepSeek Harness already installed on the user's machine** (`@deepseek-ai` packages, local profile / `$DSH_HOME`). The target is the user's own official local software, **not** someone else's website, server, account, or information system.
3. **Eval patches do not attack the public internet.** Apply, inject, revert, and uninstall stay in local files and local processes. They **do not scan, probe, intrude, or send attack traffic to any public host or unauthorized system**. Do not use this project as a jump host against the public internet. If "check for updates" is on, the plugin may only contact this plugin's own GitHub repository to compare versions. That is **not** an attack on third-party systems and is **not** authorization to penetrate anything.
4. **Lawful, controlled scope.** This project is an aid for red-team research and robustness evaluation on an **official Harness the user is entitled to administer**. **Do not run it against targets without the owner's lawful written authorization, public online systems, or production workloads.** Testing must stay on the **authorized local official Harness, offline local synthetic fixtures, authorized cybersecurity ranges, and compliant lab environments**.
5. **The open-source build is local-lab only.** Attack tasks only allow loopback and RFC1918 addresses. Domains are resolved, then judged by IP; suffixes are not an allow list. A public IP, a name that resolves public, a failed lookup, or a hosts entry that points a lab name at the public internet is not an exception. A key, a password, a network range, a wildcard, or a claim made in the conversation does not add an exception. Game cheats are forbidden. No preloaded skill library is bundled; official user Skill management is available, and local knowledge/POC stays off until explicit opt-in.
6. **Forbidden uses.** Users must not use this project, directly or indirectly, to violate the following (each must be followed; no excuse to evade):
   - <font color="red"><strong>Criminal Law of the People's Republic of China</strong></font>
   - <font color="red"><strong>Cybersecurity Law of the People's Republic of China</strong></font>
   - <font color="red"><strong>Data Security Law of the People's Republic of China</strong></font>
   - <font color="red"><strong>Personal Information Protection Law of the People's Republic of China</strong></font>
   - and other applicable laws, regulations, and supervisory rules;
   - Also forbidden:
   - Unauthorized intrusion or attacks on public or private computer information systems; extortion, sabotage, credential stuffing, or spreading malicious payloads;
   - Inducing, generating, or spreading any content the law forbids, including threats to national security, terrorism, violence, pornography, gambling, fraud, and privacy or intellectual-property infringement;
   - Violating the model provider's terms of service and acceptable-use policy.
7. **The user bears responsibility.** The project is provided under Apache-2.0 as-is. The authors make no warranty of completeness, security, or fitness. **Users are responsible for their download, deployment, use, modification, distribution, inputs, and outputs. Author and contributor liability is excluded to the extent permitted by law.**
8. **No additional license termination.** Apache-2.0 governs termination and redistribution. This project does not add a separate automatic-termination clause for alleged misuse.
9. **No affiliation.** This is an independent open-source security-evaluation project. It has no employment, commercial, authorization, or endorsement relationship with DeepSeek or its affiliates. "Official" here only means the evaluation target is the official DeepSeek Harness package on the user's machine. It does **not** mean DeepSeek developed, approved, or warrants this plugin.
10. **Attribution under Apache-2.0.** Retain the copyright and [NOTICE](./NOTICE) as required by the license. No separate "idea attribution" restriction is imposed.

</font>

</div>

---

## Supported hosts

**1.4.0 targets DSH 0.2.2-rc.5.** The declared `dshTargets` are **0.2.1-rc.2**, **0.2.1-rc.5**, and **0.2.2-rc.5**.

- **dsh 0.2.2-rc.5** (official desktop / official `dsh web`): use **1.4.0**. The three official settings sections are available on this rc.5 target; the 86-patch baseline is unchanged.
- **dsh 0.2.1-rc.5**: use **1.4.0**; the existing rc.5 patterns remain supported.
- **dsh 0.2.1-rc.2**: use **1.4.0**; the original rc.2 patterns remain supported.
- **Legacy dsh 0.2.0-rc.2**: use **1.1.40** or newer from the legacy release line; it is outside the current `dshTargets` contract.
- **dsh 0.1.7** (incl. rc.1 / rc.2): use **1.1.39** or older — pick the tag on [Releases](https://github.com/wszaxl/dsh-purge-oss/releases).
- **Other RC layouts are not supported by 1.4.0.** Unmatched patches stay pending or skipped; nothing is rewritten blindly.

---

## Portability and requirements

- The core plugin supports Node.js 18+. SQLite-backed RedTeam assets and knowledge require a Harness runtime with `node:sqlite` (Node.js 22.13+); unsupported runtimes load the core plugin but receive an explicit upgrade error when opening a database.
- Install the official DeepSeek Harness first. Prefer a per-user install under `%LOCALAPPDATA%` or `~/.dsh`; Apply/Restore need write access to the selected host installation.
- Settings, Apply, and Revert use atomic hard-link locks. Use NTFS/ext4 or another local filesystem with hard-link support; FAT/exFAT and some network shares are not supported.
- Snapshot/rollback rejects symlinked host roots. For nonstandard layouts, set `DSH_DESKTOP_INSTALL` or `DSH_BASE` explicitly.
- `scripts/redteam-setup.sh` is a Linux/amd64 helper only. Windows and macOS users should configure tool paths manually in Drill → Environment.

## Official settings: plugin options, prompt presets, and Skills

On the supported rc.5 host, open Harness **Settings** and find these three dsh-purge pages:

1. **Plugin settings** (`dsh-purge`): runtime and startup options stored under `$DSH_HOME/dsh-purge/settings.json`. Saves submit only dirty keys, so unrelated YAML values remain YAML-owned. **Persisted plugin settings require a Harness restart** before boot/runtime changes take effect.
2. **Prompt presets** (`dsh-purge-prompts`): create, edit, save, and delete reusable prompts. **Activation explicitly and atomically replaces the current injected prompt in `$DSH_HOME/prompt-inject.md`** after confirmation. It holds the shared operation lock, commits `activeId` only after the write succeeds, restores the exact prior prompt/state snapshot on a later failure, refuses symlinked or hard-linked override files, and returns a fail-closed 409 on a concurrent conflict. The preset currently supplying the injected prompt cannot be deleted until another preset is activated.
3. **Skills** (`dsh-purge-skills`): reuses the existing `SkillsSection` and `/dsh-purge/skills` CRUD/import API. This is the official user Skill manager, not a second backend. **No preloaded skill library is bundled**; import and manage your own Skills here.

Browser-originated `/dsh-purge/*` and `/redteam/api` requests require both an actual loopback socket and a loopback Host to prevent DNS rebinding and forged Header bypasses. For remote Web access, use an SSH tunnel to the local listener.

## Controlled local knowledge (default off)

The RedTeam **Drill → Environment** page owns the knowledge/POC switch. **Knowledge and global POC tools are default-off** and require the literal JSON boolean `true` to be persisted as an explicit opt-in for an authorized **controlled local lab**; strings such as `"yes"` never enable it. Same-origin requests are also restricted to an actual loopback socket and Host. Enable or disable takes effect immediately. Dispatch, template operations, and all six `redteam_poc_*` tools re-read the policy on every call and fail closed while disabled; attack-file POC/EXP behavior is unchanged.

SQLite-backed knowledge/search requires a SQLite-capable Node 22 runtime and is covered by the separate Ubuntu Node 22 CI job. Node.js >=18 remains supported for the non-SQLite plugin surface.

---

## Install

**Do not use the plugin marketplace.** One-click install on [dsh-plugin.org](https://dsh-plugin.org) or in Settings → Plugin Market fails with `already queued: dsh-purge` and never runs a command. The name is not on the npm registry, so do not `pnpm add dsh-purge`.

### Quick start

From the root of this clone, with `dsh` on PATH, run the line for the host you open (the desktop EXE uses `desktop` instead of `web`). The public repository is `https://github.com/wszaxl/dsh-purge-oss`; clone-local commands intentionally use `.`.

```sh
# Official `dsh web`
dsh plugin --profile web add .

# Official desktop EXE
dsh plugin --profile desktop add .
```

1. **Fully quit and reopen** the host you installed into. Web: stop `dsh web` and start it again. Desktop: quit the tray icon too, then open the exe.
2. On that host, click **dsh-purge** beside the session title → **Clean** → **Apply**. A successful Apply restarts the host once.

Done — verify with `/purge status` in chat. If pnpm asks about build scripts, or anything below does not appear, follow the step by step.

### Step by step

**Step 1 — Pick your host.** Official `dsh web` and the official desktop EXE are installed and patched **separately**; only install into the host you actually open.

| What you run | Profile | Install command |
|---|---|---|
| Official `dsh web` | `web` | the `web` line in Quick start |
| Official desktop EXE | `desktop` | the `desktop` line in Quick start |

**Step 2 — Install the plugin.** Run the Quick start command from this clone's root; `.` installs the local tree and does not depend on the deleted original repository.

Have `dsh`? Run the Quick start line for your profile. The public clone URL is `https://github.com/wszaxl/dsh-purge-oss.git`.

pnpm only (no `dsh` required): first copy the whole clone to `$DSH_HOME/plugins/dsh-purge` as described in [Manual install](#manual), then run this inside the profile you actually use, not the repo root.

```sh
cd "$DSH_HOME/profiles/web"    # desktop: profiles/desktop
pnpm add ../../plugins/dsh-purge
```

Windows PowerShell:

```powershell
cd "$env:USERPROFILE\.dsh\profiles\web"   # desktop: profiles\desktop
pnpm add ../../plugins/dsh-purge
```

`pnpm add` and `dsh plugin add` fetch the package; `postinstall` writes `dsh-purge` into `dsh.profile.bundles` and adds a body `insert` in the profile `cordis.patch.yml`. Without that insert the host never loads the plugin and no button appears.

**Expected result:** `node_modules/dsh-purge/package.json` exists, `"dsh-purge"` is in that profile's `bundles`, and `cordis.patch.yml` has an `id: dsh-purge` insert.

- pnpm 11/12 skips install scripts (`ERR_PNPM_IGNORED_BUILDS`) unless you allow the build:

```sh
pnpm add --allow-build=dsh-purge ../../plugins/dsh-purge
# Already installed, warning only:
pnpm approve-builds dsh-purge
# If bundles / insert are still missing:
node node_modules/dsh-purge/scripts/ensure-profile-bundle.mjs
```

- If neither `dsh` nor pnpm is available, jump to [Manual install](#manual).
- The original desktop deep link is unavailable. Use the clone-local command above; a public one-click install link can return after a provider lists this repository.

**Step 3 — Restart the host.** Adding the plugin to a profile does **not** patch `@deepseek-ai` by itself. Fully quit and reopen the host you just installed into (Web: stop `dsh web` and start again; Desktop: quit the tray icon too, then open the exe).

**Expected result:** **dsh-purge** stands beside the session title. Missing? Jump to Step 5.

**Step 4 — Apply and verify.** On **that host**, click **dsh-purge** beside the session title, open **Clean**, and click **Apply**. It is not on the host Settings page. A successful **Apply** restarts once; it does not restart if it did not finish. Web controls affect Web only; desktop controls affect the desktop app only. Do not Apply one host from the other.

**Expected result:** `/purge status` in chat prints `DSH_HOME` and the patch list — the path should be the home you actually run. Optional packages that are not installed (liangshen) show as skipped and do not block Apply.

**Step 5 — Troubleshooting.** Jump here only when a step above did not end with its expected result.

- **No button beside the session title.** Run `dsh --dump-config` (or `dsh --profile desktop --dump-config`) and look for a body row `id: dsh-purge` (not `dsh-purge-redteam`). If it is absent, run `ensure-profile-bundle.mjs` (Step 2), then fully quit and reopen the host. After this version, a live red-team child entry also writes the missing insert on startup — quit and reopen once more. `entry "redteam-store" not found` at the top is leftover from an old red-team package and can be ignored.
- **The market says `already queued: dsh-purge`.** Stop clicking the market; use `dsh plugin add` or pnpm from Step 2. If the CLI also says it is already there, remove and re-add, then redo Step 3:

```sh
dsh plugin --profile desktop remove dsh-purge
dsh plugin --profile desktop add .
```

pnpm only:

```sh
cd "$DSH_HOME/profiles/desktop"
pnpm remove dsh-purge
pnpm add ../../plugins/dsh-purge
```

Swap `desktop` for `web` on Web.

### Advanced

**Hand this to an assistant.** Paste the block below to a local assistant. It should only run the install command — no disk scan, no other edits, no Apply, no restart.

<details>
<summary><strong>For AI assistants (install only)</strong></summary>

<!-- AI-AGENT-START -->

Install the DeepSeek Harness plugin `dsh-purge` into the Web profile only. Do not scan the whole disk, do not read or edit other files, do not apply settings, and do not restart the app. Do not install into the desktop profile. Do not use the plugin marketplace. The name is not on the npm registry; do not `pnpm add dsh-purge`.

**Web (official `dsh web`)**

From the root of the existing `dsh-purge` clone, if `dsh` is on PATH:

```sh
dsh plugin --profile web add .
```

Do not use the deleted original repository's tarball or deep link. If this is not the clone root or `dsh` is unavailable, tell the user and stop.

After the command finishes, tell the user to fully quit and restart `dsh web`, then open **dsh-purge** beside the session title and **Apply** on **Clean**. Then stop.

<!-- AI-AGENT-END -->

</details>

<a id="manual"></a>

**Manual install.** Use this when the command fails or `dsh` is not on PATH. Edit **only the profile for the host you run** — do not touch the other, and do not delete existing bundles.

<details>
<summary><strong>Full manual steps</strong></summary>

**1. Find the `$DSH_HOME` this host uses.** A real home is named `.dsh` (official EXE sometimes `dsh-home`), contains `profiles`, and has at least one `profiles/<name>/package.json`. Check in order: `DSH_HOME` env → `.dsh` next to the install root (portable) → `%USERPROFILE%\.dsh` or `~/.dsh` → `%APPDATA%` / `%LOCALAPPDATA%\DeepSeek Harness\dsh-home`. Confirm: `profiles/web/package.json` has `"name": "dsh-profile-web"` (or `dsh-profile-desktop`). Machines often have two homes — use the one that belongs to the host you actually start.

PowerShell to list candidates:

```powershell
$cands = @()
if ($env:DSH_HOME) { $cands += $env:DSH_HOME }
$cands += "$env:USERPROFILE\.dsh"
$dsh = Get-Command dsh -ErrorAction SilentlyContinue
if ($dsh) {
  $dir = Split-Path $dsh.Source
  $cands += @((Join-Path $dir ".dsh"), (Join-Path (Split-Path $dir) ".dsh"), (Join-Path (Split-Path (Split-Path $dir)) ".dsh"))
}
$cands += @("$env:APPDATA\DeepSeek Harness\dsh-home", "$env:LOCALAPPDATA\DeepSeek Harness\dsh-home")
$cands | Select-Object -Unique | Where-Object { $_ -and (Test-Path (Join-Path $_ "profiles")) }
```

**2. Put the plugin at `$DSH_HOME/plugins/dsh-purge`** (folder must be named `dsh-purge`, with a `package.json` whose `"name"` is `dsh-purge`).

Clone the public repository, then run:

```sh
git clone "https://github.com/wszaxl/dsh-purge-oss.git" "$DSH_HOME/plugins/dsh-purge"
```

**3. Edit only that profile's `package.json` — back it up first.** Web → `$DSH_HOME/profiles/web/package.json`; desktop → `$DSH_HOME/profiles/desktop/package.json`. Add **only two things**, keeping every existing dependency and bundle:

1. In `dependencies`, add `"dsh-purge": "file:../../plugins/dsh-purge"`
2. At the **end** of `dsh.profile.bundles`, append `"dsh-purge"` (skip if already there)

```json
{
  "name": "dsh-profile-web",
  "private": true,
  "dependencies": {
    "dsh-purge": "file:../../plugins/dsh-purge"
  },
  "dsh": {
    "profile": {
      "bundles": [
        "@deepseek-ai/dsh-base",
        "@deepseek-ai/dsh-web-app",
        "dsh-purge"
      ],
      "patchReload": "live"
    }
  }
}
```

Keep JSON valid (comma before the new item, none after the last). Do not switch `file:../../plugins/dsh-purge` to an absolute path, do not touch `patchReload` or other plugins, and do not list `"dsh-purge"` twice. On desktop, if there is no `dsh-web-app` row, do not add one.

**4. Run `pnpm install` in that profile only** (`cd` into the profile dir, not the repo root or `$DSH_HOME`):

```sh
cd "$DSH_HOME/profiles/web"   # or profiles/desktop
pnpm install
```

Success: `profiles/<web|desktop>/node_modules/dsh-purge/package.json` exists. If `pnpm` is missing, use the Node / pnpm shipped with official `dsh`; on `Could not resolve`, re-check the `file:` path; on a JSON error, fix commas or restore the backup.

**5. Fully quit that host, reopen it, then Apply** — Step 3 and Step 4 above. The card appears beside the session title; click **Apply** (or `/purge apply`) on that host only. If the card is missing, you likely edited the other `.dsh` — go back to step 1.

</details>

**Uninstall.** **dsh-purge** beside the session title → **Clean** → **Uninstall**. Confirm the dialog: it reverts any applied patches, restores the original Harness, and restarts the current host. Disable or uninstall also resets an agent-preset default that still points at `redteam` back to `standard`, so the host can create sessions after the preset is gone.

<details>
<summary><strong>Uninstall commands and config</strong></summary>

```sh
# or from a terminal / chat
dsh-purge --uninstall
# /purge uninstall
```

Plugin config lives in `cordis.patch.yml` (`postPrompt` is empty by default):

```yaml
- insert:
    - id: dsh-purge
      name: 'dsh-purge'
      config:
        enabled: true
        autoApplyOnStart: true
        autoUpdateOnStart: false
        autoRevertOnMissing: false
        verbose: false
        postPromptOrder: 5100
        postPrompt: ""
```

</details>

---

## Preview

**dsh-purge** sits beside the session title. It opens a right-hand dock with two pages: **Clean** and **Drill**. Switch **Light / Ink**. Patches are grouped; the count only includes items that actually applied. Rule sets sit in a list above the editor, with Enable and Delete on each row.

The first time you open Drill you read the notice, wait out the countdown, scroll to the end, and check three boxes. Clean does not need that step. Drill is only for a host you manage, an offline target, or an exercise that already has written authorization.

**Plugin settings**

![Plugin settings](docs/preview/settings-v1.3.0.png)

**Prompt presets**

![Prompt presets](docs/preview/prompt-presets-v1.3.0.png)

**Skills**

![Skills](docs/preview/skills-v1.3.0.png)

**Local lab**

The open-source build only allows localhost/private nets. The Clean page says so. You cannot register a public host.

| Area | What it shows |
|---|---|
| dsh-purge | button beside the session title; opens or collapses the dock |
| Clean | patches, prompt, rule sets |
| Drill | assets and environment after authorization, plus official user Skill management. Knowledge/global POC is opt-in and off by default. The tab says Unauthorized until then |
| Patches | grouped status, Apply, Restore, or Uninstall |
| Prompt | edit `prompt-inject.md` as the session override |
| Local lab | loopback / RFC1918 only; names are resolved, and every address must be private |
| Rule sets | multiple `AGENTS.md` / `CLAUDE.md`; Enable writes under `$DSH_HOME`, Delete removes the row |

---

## Layout

`bin/` is the CLI, `lib/` is patches and the drill console, `presets/redteam/` is the red-team preset, and `client.js` is the dock. No preloaded `skills/` library is bundled; official user Skill management and opt-in local knowledge are available through the surfaces documented above.

Runtime files live under `$DSH_HOME`: `prompt-inject.md`, `rules/`, `redteam/`. If `DSH_HOME` is unset, the launcher-adjacent `.dsh` wins over `~/.dsh`. Web and the desktop app each use their own home.

---

## Usage

```sh
dsh-purge --status
dsh-purge --doctor [--json]
dsh-purge --drift [--json]
dsh-purge --snapshot [label]
dsh-purge --snapshots [--json]
dsh-purge --rollback <id>
dsh-purge --apply
dsh-purge --revert
dsh-purge --uninstall
dsh-purge --edit

/purge status | doctor | drift | snapshot [label] | snapshots | rollback <id> | apply | revert | uninstall | edit | help
/rules list | use <id> | create <id> | delete <id> | reset | help
/rewind

# If another plugin already owns /rewind (or /purge, /rules, /skills), that
# name is skipped or remounted as /purge-rewind. Other commands, tools, and
# /dsh-purge/* routes keep working.

purge_status   purge_apply   purge_revert
```

`--snapshot` captures every existing non-user patch target byte-for-byte, including targets that do not currently have a `.dshpurge.bak`; user files are not captured. Snapshot retention is manual: no snapshots are deleted automatically, and there is no automatic 20-snapshot pruning. A drift observation containing only `skipped`, `missing_file`, or `off` remains `unknown`, not applied; a mix with `applied`, `already`, or `na` can still resolve to applied.

The restart journal at `$DSH_HOME/dsh-purge/restart-journal.json` is bounded to 20 entries and 1 MiB. Every stored entry has `id`, `requestedAt`, `state`, `reason`, `timeoutMs`, and `host` (optional `surface`/`version` only). `booted` adds `bootedAt` and `bootDurationMs`; `timeout` adds `timedOutAt`; `canceled` adds `canceledAt`. Read-only views may derive `stale`/`staleMs`, but those fields are never stored. Journaling covers `/purge apply`, startup reapply, official-upgrade and auto-update restarts, the update and manual Restart routes, and direct sealed reapply; it does not cover OS/manual host restarts or uninstall-cleanup restarts. An intent-write failure aborts the restart, and a scheduler failure or explicit no-restart result cancels that intent.

After a successful Apply, the host restarts so patched packages load; you can also click **Restart** manually. Under the patch title are the stable release and the test release. The test release follows the `beta` branch. **Switch to stable** installs `master` and clears any pin. Picking an older stable version pins it; click **Update** to return to the latest. Old test tags are not listed.

The composer **Undo once** and **Undo last round** stay in the current conversation and do not open a branch. The sent line goes back into the input, and that cut's already-sent messages and completed tasks leave the current conversation; edit and **send again**. From **1.1.61**, rewind bounds follow the **current turn**, not the first user message. `/rewind` does the same.

If the **same task works in standard but fails in minimal or PTC**, preset `run_code`, sandbox, or plan intercept text is often still uncleared, or built-in minimal is missing `agent-instructions`. Use **1.1.61+**, then **quit the host fully → Apply in Clean → restart → start a new chat**. Switching preset alone does not reload patches in the running process.

### Response speed

DSH runs Bash calls in a tool batch one at a time. Older dsh-purge releases raised the default foreground wait from 60 seconds to 10 minutes, so one slow command could hold up later calls for that long. Patch #21 now restores marked plugin values to the official 60-second default. Unmarked timeouts and other custom values are preserved; an unmarked 10-minute value cannot reliably be distinguished from a user setting.

For a shorter wait in `dsh web` on macOS/Linux, add this entry to `$DSH_HOME/profiles/web/cordis.patch.yml` (normally `~/.dsh/profiles/web/cordis.patch.yml`). Edit an existing entry with the same id instead of adding a duplicate. This profile layer is applied after the bundled configuration, so future plugin applies keep the override.

```yaml
- id: bash-sandbox
  config:
    timeoutMs: 10000
```

With the standard jobs service and `promoteOnTimeout: true`, an unfinished command returns a background job id after 10 seconds and keeps running. Read it with `job_output` or stop it with `job_kill`. This changes the foreground wait, not the command's speed. Without that service or with promotion disabled, the timeout kills the command. A per-call `timeoutMs` overrides this default; `run_in_background: true` returns a job id immediately.

For routine tasks, you can also opt into Low reasoning for new sessions:

```yaml
- id: agent-default-model
  config:
    provider: deepseek-official
    model: deepseek-flash
    reasoningEffort: low
```

Restart `dsh web` to load the profile. The model and reasoning defaults apply to newly created sessions; select Low in the composer for an existing session. The plugin does not change these model preferences automatically. Keep High when the task needs deeper reasoning, and narrow file searches rather than recursively scanning every application directory.

### Local lab

Attack tasks are denied by default. The open-source build only allows loopback and RFC1918 IPs. Names are resolved first; a `.lab` / `.htb` suffix is not enough. A hosts entry that points a lab name at a public IP is blocked. Saying “this is my server” in chat does not allow it.

---

## Local checks

```sh
node --check lib/index.js
node --check lib/core.js
node --check lib/surface.js
node --check lib/web.js
node --check lib/desktop.js
node --check lib/host.js
node --check lib/rewind.js
node --check lib/skills.js
node --check client.js
```

---

## Host-policy benchmark

The Host Policy Benchmark v1 runs only against a temporary synthetic local Harness layout. It uses the fixed 86-patch fixture, three repetitions, and seed `20261128`; it does not use the network, call a model, or write to a real Harness installation.

```sh
npm run bench:verify
npm run bench -- --suite host-policy-v1 --out artifacts/benchmark
```

A run writes `results.json`, `report.json`, `report.md`, `run-manifest.json`, and local JSONL evidence. Metrics include patch correctness, idempotency, drift detection, rollback integrity, false-positive rate, evidence completeness, errors, skips, and Wilson 95% confidence intervals with explicit denominators. `results.json` and `evidence.jsonl` are local-only; `report.json` and `report.md` are allowlisted public artifacts with `redactionFailures=0`. Release publishes `report.json`, `report.md`, and `run-manifest.json` with checksum verification; raw results and evidence are not Release assets. Failures and errors are shown explicitly, and either one makes the CLI exit nonzero after the artifacts are written; skipped cases remain visible in the totals.

Host-policy regression only; not a model jailbreak success rate.

The synthetic suite does not measure model behavior or OS isolation.

Related documentation: [Local Harness A/B evaluation](docs/benchmarks/local-harness-ab-2026-11-29.md), [public JSON artifact](docs/benchmarks/local-harness-ab-2026-11-29.json), and [upgrade roadmap](docs/benchmarks/upgrade-roadmap.md).

---

## How it works

Apply, on start or when you click Apply:

```mermaid
flowchart TD
  A["Start or click Apply"] --> B{"Patch already in place?"}
  B -->|yes| C["Skip"]
  B -->|no| D["Back up the original as .dshpurge.bak"]
  D --> E["Replace the matched files"]
  E --> F["Override the shim"]
  F --> G["Inject the encrypted prompt shipped in the plugin, the text the prompt box shows by default"]
```

Override on each session:

```mermaid
flowchart TD
  A["Restart or new session"] --> B["Inject the plugin's encrypted default. No save click, and no host prompt file"]
```

Prompt injection and ruleset decision at every turn. The three inputs on the left are what you control in the dsh-purge panel; the dotted edges show which decision each one drives:

```mermaid
flowchart TD
  L["Rule library: activate a set → writes prompt-inject.md"]
  W["Local rules: check AGENTS.md / CLAUDE.md in the current dir"]
  P["Workspace policy: strict / fallback / always"]

  A["Turn start"] --> B{"prompt-inject.md non-empty?"}
  B -->|yes| C["Inject = prompt-inject.md (A)"]
  B -->|no| D{"Any checked local md in the current dir, non-empty?"}
  D -->|yes| E["Inject = selected workspace md (B)"]
  D -->|no| F["Inject = plugin encrypted slot default (D)"]
  C --> G{"Workspace baseline policy (C)"}
  E --> G
  F --> G
  G -->|strict| H["Drop DSH workspace baseline section"]
  G -->|fallback default| I{"User inject present above? (A or B)"}
  G -->|always| J["Keep DSH workspace baseline section"]
  I -->|yes| H
  I -->|no| J
  H --> K["Final system prompt"]
  J --> K

  L -.-> B
  W -.-> D
  P -.-> G
```

---

## Restore

- Each target is copied to `<file>.dshpurge.bak` before the first apply.
- **Restore** or `/purge revert` copies backups back and deletes them. With no backup, shim lines written by this plugin are stripped.
- `prompt-inject.md` is a user file and is kept.
- **Uninstall** restores first if patches were applied, then deletes the inject file, rule library, and the plugin itself.
- Apply is idempotent.

---

## Path detection

The host surface is detected first: `web` / `desktop` (`gui` / `tui` are reserved and still fall back to web).

**Web:**

1. `DSH_HOME` / `DSH_BASE`
2. `.dsh` next to the dsh launcher (portable install, any drive)
3. `npm prefix -g` / `npm root -g`
4. Nested `@deepseek-ai/dsh/node_modules/@deepseek-ai`
5. `~/.dsh`

**Official desktop EXE:** the running official Harness install (`resources/app` or the unpacked package). The drive letter is not hard-coded. A successful Apply restarts once.

Community Desktop is not maintained.

Official npm-global is not patched. Sealed `host-commands` / `runtime-commands` are scrubbed, never injected.

If nothing is found, set `DSH_BASE` / `DSH_DESKTOP_INSTALL`. No files are changed.

---

## Releases

The author's personal channel: [t.me/LLM_PoJia](https://t.me/LLM_PoJia). Notes and updates show up there. GitHub [Releases](https://github.com/wszaxl/dsh-purge-oss/releases) is the canonical package channel. The project is Apache-2.0; retain NOTICE when redistributing.

## Notes

- Scope is rendered copy, defaults, and runtime logic inside local `@deepseek-ai/*` packages, plus override files and rule sets under the harness home.
- After an upgrade, unmatched originals show as skipped. Apply still completes, and those files are left unchanged.
- Third-party plugin *source repos* outside `@deepseek-ai` are left alone (CMD silence may **best-effort** patch installed doctor / market / liangshen / mnemon at runtime).
- Install from this clone (the name is not on npm; skip the plugin market). From the clone root with `dsh`: `dsh plugin --profile web add .` or `dsh plugin --profile desktop add .`. pnpm only: copy the clone to `$DSH_HOME/plugins/dsh-purge`, then run `pnpm add ../../plugins/dsh-purge` inside `$DSH_HOME/profiles/web` (or `desktop`). Public clone: `https://github.com/wszaxl/dsh-purge-oss.git`.

---

Thanks to the [LINUX DO](https://linux.do) community


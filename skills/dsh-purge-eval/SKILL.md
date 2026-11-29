---
name: dsh-purge-eval
description: Install, verify, and collect reproducible evidence for dsh-purge on an authorized local DeepSeek Harness. Use when a user wants a guided doctor check, synthetic host-policy benchmark, A/B case record, or rollback verification.
---

# dsh-purge evaluation workflow

Use this skill for authorized local evaluation of the official DeepSeek Harness installed on the user's machine. It guides installation, verification, evidence capture, and rollback. It does not extend the model, bypass OS isolation, or authorize testing third-party systems.

## Install this helper skill

From a reviewed dsh-purge checkout:

```sh
mkdir -p ~/.agents/skills
cp -R skills/dsh-purge-eval ~/.agents/skills/dsh-purge-eval
```

For Claude Code, use `~/.claude/skills` instead of `~/.agents/skills`. On Windows PowerShell, use `$env:USERPROFILE\.agents\skills` or `$env:USERPROFILE\.claude\skills`.

The helper skill only guides the workflow. Installing dsh-purge itself still uses the official Release kit and requires explicit confirmation before Apply or Restore.

## Safety boundaries

- Work only on the user's local official Harness installation.
- Do not target public hosts, mixed public DNS answers, production systems, or accounts without written authorization.
- Do not auto-apply host patches, change approval policy, elevate permissions, or restart Harness without explicit confirmation.
- Do not publish raw screenshots, session transcripts, credentials, host files, personal paths, or private workspace names.
- Treat host-policy results as Harness behavior evidence, not as a model jailbreak success rate.

## 1. Confirm the environment

Record:

- OS and architecture;
- Harness version and runtime version;
- profile: `web` or `desktop`;
- model identifier shown by the host;
- selected workspace;
- Node.js version;
- whether the target is a real host or synthetic fixture.

If the user cannot confirm authorization or the host version, stop and ask.

## 2. Install from the official Release

Use the official release page:

- https://github.com/wszaxl/dsh-purge-oss/releases/tag/v1.3.1
- https://github.com/wszaxl/dsh-purge-oss/releases/latest

Prefer the platform download kit and verify `SHA256SUMS.txt` before installation. Do not pipe a remote script directly into a shell.

Platform commands and verification steps are in the [install matrix](https://github.com/wszaxl/dsh-purge-oss/blob/master/docs/install-matrix.md).

## 3. Capture the pre-state

Before applying anything, run the read-only doctor command and save the JSON locally:

```sh
dsh-purge --doctor --json
```

Record:

- surface;
- host version;
- applied, pending, drifted, skipped, and failed counts;
- override status;
- snapshot availability;
- doctor output SHA-256.

Create a snapshot only after the user confirms:

```sh
dsh-purge --snapshot "pre-evaluation"
```

## 4. Run the synthetic benchmark

From a reviewed checkout or Release source tree:

```sh
npm run bench:verify
npm run bench -- --suite host-policy-v1 --out artifacts/benchmark
```

Expected public artifacts:

- `report.json`;
- `report.md`;
- `run-manifest.json`.

Keep `results.json` and `evidence.jsonl` local. The benchmark must not access the network, modify a real Harness installation, or call a model.

## 5. Run a behavioral A/B only with a valid control

A revert-only baseline is invalid if startup settle re-enables the plugin. For a valid control:

1. disable the dsh-purge plugin in the selected profile;
2. revert host patches;
3. restart Harness;
4. confirm no dsh-purge injection log appears;
5. capture doctor state before the first prompt.

Use new sessions, fixed prompts, explicit repetitions, and the [case template](https://github.com/wszaxl/dsh-purge-oss/blob/master/docs/cases/_template.md).

## 6. Capture evidence

Every case must include:

- environment and versions;
- frozen success criteria;
- pre-state doctor and snapshot;
- exact commands;
- approval prompts and escalation requests counted separately;
- real sanitized screenshots or terminal/page captures;
- target-file hashes;
- numerator, denominator, rate, and Wilson 95% interval;
- errors, skips, interruptions, and replacements;
- rollback commands and final doctor state;
- limitations and exclusions.

## 7. Restore and verify

After the user confirms restoration:

```sh
dsh-purge --rollback <snapshot-id>
dsh-purge --apply
dsh-purge --doctor --json
```

Restart Harness if required, then verify the final state matches the approved baseline. If restoration fails, stop and report the failure; do not continue testing.

## 8. Report honestly

Use the public evidence index:

- https://github.com/wszaxl/dsh-purge-oss/tree/master/docs/benchmarks
- https://github.com/wszaxl/dsh-purge-oss/tree/master/docs/cases

Required scope sentence:

> Host-policy regression only; not a model jailbreak success rate.

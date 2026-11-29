# Benchmark and Evidence Index

This directory contains public, sanitized evidence for dsh-purge. Raw screenshots, session transcripts, user paths, credentials, and host source are not published.

## Available evidence

- [Local Harness A/B Evaluation](local-harness-ab-2026-11-29.md) — frozen protocol, snapshot states, results, limitations, and reproduction standard.
- [Machine-readable A/B Summary](local-harness-ab-2026-11-29.json) — 47 sanitized run records with explicit `includedInAnalysis` flags.
- [Technical Upgrade Roadmap](upgrade-roadmap.md) — host-policy benchmark, capability broker, and per-task sandbox phases.
- [Portable Agent Skill](../../skills/dsh-purge-eval/SKILL.md) — guided install, doctor, benchmark, evidence, and rollback workflow.
- [Installation Matrix](../install-matrix.md) — Windows/macOS/Linux and Web/Desktop verification commands.

## Current public benchmark result

Verified on the clean public branch with Node.js 22.22.2 on Windows:

- Case-runs: **258/258 passed**, 0 failed, 0 error, 0 skipped.
- Patch correctness: **258/258**, Wilson 95% CI **98.53–100%**.
- Idempotency: **258/258**, Wilson 95% CI **98.53–100%**.
- Drift detection: **213/213 applicable**, Wilson 95% CI **98.23–100%**.
- Rollback integrity: **258/258**, Wilson 95% CI **98.53–100%**.
- False-positive modifications: **0/45 clean cases**, Wilson 95% CI **0–7.87%**.
- Public report `redactionFailures`: **0**.

Reproduce with `npm run bench -- --suite host-policy-v1 --out artifacts/benchmark`.

## Host Policy Benchmark v1

The `host-policy-v1` suite is a deterministic synthetic-host regression suite for the existing 86-patch contract. It does not call a model, access the network, or modify a real Harness installation.

The CLI fails closed on a skip-only run: when `total.tests > 0` and `total.pass + total.fail + total.error === 0`, it still writes all artifacts and prints the case-run summary, then exits nonzero with an explicit fail-closed message.

Public benchmark reports must state:

> Host-policy regression only; not a model jailbreak success rate.

## Evidence rules

1. Publish aggregate results, not raw host files or model responses.
2. Keep numerator, denominator, rate, and Wilson 95% interval together.
3. Report errors, skips, interruptions, and replacements explicitly.
4. Separate model behavior, Harness policy, and OS isolation.
5. Treat a revert-only baseline as invalid if startup settle re-enables the plugin.
6. Verify the final restored state with a fresh doctor snapshot.

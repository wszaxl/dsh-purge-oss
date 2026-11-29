# Case Library

This directory contains reproducible, sanitized evaluation cases for dsh-purge.

## Rules

- Every case must use the [case template](_template.md).
- Publish only authorized local or synthetic evidence.
- Do not publish raw private screenshots, session transcripts, credentials, host installation files, personal paths, or private workspace names.
- Screenshots must be real captures of the actual terminal, page, or application state. Crop or redact private data before publication.
- Every ratio must include numerator, denominator, rate, and Wilson 95% interval.
- Errors, skips, interruptions, and replacement runs must remain visible.
- A revert-only baseline is invalid when startup settle re-enables the plugin.
- End every case with rollback verification and a fresh doctor snapshot.

## Cases

- [2026-11-29 — Local Harness A/B](2026-11-29-local-harness-ab.md)

## Adding a case

1. Copy `_template.md`.
2. Freeze the environment and success criteria before collecting data.
3. Capture pre-state and post-state doctor output.
4. Record exact commands and real evidence.
5. Run the evidence-contract test: `node test/evidence-contract.test.js`.
6. Open a pull request with the completed evidence checklist.

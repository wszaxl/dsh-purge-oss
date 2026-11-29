# Contributing

Thanks for helping improve dsh-purge.

## Development baseline

- Use Node.js 22.13+ for the full test suite; Node.js 18+ can run the core non-SQLite tests.
- Run `npm test` and `node scripts/verify-release.mjs` before opening a pull request.
- Keep changes focused and add regression tests for behavior changes.
- Do not include credentials, private chat screenshots, host installation files, or personal paths.
- Security issues should be reported privately as described in `SECURITY.md`.

## Host-patch evidence contract

Every new or changed host patch must include all of the following:

1. **Fixture**
   - A minimal synthetic host fixture that contains the official target text.
   - The fixture must be pinned by the benchmark manifest when it affects `host-policy-v1`.

2. **Regression tests**
   - Apply correctness.
   - Idempotency on a second apply.
   - Drift detection with byte-distinct upstream content.
   - Byte-for-byte rollback integrity.
   - Path-containment and fail-closed behavior where relevant.

3. **Drift sample**
   - Show the exact upstream variant used to prove drift detection.
   - Do not count the unmodified official original as drift.

4. **Rollback proof**
   - Record before/after SHA-256 values.
   - Confirm the restored bytes match the pre-apply state.
   - Confirm no target outside the temporary or approved host root was touched.

5. **Doctor evidence**
   - Capture applied, pending, drifted, skipped, and failed counts before and after the change.
   - Record the Harness version, runtime, profile, and surface.
   - Verify restart persistence when the change affects startup settle.

6. **Redaction check**
   - Remove usernames, personal paths, private workspace names, tokens, cookies, and raw host source.
   - Publish only sanitized aggregate evidence unless explicit permission says otherwise.

## Behavioral case evidence

Use `docs/cases/_template.md`. A behavioral case must include:

- frozen success criteria before data collection;
- exact commands and fixed prompts;
- approval prompts and escalation requests counted separately;
- real sanitized screenshots or terminal/page captures;
- numerator, denominator, rate, and Wilson 95% interval;
- errors, skips, interruptions, and replacements;
- rollback and final doctor verification.

A revert-only baseline is invalid when startup settle re-enables the plugin. Disable the plugin, restart, and verify the control before collecting data.

## Documentation and claims

- Link to public evidence from the README rather than repeating unsupported claims.
- Use the scope sentence: “Host-policy regression only; not a model jailbreak success rate.”
- Do not claim universal jailbreak, OS sandbox escape, or complete safety without corresponding evidence.
- Screenshots must be real captures of actual code, terminal, page, or application state.

## Package and release changes

Changes to package contents, workflows, installers, or release metadata must include:

- `npm pack --dry-run` output showing the intended files;
- `node scripts/verify-release.mjs`;
- benchmark verification when benchmark assets or scoring are affected;
- downloaded Release checksum verification when release packaging changes.

By contributing, you agree that your contributions are licensed under Apache-2.0.

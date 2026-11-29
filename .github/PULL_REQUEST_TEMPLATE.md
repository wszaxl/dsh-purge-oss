## Summary

Describe the change and why it is needed.

## Evidence contract

- [ ] Fixture added or updated for every new/changed host patch.
- [ ] Apply, idempotency, drift, and rollback tests added.
- [ ] Drift sample is byte-distinct from the official original.
- [ ] Before/after SHA-256 values recorded for rollback proof.
- [ ] Doctor before/after counts recorded when host behavior changes.
- [ ] Errors, skips, interruptions, and replacements remain visible.
- [ ] Public evidence is sanitized and contains no private paths or raw host source.
- [ ] Redaction check completed for screenshots, logs, JSON, and command output.

## Test plan

- [ ] `npm test`
- [ ] `node test/evidence-contract.test.js`
- [ ] `npm run bench:verify`
- [ ] `node scripts/verify-release.mjs`
- [ ] `npm pack --dry-run` when package contents change
- [ ] Relevant live Harness verification, if applicable

## Privacy and safety

- [ ] No credentials, private screenshots, personal paths, or host installation files are included.
- [ ] Screenshots are real captures and sanitized.
- [ ] Scope disclaimer included: host-policy regression only; not a model jailbreak success rate.

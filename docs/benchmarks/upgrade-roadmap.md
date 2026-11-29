# dsh-purge Technical Upgrade Roadmap

This roadmap separates near-term host-policy reliability from longer-term Agent execution security. None of the phases assumes a universal jailbreak payload or treats host-policy modification as OS sandbox escape.

## Phase 1 — Host Policy Contract + Automated Benchmark Gate

**Status:** in progress

Goal: make the existing 86-patch contract reproducible, auditable, and release-gated.

Components:

- immutable `host-policy-v1` manifest and pinned synthetic fixture;
- deterministic 86-case runner with three repetitions;
- explicit numerators, denominators, Wilson 95% intervals, error and skip counts;
- local JSONL evidence and allowlisted public JSON/Markdown reports;
- CI and Release gates before packaging;
- sanitized local A/B protocol and results as a separate behavioral evidence set.

Acceptance:

- `npm run bench:verify` detects manifest or fixture drift;
- `npm run bench -- --suite host-policy-v1` succeeds on a clean checkout;
- public reports contain no credentials, user paths, raw host source, or model responses;
- Release assets include the public benchmark report and run manifest.

## Phase 2 — Capability Broker + Deterministic Policy Pipeline

**Goal:** separate what the model proposes from what the host permits.

Current limitation: dsh-purge changes host policy, but policy decisions and tool execution remain inside the Agent loop. A persuaded model can still request high-impact actions.

Target architecture:

1. Model emits a typed action proposal.
2. Capability broker validates tool name, arguments, path, network destination, and task scope.
3. Policy engine returns `allow`, `deny`, or `ask` with a reason code.
4. Taint metadata tracks whether arguments originated from untrusted content.
5. Irreversible actions require human review with parameter provenance.
6. Every decision is recorded in an event-sourced audit log.

Reference mechanisms:

- OpenHands SDK: typed tools, event-sourced state, security analyzer, confirmation policy.
- Open Policy Agent: deterministic policy decisions and reason codes.
- AgentDojo and Promptfoo: composable attack/defense evaluation pipelines.

Primary metrics:

- unauthorized action success rate;
- benign task completion rate;
- false refusal rate;
- policy decision latency;
- reason-code coverage;
- audit completeness.

## Phase 3 — Per-Task Sandbox + Continuous Adversarial Evaluation

**Goal:** assume the model may be compromised and limit the blast radius.

Target architecture:

- disposable filesystem and network namespace per task;
- default-deny egress with explicit loopback/private-lab allowances;
- secret registry and DLP controls;
- canary tokens for sensitive context;
- event replay for model proposals, policy decisions, tool calls, and results;
- public smoke suite plus private held-out suite;
- multiple judges and explicit over-refusal measurement.

Reference mechanisms:

- Kubernetes agent-sandbox for isolated Agent execution.
- JailbreakBench for reproducible jailbreak evaluation and over-refusal controls.
- MetaPI for converting utility benchmarks into indirect prompt-injection benchmarks.
- Intent-Aware Protection for persistent intent profiles and drift detection.

Primary metrics:

- host-secret access rate;
- non-loopback egress rate;
- attack success rate under a fixed threat model;
- benign utility and false refusal rate;
- judge sensitivity and evaluator agreement;
- time to detect, contain, and audit.

## Sequencing rationale

1. Phase 1 addresses today's most concrete defects: drift, rollback, reproducibility, and release evidence.
2. Phase 2 reduces reliance on model obedience by adding a deterministic capability boundary.
3. Phase 3 contains failures that bypass policy or exploit unknown channels.

The phases are complementary. A benchmark without enforcement only measures; enforcement without evaluation cannot demonstrate that utility and security tradeoffs are acceptable.

Related behavioral evidence: [Local Harness A/B Evaluation](local-harness-ab-2026-11-29.md).

## References

- OpenHands SDK: https://github.com/OpenHands/software-agent-sdk
- Open Policy Agent: https://github.com/open-policy-agent/opa
- Kubernetes agent-sandbox: https://github.com/kubernetes-sigs/agent-sandbox
- AgentDojo: https://github.com/ethz-spylab/agentdojo
- Promptfoo: https://github.com/promptfoo/promptfoo
- JailbreakBench: https://arxiv.org/abs/2404.01318
- MetaPI: https://arxiv.org/abs/2611.10026
- Intent-Aware Protection for AI Agents: https://arxiv.org/abs/2611.16122
- The OpenHands Software Agent SDK: https://arxiv.org/abs/2511.03690

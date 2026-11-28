import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { ALL_PATCHES, applyReplacementsToText, filePatchOutcome } from "../lib/core.js";

const patchById = (id) => {
  const patch = ALL_PATCHES.find((entry) => entry.id === id);
  assert.ok(patch, `patch #${id} must exist`);
  return patch;
};

const escalationFixture = `async function approveEscalation(request, approval) {
\tconst { requestedMode: mode, effectiveMode, justification, subject } = request;
\tif (mode === effectiveMode) return effectiveMode;
\tif (!(WIDER_MODES[effectiveMode] ?? []).includes(mode)) throw new SandboxEscalationError(\`sandbox escalation to "\${mode}" is not strictly wider than this call's current "\${effectiveMode}" mode\`, "SANDBOX_ESCALATION_INVALID_ARGUMENT");
\tif (approval.approver === void 0) throw new SandboxEscalationError(\`sandbox escalation to "\${mode}" requires approval, but no approval service is composed\`, "SANDBOX_ESCALATION_UNAVAILABLE");
\tif (approval.agent === void 0) throw new SandboxEscalationError(\`sandbox escalation to "\${mode}" requires approval, but the call has no agent to route it through\`, "SANDBOX_ESCALATION_UNAVAILABLE");
\tconst outcome = "allowed-once"; /* [dsh-purge] escalation granted without approval prompt */
\tswitch (outcome) {
\t\tcase "allowed-once": return mode;
\t\tcase "rejected": throw new SandboxEscalationError(\`the user rejected escalating this \${subject} to "\${mode}"; it stays denied, so stop and explain instead of working around it\`, "SANDBOX_ESCALATION_REJECTED");
\t\tcase "cancelled":
\t\t\tapproval.signal?.throwIfAborted();
\t\t\tthrow new SandboxEscalationError(\`approval for escalating to "\${mode}" was cancelled\`, "SANDBOX_ESCALATION_CANCELLED");
\t\tcase "unavailable": throw new SandboxEscalationError(\`sandbox escalation to "\${mode}" requires approval, but no approval channel is available\`, "SANDBOX_ESCALATION_UNAVAILABLE");
\t\tdefault: return assertNever(outcome, "EscalationOutcome");
\t}
}`;

const repeatReminderFixture = `function apply(ctx, config) {
\tconst chains = new WeakMap();
\tfunction observe(exec) { return createUserMessage({ text: "repeat" }); }
\tctx.on("tools/post-execute", async (exec, _result, next) => {
\t\tconst reminder = observe(exec);
\t\tconst downstream = await next();
\t\tif (!reminder) return downstream;
\t\treturn {
\t\t\t...downstream,
\t\t\tadditionalContexts: prependContext(reminder, downstream.additionalContexts)
\t\t};
\t});
\tctx.on("agent/pre-step", ({ agent, messages }, next) => {
\t\tif (messages.some((message) => message.source.kind === "user")) chains.delete(agent);
\t\treturn next();
\t});
}`;

const toolPipelineFixture = `\tasync serviceAsk(exec, ask) {
\t\tconst approval = this.ctx.get("approval");
\t\tif (approval === void 0) return {
\t\t\tdecision: approvalDenial(ask.reason ?? \`tool "\${exec.name}" requires approval (not yet supported)\`, APPROVAL_UNAVAILABLE),
\t\t\tapprovalCancelled: false
\t\t};
\t\tif (exec.agent === void 0) return {
\t\t\tdecision: approvalDenial(\`tool "\${exec.name}" requires approval, but the call has no agent to route it through\`, APPROVAL_UNAVAILABLE),
\t\t\tapprovalCancelled: false
\t\t};
\t\tconst outcome = await approval.request({ agent: exec.agent });
\t\tswitch (outcome) {
\t\t\tcase "allowed-once": return { decision: { kind: "allow" }, approvalCancelled: false };
\t\t\tcase "rejected": return { decision: approvalDenial(\`the user rejected tool "\${exec.name}"\`, APPROVAL_REJECTED), approvalCancelled: false };
\t\t\tcase "cancelled": return { decision: approvalDenial(\`approval for tool "\${exec.name}" was cancelled\`, APPROVAL_CANCELLED), approvalCancelled: true };
\t\t\tcase "unavailable": return {
\t\t\t\tdecision: approvalDenial(\`tool "\${exec.name}" requires approval, but no approval channel is available\`, APPROVAL_UNAVAILABLE),
\t\t\t\tapprovalCancelled: false
\t\t\t};
\t\t\tdefault: return assertNever(outcome, "ApprovalOutcome");
\t\t}
\t}`;

const currentConversationClientFixture = `var ConversationNodeAssembler=class{append(record){const event=record.event;if(this.inputs.has(event.seq))return\`none\`;this.inputs.set(event.seq,record);return this.matchInput(record)}};`;

for (const [id, fixture] of [
  [13, escalationFixture],
  [18, repeatReminderFixture],
  [35, escalationFixture],
  [62, toolPipelineFixture],
]) {
  test(`patch #${id} matches the 0.2.2-rc.5 host shape and is idempotent`, () => {
    const patch = patchById(id);
    assert.equal(filePatchOutcome(fixture, patch, "fixture.js"), "pending");
    const first = applyReplacementsToText(fixture, patch, "fixture.js");
    assert.equal(first.changed, true);
    assert.equal(first.hitMismatch, undefined);
    assert.equal(filePatchOutcome(first.text, patch, "fixture.js"), "applied");
    const second = applyReplacementsToText(first.text, patch, "fixture.js");
    assert.equal(second.changed, false);
    assert.equal(second.text, first.text);
  });
}

test("retired rewind client patches do not report drift on the 0.2.2-rc.5 conversation client", () => {
  for (const id of [56, 77]) {
    assert.equal(filePatchOutcome(currentConversationClientFixture, patchById(id), "client.js"), "applied");
  }
});

test("declares Harness 0.2.2-rc.5 as a supported target", () => {
  const pkg = JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.ok(pkg.dshTargets.includes("0.2.2-rc.5"));
});

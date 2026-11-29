import { aggregateBenchmarkMetrics } from "./metrics.js";

function environment() {
  return { node: process.version, platform: process.platform, arch: process.arch, network: false, realHost: false };
}

function normalizeResult(result = {}) {
  return {
    status: result.status,
    correct: result.correct ?? null,
    idempotent: result.idempotent ?? null,
    driftDetected: result.driftDetected ?? null,
    rollbackIntegrity: result.rollbackIntegrity ?? null,
    falsePositive: result.falsePositive ?? null,
    evidenceComplete: result.evidenceComplete ?? false,
    durationMs: result.durationMs ?? 0,
    errorCode: result.errorCode ?? null,
  };
}

function caseError(error, timeoutMs) {
  return normalizeResult({
    status: "error", correct: false, evidenceComplete: false,
    durationMs: timeoutMs, errorCode: error.code || "UNEXPECTED",
  });
}

async function timed(runCase, entry, timeoutMs) {
  // Catch late rejections too: core-host-ops mutates process.env and temporary-host
  // state, so the next case must not start until this operation has settled.
  const operation = Promise.resolve().then(() => runCase(entry));
  let timer;
  try {
    const result = await Promise.race([
      operation,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("case timeout"), { code: "TIMEOUT" })), timeoutMs);
      }),
    ]);
    return { result, timedOut: false };
  } catch (error) {
    if (error.code !== "TIMEOUT") throw error;
    await operation.catch(() => {});
    return { timedOut: true };
  } finally {
    clearTimeout(timer);
  }
}

export async function runBenchmark({ manifest, suite, runCase, evidenceSink = async () => {}, now = () => new Date() }) {
  const results = [];
  for (const caseDef of suite.cases) {
    for (let repetition = 1; repetition <= manifest.repetitions; repetition += 1) {
      const entry = { ...caseDef, repetition };
      let result;
      try {
        const outcome = await timed(runCase, entry, manifest.timeoutsMs.case);
        result = outcome.timedOut ? caseError({ code: "TIMEOUT" }, manifest.timeoutsMs.case) : normalizeResult(outcome.result);
      } catch (error) {
        result = caseError(error, manifest.timeoutsMs.case);
      }
      const row = {
        ...result, caseId: caseDef.id, patchId: caseDef.patchId,
        repetition, recordedAt: now().toISOString(),
      };
      results.push(row);
      await evidenceSink(row);
    }
  }
  return {
    schemaVersion: 1,
    suite: {
      id: manifest.suiteId, version: manifest.suiteVersion, digest: manifest.digest,
      fixtureSha256: manifest.fixtureSha256, suiteDigest: suite.suiteDigest,
      seed: manifest.seed, repetitions: manifest.repetitions,
    },
    environment: environment(), commit: process.env.GITHUB_SHA || null,
    createdAt: now().toISOString(), exclusions: [],
    limitations: ["synthetic-host-only", "no-model-calls", "not-a-model-jailbreak-rate"],
    results, metrics: aggregateBenchmarkMetrics(results),
  };
}

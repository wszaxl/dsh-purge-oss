import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export function makeTempHost() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-purge-test-"));
  const aiBase = path.join(root, "resources", "app", "dsh", "node_modules", "@deepseek-ai");
  fs.mkdirSync(aiBase, { recursive: true });
  return {
    root,
    aiBase,
    cleanup() { fs.rmSync(root, { recursive: true, force: true, maxRetries: 8, retryDelay: 50 }); },
  };
}

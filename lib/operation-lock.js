import fs from "node:fs";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

const lockContext = new AsyncLocalStorage();
const activeLocks = new Set();

function lockDirectory(dshHome) {
  if (typeof dshHome !== "string" || !dshHome.trim()) throw new TypeError("dshHome is required");
  const home = fs.realpathSync.native(dshHome);
  const homeStat = fs.lstatSync(home);
  if (!homeStat.isDirectory() || homeStat.isSymbolicLink()) throw new Error("DSH_HOME is not a safe directory");
  const directory = path.join(home, "dsh-purge");
  try {
    fs.mkdirSync(directory, { mode: 0o700 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("dsh-purge lock directory is unsafe");
  return directory;
}

function sameIdentity(left, right) {
  return left.dev === right.dev && left.ino === right.ino;
}

function acquireOperationLock(dshHome) {
  const directory = lockDirectory(dshHome);
  const lockPath = path.join(directory, "operations.lock");
  if (activeLocks.has(lockPath)) throw new Error("another dsh-purge operation is in progress");
  const temp = path.join(directory, `.operations.lock.${process.pid}.${randomBytes(8).toString("hex")}.tmp`);
  let fd;
  let acquired = false;
  try {
    fd = fs.openSync(temp, "wx", 0o600);
    fs.writeFileSync(fd, `${JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() })}\n`);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    // link(2) is atomic and cannot overwrite an existing holder. Never inspect,
    // steal, or break a stale lock: an uncertain holder must fail closed.
    fs.linkSync(temp, lockPath);
    const identity = fs.lstatSync(lockPath);
    activeLocks.add(lockPath);
    acquired = true;
    let released = false;
    return {
      lockPath,
      temp,
      release: () => {
        if (released) return;
        released = true;
        try {
          const current = fs.lstatSync(lockPath);
          if (!sameIdentity(identity, current)) throw new Error("operation lock identity changed before release");
          fs.unlinkSync(lockPath);
        } finally {
          activeLocks.delete(lockPath);
          try { fs.unlinkSync(temp); } catch { /* already removed */ }
        }
      },
    };
  } catch (error) {
    if (error.code === "EEXIST") throw new Error("another dsh-purge operation is in progress", { cause: error });
    throw error;
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* preserve the locking failure */ }
    }
    if (!acquired) {
      try { fs.unlinkSync(temp); } catch { /* already removed or never created */ }
    }
  }
}

function finishLock(release, operationError) {
  try {
    release();
  } catch (releaseError) {
    if (operationError) {
      throw new AggregateError([operationError, releaseError], "operation failed and its lock could not be released");
    }
    throw releaseError;
  }
  if (operationError) throw operationError;
}

/** Run a synchronous or asynchronous operation under the shared fail-closed lock. */
export function withOperationLock(dshHome, operation) {
  if (typeof operation !== "function") throw new TypeError("operation must be a function");
  if (lockContext.getStore()?.lockPath === path.join(fs.realpathSync.native(dshHome), "dsh-purge", "operations.lock")) {
    return operation();
  }
  const { release, lockPath } = acquireOperationLock(dshHome);
  let result;
  try {
    result = lockContext.run({ lockPath }, operation);
  } catch (error) {
    finishLock(release, error);
  }
  if (result && typeof result.then === "function") {
    return Promise.resolve(result).then(
      (value) => { finishLock(release); return value; },
      (error) => { finishLock(release, error); },
    );
  }
  finishLock(release);
  return result;
}

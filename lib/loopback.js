import { isIP } from "node:net";

export function isLoopbackIp(value) {
  const text = String(value || "").trim().toLowerCase();
  if (isIP(text) === 4) return text.split(".").map(Number)[0] === 127;
  if (isIP(text) !== 6) return false;
  let canonical = "";
  try { canonical = new URL(`http://[${text}]/`).hostname.slice(1, -1); } catch { return false; }
  if (canonical === "::1") return true;
  const mapped = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(canonical);
  return Boolean(mapped && parseInt(mapped[1], 16) === 0x7f00);
}

export function parseHostAuthority(value) {
  if (typeof value !== "string" || !value.trim()) return null;
  try {
    const url = new URL(`http://${value.trim()}`);
    if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
    return { host: url.host, hostname: url.hostname.replace(/^\[|\]$/g, "") };
  } catch {
    return null;
  }
}

export function isLoopbackRequest(req, host) {
  const remoteAddress = req.socket?.remoteAddress || req.connection?.remoteAddress;
  return isLoopbackIp(remoteAddress) && Boolean(host && (host.hostname === "localhost" || isLoopbackIp(host.hostname)));
}

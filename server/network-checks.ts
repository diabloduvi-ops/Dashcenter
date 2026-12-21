import { execFile } from "node:child_process";
import { get } from "node:https";
import { createConnection } from "node:net";
import type { TLSSocket } from "node:tls";
import type { ServiceHealthUpdate } from "./health.js";
import { tlsDaysLeft, validCheckHost } from "../shared/status-check.js";

type Result = Omit<ServiceHealthUpdate, "id">;
const timeoutMs = 6_000;

export function checkTcp(host: string, port: number): Promise<Result> {
  if (!validCheckHost(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    return Promise.resolve({ status: "unknown", message: "Invalid TCP target." });
  }
  return new Promise((resolve) => {
    const start = Date.now();
    const socket = createConnection({ host, port, signal: AbortSignal.timeout(timeoutMs) });
    socket.once("connect", () => {
      socket.destroy();
      resolve({ status: "healthy", message: `TCP connected · ${Date.now() - start} ms` });
    });
    socket.once("error", (error: NodeJS.ErrnoException) => {
      socket.destroy();
      const reason = error.code === "ECONNREFUSED" ? "Connection refused"
        : error.code === "ENOTFOUND" || error.code === "EAI_AGAIN" ? "Host lookup failed"
        : error.code === "ABORT_ERR" || error.code === "ETIMEDOUT" ? "Connection timed out"
        : "Connection failed";
      resolve({ status: "unhealthy", message: "TCP · " + reason });
    });
  });
}

export function checkPing(host: string): Promise<Result> {
  if (!validCheckHost(host)) return Promise.resolve({ status: "unknown", message: "Invalid ping target." });
  const start = Date.now();
  const windows = process.platform === "win32";
  const args = windows ? ["-n", "1", "-w", "3000", host]
    : process.platform === "linux" ? ["-n", "-c", "1", "-W", "3", host] : ["-n", "-c", "1", host];
  return new Promise((resolve) => {
    execFile(windows ? "ping.exe" : "ping", args, {
      shell: false, windowsHide: true, timeout: timeoutMs, killSignal: "SIGKILL", maxBuffer: 8192,
    }, (error) => {
      if (!error) {
        resolve({ status: "healthy", message: `ICMP reply · ${Date.now() - start} ms` });
      } else if (error.code === "ENOENT") {
        resolve({ status: "unknown", message: "Ping is not installed on the Dashcenter host." });
      } else if (error.killed || error.code === (process.platform === "darwin" ? 2 : 1)) {
        resolve({ status: "unhealthy", message: "No ICMP reply. The host may block ping." });
      } else {
        resolve({ status: "unknown", message: "Ping unavailable. Check name resolution and ICMP permissions." });
      }
    });
  });
}

export function certificateStatus(httpCode: number, validTo: string, days: number, now = Date.now()): Result {
  const end = Date.parse(validTo);
  if (!Number.isFinite(end)) return { status: "unknown", message: "Cannot determine TLS certificate expiry." };
  if (end <= now) return { status: "unhealthy", message: "TLS certificate expired." };
  const tlsExpiresAt = new Date(end).toISOString();
  const remaining = tlsDaysLeft(tlsExpiresAt, now);
  const warning = end - now < days * 86_400_000;
  return {
    status: httpCode < 200 || httpCode >= 500 ? "unhealthy" : warning ? "warning" : "healthy",
    tlsExpiresAt,
    message: `HTTP ${httpCode} · TLS expires ${tlsExpiresAt.slice(0, 10)} UTC (${remaining} ${remaining === 1 ? "day" : "days"} left)`,
  };
}

// Read the certificate on the same verified connection that returns the HTTP status.
// A fresh socket avoids session reuse without a peer certificate. Never follow redirects.
export function checkHttps(href: string, days: number): Promise<Result> {
  const target = new URL(href);
  if (target.protocol !== "https:" || target.username || target.password) {
    return Promise.resolve({ status: "unknown", message: "Use an HTTPS URL without embedded credentials." });
  }
  return new Promise((resolve) => {
    const request = get(target, {
      agent: false, rejectUnauthorized: true, signal: AbortSignal.timeout(timeoutMs),
      headers: { "User-Agent": "Dashcenter/0.1 health-check" },
    }, (response) => {
      const cert = (response.socket as TLSSocket).getPeerCertificate();
      resolve(certificateStatus(response.statusCode ?? 0, cert?.valid_to ?? "", days));
      response.destroy();
    });
    request.once("error", (error: NodeJS.ErrnoException) => {
      const message = error.code === "CERT_HAS_EXPIRED" ? "TLS certificate expired."
        : error.code === "ABORT_ERR" ? "HTTPS check timed out."
        : "HTTPS connection or certificate validation failed.";
      resolve({ status: "unhealthy", message });
    });
  });
}

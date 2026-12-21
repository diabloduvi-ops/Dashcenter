import type { DashboardService } from "./types.js";

export function hostFromLink(href: string): string {
  try {
    return new URL(href).hostname.replace(/^\[|\]$/g, "");
  } catch {
    return "";
  }
}

/** Accept a single hostname or IP address, without a scheme, port or command options. */
export function validCheckHost(host: string): boolean {
  if (!host || host.length > 253) return false;
  if (host.includes(":")) return /^[\da-f:.]+$/i.test(host) && URL.canParse("http://[" + host + "]/");
  if (/^[\d.]+$/.test(host)) {
    const parts = host.split(".");
    return parts.length === 4 && parts.every((p) => /^(0|[1-9]\d{0,2})$/.test(p) && Number(p) <= 255);
  }
  return host.replace(/\.$/, "").split(".").every((part) =>
    /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(part));
}

type Target = Pick<DashboardService, "statusSource" | "statusConfig" | "href">;

export function checkSettingsError({ statusSource, statusConfig, href }: Target): string | undefined {
  const { host, port, tlsWarningDays } = statusConfig ?? {};
  if (statusSource === "tcp" || statusSource === "ping") {
    if (!host || !validCheckHost(host)) return "Enter a hostname or IP address without a URL or port.";
    if (statusSource === "tcp" && (!port || !Number.isInteger(port) || port < 1 || port > 65535)) {
      return "Enter a TCP port from 1 to 65535.";
    }
  }
  if (tlsWarningDays !== undefined) {
    if (statusSource !== "http" || !/^https:\/\//i.test(href)) return "Certificate warnings require an HTTPS service URL.";
    if (!Number.isInteger(tlsWarningDays) || tlsWarningDays < 1 || tlsWarningDays > 365) {
      return "Enter a warning period from 1 to 365 days.";
    }
  }
}

export function checkIdentity(service: DashboardService): string {
  const { statusCheck, href, statusSource, statusConfig, dockerServer, container, plugin } = service;
  const source = statusSource ?? (dockerServer || container ? "docker" : "http");
  const target = source === "tcp" || source === "ping" ? [statusConfig?.host, statusConfig?.port]
    : source === "docker" ? [dockerServer, container]
    : source === "uptime-kuma" ? [plugin?.config.url, plugin?.config.monitorId]
    : [href, statusConfig?.tlsWarningDays];
  return JSON.stringify([statusCheck, source, ...target]);
}

export function tlsDaysLeft(expiresAt: string, now = Date.now()): number {
  return Math.max(0, Math.ceil((Date.parse(expiresAt) - now) / 86_400_000));
}

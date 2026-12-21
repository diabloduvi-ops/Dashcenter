import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { hostFromLink, validCheckHost } from "../shared/status-check.js";
import type { DashboardData } from "../shared/types.js";
import { createDatabase, readDashboard, replaceDashboard, restoreRevision, listRevisions, updateServiceStatuses } from "./database.js";
import { checkServiceHealth } from "./health.js";
import { buildApp } from "./index.js";
import { certificateStatus, checkPing, checkTcp } from "./network-checks.js";
import { publishedDashboard } from "./public-dashboard.js";
import { dashboardSchema, serviceSchema } from "./validation.js";

const service = { id: "nas", groupId: "home", name: "NAS", href: "https://example.org", position: 0, statusCheck: true };

test("monitoring accepts one host and validates port and TLS limits", async () => {
  for (const host of ["router", "nas.home.arpa", "192.0.2.1", "2001:db8::1", "::1"]) assert.ok(validCheckHost(host), host);
  assert.equal(hostFromLink("https://[::1]:8043/"), "::1");
  for (const host of ["", "-n", "a b", "a\nb", "192.0.2.256", "a:80", "https://example.org", "a;b", "host/name", "127.0.0.1/8"]) {
    assert.equal(validCheckHost(host), false, host);
    assert.equal(serviceSchema.safeParse({ ...service, statusSource: "ping", statusConfig: { host } }).success, false);
  }
  assert.equal((await checkPing("-V")).status, "unknown");
  assert.equal((await checkTcp("127.0.0.1", 0)).status, "unknown");
  for (const port of [0, -1, 65536, 1.5, "12", undefined]) {
    assert.equal(serviceSchema.safeParse({ ...service, statusSource: "tcp", statusConfig: { host: "db", port } }).success, false);
  }
  for (const tlsWarningDays of [0, 366, 3.2]) {
    assert.equal(serviceSchema.safeParse({ ...service, statusConfig: { tlsWarningDays } }).success, false);
  }
  assert.equal(serviceSchema.safeParse({ ...service, href: "http://example.org", statusConfig: { tlsWarningDays: 14 } }).success, false);
  assert.equal(serviceSchema.parse(service).statusSource, "http");
});

test("TCP connects to the configured endpoint without sending a request and detects refusal", async () => {
  let bytes = 0;
  const listener = createServer((socket) => socket.on("data", (chunk) => { bytes += chunk.length; }));
  listener.listen(0, "127.0.0.1");
  await once(listener, "listening");
  const bound = listener.address();
  assert.ok(bound && typeof bound !== "string");
  const target = serviceSchema.parse({ ...service, statusSource: "tcp", statusConfig: { host: "127.0.0.1", port: bound.port } });
  try {
    assert.equal((await checkServiceHealth(target, [])).status, "healthy");
  } finally {
    await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
  assert.equal(bytes, 0);
  assert.equal((await checkServiceHealth(target, [])).status, "unhealthy");
});

test("TLS expiry is opt-in, respects the exact threshold and never masks a failure", () => {
  const now = Date.parse("2030-01-01T04:30:00Z");
  const expiry = (days: number) => new Date(now + days * 86_400_000).toISOString();
  assert.equal(certificateStatus(200, expiry(14), 14, now).status, "healthy");
  const warning = certificateStatus(403, expiry(8), 14, now);
  assert.equal(warning.status, "warning");
  assert.equal(warning.tlsExpiresAt, expiry(8));
  assert.match(warning.message ?? "", /8 days left/);
  assert.equal(certificateStatus(302, expiry(0.1), 14, now).status, "warning");
  assert.equal(certificateStatus(503, expiry(1), 14, now).status, "unhealthy");
  assert.equal(certificateStatus(200, expiry(0), 14, now).status, "unhealthy");
  assert.equal(certificateStatus(200, "invalid", 14, now).status, "unknown");
});

test("monitor targets survive revisions and backups but stay out of public data and stale results", () => {
  const db = createDatabase(":memory:");
  try {
    const initial = readDashboard(db);
    const item = initial.groups[0].services[0];
    const config = { host: "private-db.home.arpa", port: 5432 };
    Object.assign(item, { statusSource: "tcp", statusConfig: config, statusCheck: true });
    const first = replaceDashboard(db, initial);
    const revision = listRevisions(db)[0].id;
    const backup = dashboardSchema.parse(JSON.parse(JSON.stringify(first)));
    assert.deepEqual(backup.groups[0].services[0].statusConfig, config);
    updateServiceStatuses(db, [{ id: item.id, status: "healthy", message: "private status detail" }], first.revision);
    const pub = publishedDashboard(readDashboard(db));
    assert.ok(pub.groups.flatMap((group) => group.services).some((entry) => entry.id === item.id));
    assert.doesNotMatch(JSON.stringify(pub), /private-db\.home\.arpa|private status detail/);
    const second = replaceDashboard(db, first);
    assert.equal(second.groups[0].services[0].status, "healthy");
    const tls = second.groups[0].services[0];
    tls.statusSource = "http";
    tls.href = "https://example.org";
    tls.statusConfig = { tlsWarningDays: 14 };
    const updated = replaceDashboard(db, second);
    assert.equal(updated.groups[0].services[0].status, "unknown");
    assert.equal(updateServiceStatuses(db, [{ id: item.id, status: "healthy" }], first.revision), false);
    const tlsExpiresAt = new Date(Date.now() + 86400000).toISOString();
    updateServiceStatuses(db, [{ id: item.id, status: "warning", tlsExpiresAt }], updated.revision);
    assert.equal(readDashboard(db).groups[0].services[0].status, "warning");
    assert.equal(publishedDashboard(readDashboard(db)).groups[0].services[0].tlsExpiresAt, tlsExpiresAt);
    const restored = restoreRevision(db, revision)!;
    assert.deepEqual(restored.groups[0].services[0].statusConfig, config);
    assert.equal(restored.groups[0].services[0].tlsExpiresAt, undefined);
  } finally {
    db.close();
  }
});

test("only administrators can configure or refresh checks and PATCH clears obsolete targets", async () => {
  const directory = mkdtempSync(path.join(tmpdir(), "dashcenter-status-"));
  const database = createDatabase(":memory:");
  const original = process.env.DEV_BYPASS_AUTH;
  delete process.env.DEV_BYPASS_AUTH;
  const app = await buildApp({ database, dataDirectory: directory, serveFrontend: false, logger: false, healthRefreshIntervalMs: false });
  try {
    const setup = await app.inject({ method: "POST", url: "/api/auth/setup", payload: { username: "admin", password: "example-password", starter: "demo" } });
    const headers = { cookie: String(setup.headers["set-cookie"]).split(";", 1)[0] };
    const groupId = readDashboard(database).groups[0].id;
    const statusConfig = { host: "lab.home.arpa", port: 22 };
    const payload = { ...service, groupId, statusSource: "tcp", statusConfig };
    assert.equal((await app.inject({ method: "POST", url: "/api/services", payload })).statusCode, 401);
    assert.equal((await app.inject({ method: "POST", url: "/api/health/refresh" })).statusCode, 401);
    const added = await app.inject({ method: "POST", url: "/api/services", payload, headers });
    assert.equal(added.statusCode, 200, added.body);
    const find = (board: DashboardData) => board.groups[0].services.find((entry) => entry.id === service.id)!;
    assert.deepEqual(find(added.json()).statusConfig, statusConfig);
    const url = "/api/services/nas";
    assert.equal((await app.inject({ method: "PATCH", url, headers, payload: { statusConfig: { ...statusConfig, port: -1 } } })).statusCode, 400);
    const ping = await app.inject({ method: "PATCH", url, headers, payload: { statusSource: "ping", statusConfig: { host: "::1" } } });
    assert.deepEqual(find(ping.json()).statusConfig, { host: "::1" });
    const http = await app.inject({ method: "PATCH", url, headers, payload: { statusSource: "http" } });
    assert.equal(find(http.json()).statusConfig, undefined);
  } finally {
    await app.close();
    database.close();
    rmSync(directory, { recursive: true, force: true });
    if (original !== undefined) process.env.DEV_BYPASS_AUTH = original;
  }
});

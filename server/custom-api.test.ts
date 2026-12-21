import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import test from "node:test";
import { fetchCustomApiWidget } from "./custom-api.js";
import { apiHeadersSchema } from "./api-headers.js";
import { createDatabase, getWidgetCredentials, readDashboard, replaceDashboard } from "./database.js";
import { buildApp } from "./index.js";
import { widgetSchema } from "./validation.js";

test("reject routing, invalid and repeated headers and credentials inside widget config", () => {
  for (const name of ["host", "Connection", "Content-Length", "proxy-Authorization", "X-Forwarded-Host", "bad name", "__proto__"]) {
    assert.equal(apiHeadersSchema.safeParse([{ name, value: "secret" }]).success, false);
  }
  assert.equal(apiHeadersSchema.safeParse([{ name: "One" }, { name: "one" }]).success, false);
  assert.equal(apiHeadersSchema.safeParse([{ name: "One", value: "a\r\nb" }]).success, false);
  assert.equal(widgetSchema.safeParse({ type: "custom-api", id: "my-api", config: { headers: {} } }).success, false);
});

test("serve projected rows, isolate cache entries and preserve single value checks", async (t) => {
  let calls = 0;
  const server = createServer((req, res) => {
    calls++;
    if (req.url === "/redirect") return res.writeHead(302, { location: "/target" }).end();
    if (req.url === "/echo") return res.end(JSON.stringify(req.headers));
    if (req.url === "/invalid") return res.end('[{"label":"x","status":"unknown"}]');
    if (req.url === "/empty") return res.end("[]");
    if (req.headers["x-key"] !== "my-secret") return res.writeHead(401).end();
    res.end(JSON.stringify({ data: [{ label: "Queue", value: req.headers.authorization === "Bearer first" ? 0 : 7, status: "ok", internal: "hidden" }] }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.close(); });
  const addr = server.address();
  assert.ok(addr && typeof addr !== "string");
  const url = "http://127.0.0.1:" + addr.port;
  const widget = widgetSchema.parse({ type: "custom-api", id: "fixture", config: { url, allowPrivateHosts: ["127.0.0.1"], mode: "list", path: "data" } });
  const auth = { authorization: "Bearer first", "x-key": "my-secret" };
  assert.deepEqual((await fetchCustomApiWidget(widget, auth)).items, [{ label: "Queue", value: 0, status: "ok" }]);
  assert.equal((await fetchCustomApiWidget(widget, { ...auth, authorization: "Bearer second" })).items?.[0].value, 7);
  await assert.rejects(fetchCustomApiWidget(widget), /401/);
  const single = { ...widget, config: { ...widget.config, mode: "single", path: "data.0.value" } };
  assert.equal((await fetchCustomApiWidget(single, auth)).value, 0);
  const at = (route: string, mode = "list") => fetchCustomApiWidget({ ...widget, config: { ...widget.config, mode, url: url + route, path: "" } }, auth);
  assert.deepEqual((await at("/empty")).items, []);
  await assert.rejects(at("/invalid"), /Invalid API/);
  await assert.rejects(at("/echo", "single"), /header value/);
  const before = calls;
  await assert.rejects(at("/redirect"));
  assert.equal(calls, before + 1);
});

test("only admins manage header names, no secrets in revisions, URL changes clear credentials", async (t) => {
  const database = createDatabase(":memory:");
  const dataDirectory = mkdtempSync(join(tmpdir(), "dashcenter-headers-"));
  const app = await buildApp({ database, dataDirectory, serveFrontend: false, logger: false, healthRefreshIntervalMs: false });
  t.after(async () => { await app.close(); database.close(); rmSync(dataDirectory, { recursive: true, force: true }); });
  const setup = await app.inject({ method: "POST", url: "/api/auth/setup", payload: { username: "admin", password: "example-password", starter: "empty" } });
  const cookie = String(setup.headers["set-cookie"]).split(";", 1)[0];
  const endpoint = "https://example.org/items";
  const config = { url: endpoint, mode: "list" };
  const id = "test-api";
  replaceDashboard(database, { ...readDashboard(database), widgets: [{ id, type: "custom-api", enabled: true, position: 0, config }] });
  const url = "/api/widgets/test-api/credentials";
  const headers = { cookie };
  const payload = { endpoint, headers: [{ name: "X-Key", value: "private-marker" }] };
  assert.ok((await app.inject({ method: "PUT", url, payload })).statusCode >= 400);
  const saved = await app.inject({ method: "PUT", url, headers, payload });
  assert.equal(saved.statusCode, 200);
  assert.deepEqual(saved.json(), { names: ["x-key"] });
  assert.deepEqual((await app.inject({ method: "GET", url, headers })).json(), saved.json());
  assert.equal((await app.inject({ method: "PUT", url, headers, payload: { ...payload, endpoint: endpoint + "/other" } })).statusCode, 409);
  const patch = (address: string) => app.inject({ method: "PATCH", url: "/api/widgets/test-api", headers, payload: { config: { ...config, label: "Example", url: address } } });
  assert.equal((await patch(endpoint)).statusCode, 200);
  assert.match(getWidgetCredentials(database, id)?.password ?? "", /private-marker/);
  assert.doesNotMatch(JSON.stringify(readDashboard(database)), /private-marker/);
  assert.doesNotMatch(JSON.stringify(database.prepare("SELECT snapshot FROM revisions").all()), /private-marker/);
  assert.equal((await patch(endpoint + "/changed")).statusCode, 200);
  assert.equal(getWidgetCredentials(database, id), undefined);
});

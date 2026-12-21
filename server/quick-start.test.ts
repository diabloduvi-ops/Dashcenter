import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { addStarterBoard, BOARD_IDS, SERVICE_CATALOG, serviceDefaults } from "../shared/quick-start.js";
import { presetSource, validRepository } from "../shared/feed-presets.js";
import { createStarterDashboard } from "./seed.js";
import { assertUniqueDashboardIds, dashboardSchema, widgetSchema } from "./validation.js";
import { publishedDashboard } from "./public-dashboard.js";
import { createDatabase, readDashboard, replaceDashboard, setWidgetCredentials } from "./database.js";
import { buildApp } from "./index.js";

test("service templates use catalog icons, editable links and independent plugin configuration", () => {
  const { icons } = JSON.parse(readFileSync(new URL("../public/assets/icon-catalog.json", import.meta.url), "utf8")) as { icons: string[] };
  for (const service of Object.values(SERVICE_CATALOG)) {
    assert.ok(icons.includes(service.icon), service.icon);
    assert.ok(service.name && service.description);
    assert.match(new URL(service.href).protocol, /^https?:$/);
  }
  const first = serviceDefaults("epic", (key) => key);
  assert.equal(first.plugin?.type, "epic-games");
  if (first.plugin) first.plugin.config.countryCode = "DE";
  assert.equal(serviceDefaults("epic", (key) => key).plugin?.config.countryCode, "SK");
});

test("each board validates, protects local links, creates a grid and is safe to apply twice", () => {
  for (const id of BOARD_IDS) {
    const data = createStarterDashboard(id);
    dashboardSchema.parse(data);
    assertUniqueDashboardIds(data);
    assert.equal(data.groups.length, 2);
    assert.ok(data.widgets.some((widget) => widget.type === "feed-reader" && presetSource(widget.config)));
    assert.equal(data.layout?.length, 3);
    assert.ok(data.settings.showClock && data.settings.showSearch);
    assert.ok(data.groups.flatMap((group) => group.services).every((service) => !service.statusCheck));
    assert.doesNotMatch(JSON.stringify(publishedDashboard(data)), /home\.arpa/);
    assert.deepEqual(addStarterBoard(data, id), data);
  }
});

test("adding a board to an existing draft preserves custom settings, links, disabled widgets and layout", () => {
  const before = createStarterDashboard("demo");
  before.settings.title = "My board";
  before.groups[0].services[0].href = SERVICE_CATALOG.youtube.href;
  before.widgets[0].enabled = false;
  const snapshot = structuredClone(before);
  const updated = addStarterBoard(before, "personal", (key) => "SK " + key);
  assert.deepEqual(before, snapshot);
  assert.deepEqual(updated.groups[0], snapshot.groups[0]);
  assert.deepEqual(updated.widgets[0], snapshot.widgets[0]);
  assert.deepEqual(updated.layout?.slice(0, before.layout?.length), snapshot.layout);
  assert.equal(updated.settings.title, "My board");
  assert.match(updated.groups[1].name, /^SK /);
  assert.equal(updated.groups.flatMap((group) => group.services).filter((entry) => entry.href === SERVICE_CATALOG.youtube.href).length, 1);
});

test("release feeds accept a public owner and repository, never a URL or credentials", () => {
  assert.equal(presetSource({ feedPreset: "github", repository: "nodejs/node" })?.url, "https://github.com/nodejs/node/releases.atom");
  for (const repository of ["https://example.org", "owner/..", "org/name?query", "org/name/sub", "org/.", "user@host/project", "", "a/%2e"]) {
    assert.equal(validRepository(repository), false);
    assert.equal(widgetSchema.safeParse({ id: "feed", type: "feed-reader", config: { feedPreset: "github", repository } }).success, false);
  }
  assert.equal(presetSource({ feedPreset: "constructor" }), undefined);
});

test("first-run boards persist, use public preset feeds and leave private sources intact", async (t) => {
  const database = createDatabase(":memory:");
  const dataDirectory = mkdtempSync(join(tmpdir(), "dashcenter-starter-"));
  const app = await buildApp({ database, dataDirectory, logger: false, serveFrontend: false, healthRefreshIntervalMs: false });
  t.after(async () => { await app.close(); database.close(); rmSync(dataDirectory, { recursive: true, force: true }); });
  const result = await app.inject({ method: "POST", url: "/api/auth/setup", payload: { username: "admin", password: "example-password", starter: "gaming" } });
  assert.equal(result.statusCode, 200);
  const data = readDashboard(database);
  assert.ok(data.groups.flatMap((group) => group.services).some((item) => item.plugin?.type === "epic-games"));
  const feed = data.widgets.find((item) => item.type === "feed-reader");
  assert.ok(feed);
  setWidgetCredentials(database, feed.id, { username: "", password: "https://example.org/private-feed" });
  const urls: string[] = [];
  const previous = globalThis.fetch;
  t.after(() => { globalThis.fetch = previous; });
  globalThis.fetch = async (input) => {
    urls.push(String(input));
    return new Response('<rss version="2.0"><channel><title>News</title><item><title>Games</title><link>https://example.org/news</link></item></channel></rss>', { headers: { "content-type": "application/rss+xml" } });
  };
  const url = "/api/widgets/feed-reader/" + feed.id;
  const response = await app.inject({ method: "GET", url });
  assert.equal(response.statusCode, 200, response.body);
  assert.doesNotMatch(response.body, /private-feed/);
  assert.deepEqual(urls, ["https://store.steampowered.com/feeds/news.xml"]);
  delete feed.config.feedPreset;
  replaceDashboard(database, data);
  assert.equal((await app.inject({ method: "GET", url })).statusCode, 200);
  assert.equal(urls[1], "https://example.org/private-feed");
});

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createDatabase, getServiceCredentials, readDashboard } from "./database.js";
import { epicGamesConfigSchema, fetchEpicGamesPlugin, parseEpicPromotions } from "./epic-games.js";
import { buildApp } from "./index.js";
import { servicePluginSchema } from "./validation.js";

const hour = 3600_000;

function listing(title: string, start: number, end: number, upcoming = false, percentage = 0) {
  const window = {
    startDate: new Date(start).toISOString(),
    endDate: new Date(end).toISOString(),
    discountSetting: { discountType: "PERCENTAGE", discountPercentage: percentage },
  };
  return {
    id: title, title, productSlug: "sample-game/home",
    keyImages: [{ type: "OfferImageWide", url: "https://cdn1.epicgames.com/offer/cover.jpg" }],
    price: { totalPrice: { discountPrice: upcoming ? 1299 : 0 } },
    promotions: { [upcoming ? "upcomingPromotionalOffers" : "promotionalOffers"]: [{ promotionalOffers: [window] }] },
  };
}

function feed(...elements: unknown[]) {
  return { data: { Catalog: { searchStore: { elements } } } };
}

test("Epic Games uses actual windows, keeps free mystery offers and sorts each list", () => {
  const now = Date.parse("2026-04-04T12:00:00Z");
  const active = listing("Today", now, now + 2 * hour);
  const next = listing("Tomorrow", now + hour, now + 2 * hour, true);
  const result = parseEpicPromotions(feed(
    null, {}, active, active, listing("Ended", now - hour, now),
    listing("First to end", now - hour, now + hour), listing("Partial", now, now + hour, false, 50),
    { ...active, id: "paid", title: "Paid", price: { totalPrice: { discountPrice: 199 } } },
    { ...listing("Mystery", now + 2 * hour, now + 3 * hour, true), productSlug: null },
    next, listing("Invalid", now + hour, now, true),
  ), now);
  assert.deepEqual(result.current.map((game) => game.title), ["First to end", "Today"]);
  assert.deepEqual(result.upcoming.map((game) => game.title), ["Tomorrow", "Mystery"]);
  assert.equal(result.current[0].storeUrl, "https://store.epicgames.com/en-US/p/sample-game");
  assert.equal(result.upcoming[1].storeUrl, "https://store.epicgames.com/en-US/free-games");
  assert.equal(result.current[0].imageUrl, "https://cdn1.epicgames.com/offer/cover.jpg");
  assert.equal(result.current[0].endsAt, new Date(now + hour).toISOString());
  assert.deepEqual(parseEpicPromotions(feed(), now), { current: [], upcoming: [] });
  assert.throws(() => parseEpicPromotions({ data: null }, now), /unavailable/);
});

test("Epic Games restricts artwork and store links and rejects invalid settings on save", () => {
  const now = Date.now();
  const offer = { ...listing("Sample", now, now + hour), productSlug: "../other",
    keyImages: [{ type: "OfferImageWide", url: "https://cdn1.epicgames.com.example.org/test.jpg" }] };
  const game = parseEpicPromotions(feed(offer), now).current[0];
  assert.equal(game.imageUrl, undefined);
  assert.equal(game.storeUrl, "https://store.epicgames.com/en-US/free-games");
  assert.equal(epicGamesConfigSchema.parse({ countryCode: "sk" }).countryCode, "SK");
  for (const config of [{ countryCode: "USA" }, { countryCode: "1?" }, { showUpcoming: "false" }, { url: "https://example.com" }]) {
    assert.equal(servicePluginSchema.safeParse({ type: "epic-games", config }).success, false);
  }
});

test("Epic Games shares requests by country and refreshes when an offer ends", async (t) => {
  const start = Date.parse("2026-07-01T10:00:00Z");
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (input: URL, init: RequestInit) => {
    const url = new URL(input);
    assert.equal(url.origin + url.pathname, "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions");
    assert.equal(url.searchParams.get("country"), url.searchParams.get("allowCountries"));
    assert.equal(init.redirect, "error");
    assert.equal(new Headers(init.headers).has("authorization"), false);
    calls.push(url.searchParams.get("country")!);
    return Response.json(feed(listing("Free", start, start + 5000), listing("Later", start + hour, start + 2 * hour, true)));
  });
  const config = { countryCode: "CZ", showUpcoming: true };
  const [all, live] = await Promise.all([fetchEpicGamesPlugin(config), fetchEpicGamesPlugin({ ...config, showUpcoming: false })]);
  assert.equal(live.upcoming.length, 0);
  assert.equal(all.upcoming.length, 1);
  assert.equal((await fetchEpicGamesPlugin(config)).current.length, 1);
  await fetchEpicGamesPlugin({ ...config, countryCode: "DE" });
  t.mock.timers.tick(5000);
  assert.equal((await fetchEpicGamesPlugin(config)).current.length, 0);
  assert.deepEqual(calls, ["CZ", "DE", "CZ"]);
});

test("Epic Games bounds responses and returns a generic error for unavailable providers", async (t) => {
  const responses = [
    new Response("private provider error", { status: 503 }),
    new Response("not JSON"),
    new Response("{}", { headers: { "content-length": String(3 * 1024 * 1024) } }),
  ];
  t.mock.method(globalThis, "fetch", async () => responses.shift());
  for (const countryCode of ["AT", "HU", "PL"]) {
    await assert.rejects(fetchEpicGamesPlugin({ countryCode, showUpcoming: true }), { message: "Epic Games promotions are unavailable. Try again later." });
  }
});

test("Epic Games routes persist the country, respect group visibility and never store a key", async (t) => {
  const dataDirectory = mkdtempSync(path.join(tmpdir(), "dashcenter-epic-"));
  const database = createDatabase(":memory:");
  const previous = process.env.DEV_BYPASS_AUTH;
  delete process.env.DEV_BYPASS_AUTH;
  const now = Date.now();
  t.mock.method(globalThis, "fetch", async () => Response.json(feed(listing("Sample", now - hour, now + hour))));
  const app = await buildApp({ database, dataDirectory, serveFrontend: false, logger: false, healthRefreshIntervalMs: false });
  try {
    const setup = await app.inject({ method: "POST", url: "/api/auth/setup", payload: { username: "admin", password: "example-password" } });
    const headers = { cookie: String(setup.headers["set-cookie"]).split(";", 1)[0] };
    const board = readDashboard(database);
    const group = board.groups[0];
    const service = group.services[0];
    const config = { countryCode: "SK", showUpcoming: true };
    service.plugin = { type: "epic-games", config, enabled: true, presentation: "expanded" };
    service.visible = true;
    group.visibility = "everyone";
    group.visible = true;
    const saved = await app.inject({ method: "PUT", url: "/api/dashboard", headers, payload: board });
    assert.equal(saved.statusCode, 200, saved.body);
    assert.deepEqual(readDashboard(database).groups[0].services[0].plugin?.config, config);
    const url = "/api/services/" + service.id + "/plugin";
    const payload = { type: "epic-games", config };
    assert.equal((await app.inject({ method: "POST", url: url + "/test", payload })).statusCode, 401);
    const testResult = await app.inject({ method: "POST", url: url + "/test", headers, payload });
    assert.deepEqual(testResult.json(), { current: 1, upcoming: 0 });
    assert.equal((await app.inject({ method: "PUT", url: url + "/credentials", headers, payload: { apiKey: "test" } })).statusCode, 409);
    assert.equal(getServiceCredentials(database, service.id, "epic-games"), undefined);
    assert.equal((await app.inject({ method: "GET", url })).json().current[0].title, "Sample");
    const hidden = await app.inject({ method: "PATCH", url: "/api/groups/" + group.id, headers, payload: { visibility: "signed-in" } });
    assert.equal(hidden.statusCode, 200);
    assert.equal((await app.inject({ method: "GET", url })).statusCode, 404);
    assert.equal((await app.inject({ method: "GET", url, headers })).statusCode, 200);
  } finally {
    await app.close();
    database.close();
    rmSync(dataDirectory, { recursive: true, force: true });
    if (previous !== undefined) process.env.DEV_BYPASS_AUTH = previous;
  }
});

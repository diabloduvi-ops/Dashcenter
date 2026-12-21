import { z } from "zod";
import type { EpicGamesOffer, EpicGamesPayload } from "../shared/types.js";
import { cacheValue } from "./bounded-cache.js";
import { readBoundedText } from "./bounded-response.js";
import { fetchWithoutRedirect } from "./credentialed-fetch.js";

export const epicGamesConfigSchema = z.strictObject({
  countryCode: z.string().trim().regex(/^[A-Za-z]{2}$/, "Enter a two-letter store country code").toUpperCase().default("SK"),
  showUpcoming: z.boolean().default(true),
});

const endpoint = "https://store-site-backend-static.ak.epicgames.com/freeGamesPromotions";
const store = "https://store.epicgames.com/en-US/";
const unavailable = "Epic Games promotions are unavailable. Try again later.";
const cache = new Map<string, { expires: number; data: EpicGamesPayload | null }>();
const pending = new Map<string, Promise<EpicGamesPayload>>();

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function rows(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.slice(0, 100).map(object) : [];
}

function artwork(value: unknown): string | undefined {
  const images = rows(value);
  for (const type of ["OfferImageWide", "DieselStoreFrontWide", "Thumbnail", "OfferImageTall"]) {
    const source = images.find((image) => image.type === type)?.url;
    if (typeof source !== "string" || source.length > 2048 || !URL.canParse(source)) continue;
    const url = new URL(source);
    if (url.protocol === "https:" && !url.port && !url.username && !url.password
      && /^(?:cdn[0-9]*\.epicgames\.com|cdn[0-9]*\.unrealengine\.com)$/.test(url.hostname)) return url.href;
  }
  return undefined;
}

function productLink(item: Record<string, unknown>): string {
  const mappings = [...rows(item.offerMappings), ...rows(object(item.catalogNs).mappings)];
  const paths = [...mappings.filter((m) => m.pageType === "productHome").map((m) => m.pageSlug), item.productSlug];
  for (const path of paths) {
    if (typeof path === "string" && /^[a-z0-9_-]{1,200}(?:\/home)?$/i.test(path)) {
      return store + "p/" + path.replace(/\/home$/, "");
    }
  }
  return store + "free-games";
}

export function parseEpicPromotions(input: unknown, now: number): EpicGamesPayload {
  const catalog = object(object(object(input).data).Catalog);
  const elements = object(catalog.searchStore).elements;
  if (!Array.isArray(elements) || rows(object(input).errors).length) throw new Error(unavailable);
  const current: EpicGamesOffer[] = [];
  const upcoming: EpicGamesOffer[] = [];
  const seen = new Set<string>();
  for (const item of rows(elements)) {
    if (typeof item.title !== "string" || !item.title.trim()) continue;
    const title = item.title.trim().slice(0, 180);
    const promotions = object(item.promotions);
    const groups = [...rows(promotions.promotionalOffers), ...rows(promotions.upcomingPromotionalOffers)];
    for (const group of groups) {
      for (const offer of rows(group.promotionalOffers)) {
        const rule = object(offer.discountSetting);
        // Epic represents a free promotional window as zero percent of the original price.
        if (rule.discountType !== "PERCENTAGE" || rule.discountPercentage !== 0) continue;
        if (typeof offer.startDate !== "string" || typeof offer.endDate !== "string") continue;
        const start = Date.parse(offer.startDate);
        const end = Date.parse(offer.endDate);
        if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end || end <= now) continue;
        const active = start <= now;
        const price = object(object(item.price).totalPrice).discountPrice;
        if (active && price !== undefined && price !== 0) continue;
        const key = JSON.stringify([item.id ?? title, start, end]);
        if (seen.has(key)) continue;
        seen.add(key);
        (active ? current : upcoming).push({
          title, storeUrl: productLink(item), imageUrl: artwork(item.keyImages),
          startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString(),
        });
      }
    }
  }
  current.sort((a, b) => a.endsAt.localeCompare(b.endsAt) || a.title.localeCompare(b.title));
  upcoming.sort((a, b) => a.startsAt.localeCompare(b.startsAt) || a.title.localeCompare(b.title));
  return { current: current.slice(0, 12), upcoming: upcoming.slice(0, 12) };
}

async function requestPromotions(country: string): Promise<EpicGamesPayload> {
  const url = new URL(endpoint);
  url.search = new URLSearchParams({ locale: "en-US", country, allowCountries: country }).toString();
  try {
    const response = await fetchWithoutRedirect(url, {
      signal: AbortSignal.timeout(8000), headers: { Accept: "application/json" },
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(unavailable);
    }
    const body = await readBoundedText(response, 2 * 1024 * 1024, unavailable);
    const now = Date.now();
    const data = parseEpicPromotions(JSON.parse(body), now);
    const expires = Math.min(now + 15 * 60_000,
      ...data.current.map((offer) => Date.parse(offer.endsAt)),
      ...data.upcoming.map((offer) => Date.parse(offer.startsAt)));
    cacheValue(cache, country, { expires, data }, 64);
    return data;
  } catch {
    cacheValue(cache, country, { expires: Date.now() + 30_000, data: null }, 64);
    throw new Error(unavailable);
  }
}

export async function fetchEpicGamesPlugin(config: unknown): Promise<EpicGamesPayload> {
  const { countryCode, showUpcoming } = epicGamesConfigSchema.parse(config);
  const saved = cache.get(countryCode);
  let data: EpicGamesPayload;
  if (saved && saved.expires > Date.now()) {
    if (!saved.data) throw new Error(unavailable);
    data = saved.data;
  } else {
    let request = pending.get(countryCode);
    if (!request) {
      if (pending.size >= 8) throw new Error(unavailable);
      request = requestPromotions(countryCode).finally(() => pending.delete(countryCode));
      pending.set(countryCode, request);
    }
    data = await request;
  }
  return showUpcoming ? data : { current: data.current, upcoming: [] };
}

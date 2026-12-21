import { z } from "zod";

// The HTTP stack owns routing, framing and connection management.
const reserved = /^(?:host|content-length|connection|transfer-encoding|upgrade|expect|keep-alive|te|trailer|accept-encoding|cookie2?|set-cookie|origin|referer|via|forwarded|x-real-ip|user-agent|constructor|prototype|__proto__|(?:proxy-|sec-|x-forwarded-).*)$/i;
const name = z.string().trim().min(1).max(80)
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/)
  .refine((value) => !reserved.test(value), "Reserved HTTP header.");
const value = z.string().min(1).max(4096).regex(/^[\x20-\x7e]+$/).refine((v) => !!v.trim());
export const apiHeadersSchema = z.array(z.object({ name, value: value.optional() }).strict()).max(12)
  .refine((rows) => new Set(rows.map((row) => row.name.toLowerCase())).size === rows.length, "Duplicate header.")
  .refine((rows) => rows.reduce((size, row) => size + row.name.length + (row.value?.length ?? 0), 0) <= 8192);

export const headerUpdate = z.object({
  endpoint: z.string().url().max(4096).refine((url) => {
    const target = URL.parse(url);
    return target && /^https?:$/.test(target.protocol) && !target.username && !target.password;
  }),
  headers: apiHeadersSchema,
}).strict();

export function storedHeaders(password?: string): Record<string, string> {
  if (!password) return {};
  const rows = apiHeadersSchema.parse(JSON.parse(password));
  return resolveHeaders(rows, {});
}

export function resolveHeaders(rows: z.infer<typeof apiHeadersSchema>, previous: Record<string, string>) {
  const resolved = rows.map(({ name, value }) => {
    const key = name.toLowerCase();
    const next = value ?? previous[key];
    if (!next) throw new Error("Missing value for a new header.");
    return { name: key, value: next };
  });
  apiHeadersSchema.parse(resolved);
  return Object.fromEntries(resolved.map((row) => [row.name, row.value])) as Record<string, string>;
}

export function encodeHeaders(headers: Record<string, string>) {
  return JSON.stringify(Object.entries(headers).map(([name, value]) => ({ name, value })));
}

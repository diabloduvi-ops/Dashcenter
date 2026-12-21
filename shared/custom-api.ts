export interface ApiListItem {
  label: string;
  value: string | number | boolean;
  status: "ok" | "warning" | "error";
}

export function apiEndpoint(config: Record<string, unknown>): string {
  return typeof config.url === "string" ? config.url : typeof config.endpoint === "string" ? config.endpoint : "";
}

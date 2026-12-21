export const FEED_PRESETS = {
  steam: { name: "Steam News", url: "https://store.steampowered.com/feeds/news.xml" },
  pcgamer: { name: "PC Gamer", url: "https://www.pcgamer.com/rss/" },
  linux: { name: "GamingOnLinux", url: "https://www.gamingonlinux.com/article_rss.php" },
  technology: { name: "The Verge", url: "https://www.theverge.com/rss/index.xml" },
  github: { name: "GitHub releases", url: "" },
};

export type FeedPreset = keyof typeof FEED_PRESETS;

export function isFeedPreset(value: unknown): value is FeedPreset {
  return typeof value === "string" && Object.hasOwn(FEED_PRESETS, value);
}

export function validRepository(value: unknown): value is string {
  return typeof value === "string" && /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?\/[a-z\d_.-]{1,100}$/i.test(value)
    && !/\/\.{1,2}$/.test(value);
}

// Only a preset ID and a public repository slug belong in configuration.
// User-entered feed URLs continue to use the private credential store.
export function presetSource(config: Record<string, unknown>) {
  const id = config.feedPreset;
  if (!isFeedPreset(id)) return undefined;
  if (id !== "github") return { id, ...FEED_PRESETS[id] };
  const repo = config.repository;
  if (!validRepository(repo)) return undefined;
  return { id, name: repo, url: "https://github.com/" + repo + "/releases.atom" };
}

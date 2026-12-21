import { reconcileDashboardGrid } from "./dashboard-grid.js";
import { createClientId } from "./id.js";
import type { DashboardData, DashboardGroup, DashboardService, DashboardWidget } from "./types.js";
import { defaultWidgetConfig, synchronizeLegacyWidgetSettings } from "./widgets.js";
import { presetSource, type FeedPreset } from "./feed-presets.js";

function link(name: string, href: string, icon: string, description: string) {
  return { name, href, icon: icon + ".png", description };
}

export const SERVICE_CATALOG = {
  gmail: link("Gmail", "https://mail.google.com/", "gmail", "Email inbox"),
  messenger: link("Messenger", "https://www.messenger.com/", "facebook-messenger", "Messages and calls"),
  calendar: link("Google Calendar", "https://calendar.google.com/", "google-calendar", "Events and reminders"),
  drive: link("Google Drive", "https://drive.google.com/", "google-drive", "Files and documents"),
  photos: link("Google Photos", "https://photos.google.com/", "google-photos", "Photo library"),
  github: link("GitHub", "https://github.com/", "github", "Code and projects"),
  wikipedia: link("Wikipedia", "https://www.wikipedia.org/", "wikipedia", "Encyclopedia"),
  proxmox: link("Proxmox VE", "https://proxmox.home.arpa:8006/", "proxmox", "Virtual machines"),
  synology: link("Synology DSM", "https://nas.home.arpa:5001/", "synology-dsm", "Network storage"),
  pfsense: link("pfSense", "https://router.home.arpa/", "pfsense", "Firewall and routing"),
  vaultwarden: link("Vaultwarden", "https://vault.home.arpa/", "vaultwarden", "Password vault"),
  portainer: link("Portainer", "https://portainer.home.arpa:9443/", "portainer", "Container management"),
  homeassistant: link("Home Assistant", "http://homeassistant.home.arpa:8123/", "home-assistant", "Home automation"),
  jellyfin: link("Jellyfin", "http://jellyfin.home.arpa:8096/", "jellyfin", "Personal media library"),
  plex: link("Plex", "https://app.plex.tv/", "plex", "Media player"),
  youtube: link("YouTube", "https://www.youtube.com/", "youtube", "Videos and channels"),
  netflix: link("Netflix", "https://www.netflix.com/", "netflix", "Movies and series"),
  music: link("YouTube Music", "https://music.youtube.com/", "youtube-music", "Music and playlists"),
  spotify: link("Spotify", "https://open.spotify.com/", "spotify", "Music and podcasts"),
  steam: link("Steam", "https://store.steampowered.com/", "steam", "PC games"),
  epic: link("Epic Games", "https://store.epicgames.com/free-games", "epic-games", "Epic Games free games"),
  discord: link("Discord", "https://discord.com/app", "discord", "Community chat"),
  twitch: link("Twitch", "https://www.twitch.tv/", "twitch", "Live streams"),
};

export type ServiceTemplate = keyof typeof SERVICE_CATALOG;
type Translate = (key: string) => string;

export function serviceDefaults(key: ServiceTemplate, t: Translate) {
  const item = SERVICE_CATALOG[key];
  const plugin: DashboardService["plugin"] = key === "epic" ? {
    enabled: true, type: "epic-games", presentation: "expanded", config: { countryCode: "SK", showUpcoming: true },
  } : undefined;
  return { ...item, description: t(item.description), plugin };
}

export const BOARD_IDS = ["personal", "homelab", "media", "gaming"] as const;
export type BoardId = typeof BOARD_IDS[number];
type Board = {
  title: string;
  groups: Array<[string, ServiceTemplate[]]>;
  feed: FeedPreset;
  repository?: string;
};

export const STARTER_BOARDS: Record<BoardId, Board> = {
  personal: {
    title: "Personal",
    groups: [["Daily essentials", ["gmail", "messenger", "calendar", "drive"]], ["Explore", ["photos", "youtube", "wikipedia"]]],
    feed: "technology",
  },
  homelab: {
    title: "Homelab",
    groups: [["Infrastructure", ["proxmox", "synology", "portainer"]], ["Home network", ["pfsense", "vaultwarden", "homeassistant"]]],
    feed: "github", repository: "diabloduvi-ops/Dashcenter",
  },
  media: {
    title: "Media",
    groups: [["Watch", ["youtube", "netflix", "plex", "jellyfin"]], ["Listen", ["spotify", "music"]]],
    feed: "technology",
  },
  gaming: {
    title: "Gaming",
    groups: [["Game stores", ["steam", "epic"]], ["Community", ["discord", "twitch"]]],
    feed: "steam",
  },
};

export function addStarterBoard(data: DashboardData, id: BoardId, t: Translate = (key) => key): DashboardData {
  const board = STARTER_BOARDS[id];
  const groups = [...data.groups];
  const widgets = [...data.widgets];
  const existing = new Set(groups.flatMap((group) => group.services.map((service) => service.href)));
  for (const [title, entries] of board.groups) {
    const groupId = createClientId("group");
    const services: DashboardService[] = [];
    for (const key of entries) {
      const item = serviceDefaults(key, t);
      if (existing.has(item.href)) continue;
      existing.add(item.href);
      services.push({
        ...item, id: createClientId("service"), groupId, position: services.length, visible: true,
        dockerServer: "", container: "", statusCheck: false, status: "unknown", statusSource: "http",
      });
    }
    if (!services.length) continue;
    const local = services.some((item) => new URL(item.href).hostname.endsWith(".home.arpa"));
    const group: DashboardGroup = {
      id: groupId, name: t(title), services, icon: "", visible: true, visibility: local ? "signed-in" : "everyone",
      position: groups.length, columnStart: 0, columnSpan: services.length > 2 ? 2 : 1, gapBefore: 0, direction: "horizontal",
    };
    groups.push(group);
  }

  function append(type: DashboardWidget["type"], options: Record<string, unknown> = {}) {
    widgets.push({ type, id: createClientId("widget"), position: widgets.length, enabled: true,
      config: { ...defaultWidgetConfig(type, data.settings), ...options } });
  }
  for (const type of ["search", "clock"] as const) {
    if (!widgets.some((widget) => widget.type === type)) append(type);
  }
  const feed = { feedPreset: board.feed, ...(board.repository ? { repository: board.repository } : {}) };
  const source = presetSource(feed);
  if (source && !widgets.some((item) => item.type === "feed-reader" && presetSource(item.config)?.url === source.url)) {
    append("feed-reader", { ...feed, label: source.name, mode: board.repository ? "releases" : "articles", maxAgeDays: 0 });
  }

  return {
    ...data, groups, widgets,
    settings: synchronizeLegacyWidgetSettings(data.settings, widgets),
    layout: reconcileDashboardGrid(data.layout, groups, widgets, data.settings.columns),
  };
}

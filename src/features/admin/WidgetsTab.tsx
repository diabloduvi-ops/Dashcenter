import { FEED_PRESETS, isFeedPreset, presetSource, validRepository } from "../../../shared/feed-presets";
import { useTranslation } from "../../i18n/context";
import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Blocks,
  CalendarDays,
  Clapperboard,
  CloudSun,
  Clock3,
  Container,
  Gauge,
  Network,
  Plus,
  Rss,
  Search,
  ServerCog,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  Webhook,
  X,
} from "lucide-react";
import { createClientId } from "../../../shared/id";
import type { DashboardData, DashboardWidget } from "../../../shared/types";
import {
  dashboardWidgetPlacement,
  defaultWidgetConfig,
  moveDashboardWidget,
  normalizeWidgetPositions,
  orderDashboardWidgets,
  SINGLETON_WIDGET_TYPES,
  synchronizeLegacyWidgetSettings,
  type DashboardWidgetType,
} from "../../../shared/widgets";
import { api } from "../../lib/api";
import { apiEndpoint } from "../../../shared/custom-api";
import { ApiHeaders } from "./ApiHeaders";
import { Button, EmptyState, Field, IconButton, Notice, Panel, SelectField, Switch, ToggleRow } from "./ui";

interface WidgetsTabProps {
  data: DashboardData;
  onCommit: (next: DashboardData, message?: string) => Promise<void>;
}

const widgetMeta: Record<DashboardWidgetType, { title: string; description: string; icon: typeof Search }> = {
  search: { title: "Search", description: "Instantly filter services or search the web.", icon: Search },
  clock: { title: "Clock & date", description: "A compact local date and time display.", icon: Clock3 },
  weather: { title: "Weather", description: "Current weather for a fixed location.", icon: CloudSun },
  "system-resources": { title: "This server", description: "CPU, memory, disk and uptime without another monitoring service.", icon: ServerCog },
  "service-availability": { title: "Service availability", description: "Online, down, checking and unknown service counts with a problem list.", icon: ShieldCheck },
  "server-health": { title: "Server health", description: "A detailed CPU, memory, disk and uptime card for the dashboard board.", icon: Gauge },
  "service-health": { title: "Service health", description: "Status totals and services that need attention, using the existing health checks.", icon: ShieldCheck },
  "media-activity": { title: "Now playing", description: "Detailed Jellyfin and Plex sessions with progress, client and optional artwork.", icon: Clapperboard },
  "network-traffic": { title: "Network traffic", description: "Live download, upload and bounded history from a configured MikroTik interface.", icon: Network },
  docker: { title: "Docker status", description: "A live summary of monitored Docker services.", icon: Container },
  "custom-api": { title: "Custom API", description: "Display a value or a status list from a JSON endpoint.", icon: Webhook },
  "calendar-agenda": { title: "Calendar agenda", description: "Upcoming events from a private iCalendar feed.", icon: CalendarDays },
  "feed-reader": { title: "RSS & releases", description: "News or software releases from an RSS or Atom feed.", icon: Rss },
  beszel: { title: "Beszel", description: "Live systems and resource metrics from Beszel.", icon: Activity },
};

const widgetTypes = (Object.keys(widgetMeta) as DashboardWidgetType[]).filter((type) => type !== "beszel");
const catalogGroups = [
  {
    placement: "topbar" as const,
    eyebrow: "Top bar",
    title: "Compact at-a-glance widgets",
    description: "Small modules that stay visible beside search, time and weather.",
  },
  {
    placement: "dashboard" as const,
    eyebrow: "Dashboard",
    title: "Larger content cards",
    description: "Rich cards that can be placed and resized beside service groups in the shared board.",
  },
];

function widgetTitle(widget: DashboardWidget, t: (key: string) => string = (key) => key): string {
  if (widget.type !== "custom-api" && widget.type !== "calendar-agenda" && widget.type !== "feed-reader" && widget.type !== "media-activity" && widget.type !== "network-traffic" && widget.type !== "beszel") return t(widgetMeta[widget.type].title);
  const label = widget.config.label;
  return typeof label === "string" && label.trim() ? label.trim() : t(widgetMeta[widget.type].title);
}

export function WidgetsTab({ data, onCommit }: WidgetsTabProps) {
  const t = useTranslation();
  const orderedWidgets = useMemo(() => orderDashboardWidgets(data.widgets), [data.widgets]);
  const [selectedId, setSelectedId] = useState(orderedWidgets[0]?.id ?? "");
  const [configDraft, setConfigDraft] = useState<Record<string, unknown>>(orderedWidgets[0]?.config ?? {});
  const [showCatalog, setShowCatalog] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState("");
  const [busy, setBusy] = useState(false);
  const [beszelUsername, setBeszelUsername] = useState("");
  const [beszelPassword, setBeszelPassword] = useState("");
  const [beszelPasswordConfigured, setBeszelPasswordConfigured] = useState(false);
  const [beszelSystems, setBeszelSystems] = useState<Array<{ id: string; name: string; status: string }>>([]);
  const [beszelState, setBeszelState] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [beszelMessage, setBeszelMessage] = useState("");
  const [calendarFeedUrl, setCalendarFeedUrl] = useState("");
  const [calendarFeedConfigured, setCalendarFeedConfigured] = useState(false);
  const [calendarState, setCalendarState] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [calendarMessage, setCalendarMessage] = useState("");
  const invalidFeed = configDraft.feedPreset === "github" && !validRepository(configDraft.repository);
  const [readerFeedUrl, setReaderFeedUrl] = useState("");
  const [readerFeedName, setReaderFeedName] = useState("");
  const [readerSources, setReaderSources] = useState<Array<{ id: string; name: string }>>([]);
  const [readerState, setReaderState] = useState<"idle" | "loading" | "success" | "error">("idle");
  const [readerMessage, setReaderMessage] = useState("");
  const selected = orderedWidgets.find((widget) => widget.id === selectedId) ?? orderedWidgets[0];
  const selectedIndex = selected ? orderedWidgets.findIndex((widget) => widget.id === selected.id) : -1;
  const selectedPlacementWidgets = selected
    ? orderedWidgets.filter((widget) => dashboardWidgetPlacement(widget.type) === dashboardWidgetPlacement(selected.type))
    : [];
  const selectedPlacementIndex = selected
    ? selectedPlacementWidgets.findIndex((widget) => widget.id === selected.id)
    : -1;
  const mediaServices = useMemo(() => data.groups.flatMap((group) => group.services
    .filter((service) => service.visible && service.plugin?.enabled && (service.plugin.type === "jellyfin" || service.plugin.type === "plex"))
    .map((service) => ({ service, groupName: group.name }))), [data.groups]);
  const selectedMediaServiceIds = Array.isArray(configDraft.serviceIds)
    ? configDraft.serviceIds.filter((value): value is string => typeof value === "string")
    : [];
  const mikrotikServices = useMemo(() => data.groups.flatMap((group) => group.services
    .filter((service) => service.visible && service.plugin?.enabled && service.plugin.type === "mikrotik")
    .map((service) => ({ service, groupName: group.name }))), [data.groups]);
  const selectedMikrotikService = mikrotikServices.find(({ service }) => service.id === String(configDraft.serviceId ?? ""))?.service;

  useEffect(() => {
    if (!selectedId || data.widgets.some((widget) => widget.id === selectedId)) return;
    const next = orderDashboardWidgets(data.widgets)[0];
    setSelectedId(next?.id ?? "");
    setConfigDraft({ ...(next?.config ?? {}) });
  }, [data.widgets, selectedId]);

  useEffect(() => {
    if (!selected || selected.type !== "beszel") {
      setBeszelUsername("");
      setBeszelPassword("");
      setBeszelPasswordConfigured(false);
      setBeszelSystems([]);
      setBeszelState("idle");
      setBeszelMessage("");
      return;
    }
    let active = true;
    setBeszelPassword("");
    setBeszelState("loading");
    api<{ username: string; passwordConfigured: boolean }>(`/api/widgets/${encodeURIComponent(selected.id)}/credentials`)
      .then((credentials) => {
        if (!active) return;
        setBeszelUsername(credentials.username);
        setBeszelPasswordConfigured(credentials.passwordConfigured);
        setBeszelState("idle");
      })
      .catch((error) => {
        if (!active) return;
        setBeszelState("error");
        setBeszelMessage(error instanceof Error ? error.message : "Could not load Beszel credentials.");
      });
    return () => { active = false; };
  }, [selected?.id, selected?.type]);

  useEffect(() => {
    if (!selected || selected.type !== "feed-reader") {
      setReaderFeedUrl("");
      setReaderFeedName("");
      setReaderSources([]);
      setReaderState("idle");
      setReaderMessage("");
      return;
    }
    let active = true;
    setReaderFeedUrl("");
    setReaderState("loading");
    api<{ feedConfigured: boolean; sources: Array<{ id: string; name: string }> }>(`/api/widgets/${encodeURIComponent(selected.id)}/credentials`)
      .then((credentials) => {
        if (!active) return;
        setReaderSources(credentials.sources);
        setReaderState("idle");
      })
      .catch((error) => {
        if (!active) return;
        setReaderState("error");
        setReaderMessage(error instanceof Error ? error.message : "Could not load feed settings.");
      });
    return () => { active = false; };
  }, [selected?.id, selected?.type]);

  useEffect(() => {
    if (!selected || selected.type !== "calendar-agenda") {
      setCalendarFeedUrl("");
      setCalendarFeedConfigured(false);
      setCalendarState("idle");
      setCalendarMessage("");
      return;
    }
    let active = true;
    setCalendarFeedUrl("");
    setCalendarState("loading");
    api<{ feedConfigured: boolean }>(`/api/widgets/${encodeURIComponent(selected.id)}/credentials`)
      .then((credentials) => {
        if (!active) return;
        setCalendarFeedConfigured(credentials.feedConfigured);
        setCalendarState("idle");
      })
      .catch((error) => {
        if (!active) return;
        setCalendarState("error");
        setCalendarMessage(error instanceof Error ? error.message : "Could not load calendar settings.");
      });
    return () => { active = false; };
  }, [selected?.id, selected?.type]);

  async function commitWidgets(widgets: DashboardWidget[], message: string) {
    const normalized = normalizeWidgetPositions(widgets);
    setBusy(true);
    try {
      await onCommit({
        ...data,
        widgets: normalized,
        settings: synchronizeLegacyWidgetSettings(data.settings, normalized),
      }, message);
    } finally {
      setBusy(false);
    }
  }

  function choose(widget: DashboardWidget) {
    setSelectedId(widget.id);
    setConfigDraft({ ...widget.config });
    setPendingDeleteId("");
  }

  async function addWidget(type: DashboardWidgetType) {
    if (SINGLETON_WIDGET_TYPES.has(type) && data.widgets.some((widget) => widget.type === type)) return;
    const widget: DashboardWidget = {
      id: createClientId("widget"),
      type,
      enabled: true,
      position: data.widgets.length,
      config: defaultWidgetConfig(type, data.settings),
    };
    setSelectedId(widget.id);
    setConfigDraft({ ...widget.config });
    setShowCatalog(false);
    await commitWidgets([...data.widgets, widget], `${widgetMeta[type].title} widget added`);
  }

  async function toggleWidget(widget: DashboardWidget, enabled: boolean) {
    await commitWidgets(
      data.widgets.map((item) => item.id === widget.id ? { ...item, enabled } : item),
      `${widgetTitle(widget, t)} ${enabled ? "enabled" : "disabled"}`,
    );
  }

  async function saveConfig() {
    if (!selected) return;
    const widgets = data.widgets.map((widget) => (
      widget.id === selected.id ? { ...widget, config: { ...configDraft } } : widget
    ));
    await commitWidgets(widgets, `${widgetTitle({ ...selected, config: configDraft })} settings saved`);
    if (selected.type === "beszel") {
      setBeszelState("loading");
      try {
        const credentials = await api<{ username: string; passwordConfigured: boolean }>(
          `/api/widgets/${encodeURIComponent(selected.id)}/credentials`,
          {
            method: "PUT",
            body: JSON.stringify({ username: beszelUsername, ...(beszelPassword ? { password: beszelPassword } : {}) }),
          },
        );
        setBeszelPassword("");
        setBeszelPasswordConfigured(credentials.passwordConfigured);
        setBeszelState("success");
        setBeszelMessage("Beszel settings and credentials saved.");
      } catch (error) {
        setBeszelState("error");
        setBeszelMessage(error instanceof Error ? error.message : "Could not save Beszel credentials.");
      }
    }
    if (selected.type === "calendar-agenda") {
      setCalendarState("loading");
      try {
        const credentials = await api<{ feedConfigured: boolean }>(
          `/api/widgets/${encodeURIComponent(selected.id)}/credentials`,
          {
            method: "PUT",
            body: JSON.stringify(calendarFeedUrl ? { feedUrl: calendarFeedUrl } : {}),
          },
        );
        setCalendarFeedUrl("");
        setCalendarFeedConfigured(credentials.feedConfigured);
        setCalendarState("success");
        setCalendarMessage("Calendar settings saved.");
      } catch (error) {
        setCalendarState("error");
        setCalendarMessage(error instanceof Error ? error.message : "Could not save the calendar feed.");
      }
    }
    if (selected.type === "feed-reader" && !configDraft.feedPreset) {
      setReaderState("loading");
      try {
        const credentials = await api<{ feedConfigured: boolean; sources: Array<{ id: string; name: string }> }>(
          `/api/widgets/${encodeURIComponent(selected.id)}/credentials`,
          {
            method: "PUT",
            body: JSON.stringify(readerFeedUrl ? { add: { name: readerFeedName, feedUrl: readerFeedUrl } } : {}),
          },
        );
        setReaderFeedUrl("");
        setReaderFeedName("");
        setReaderSources(credentials.sources);
        setReaderState("success");
        setReaderMessage("Feed settings saved.");
      } catch (error) {
        setReaderState("error");
        setReaderMessage(error instanceof Error ? error.message : "Could not save the feed.");
      }
    }
  }

  async function removeReaderSource(id: string) {
    if (!selected || selected.type !== "feed-reader") return;
    setReaderState("loading");
    try {
      const credentials = await api<{ feedConfigured: boolean; sources: Array<{ id: string; name: string }> }>(
        `/api/widgets/${encodeURIComponent(selected.id)}/credentials`,
        { method: "PUT", body: JSON.stringify({ removeId: id }) },
      );
      setReaderSources(credentials.sources);
      setReaderState("success");
      setReaderMessage("Feed removed.");
    } catch (error) {
      setReaderState("error");
      setReaderMessage(error instanceof Error ? error.message : "Could not remove the feed.");
    }
  }

  async function testBeszel() {
    if (!selected || selected.type !== "beszel") return;
    setBeszelState("loading");
    setBeszelMessage("");
    try {
      const result = await api<{ systems: Array<{ id: string; name: string; status: string }>; total: number; up: number }>(
        `/api/widgets/beszel/${encodeURIComponent(selected.id)}/test`,
        {
          method: "POST",
          body: JSON.stringify({
            config: {
              url: String(configDraft.url ?? ""),
              version: Number(configDraft.version ?? 2),
              systemId: String(configDraft.systemId ?? ""),
            },
            credentials: {
              username: beszelUsername,
              ...(beszelPassword ? { password: beszelPassword } : {}),
            },
          }),
        },
      );
      setBeszelSystems(result.systems);
      setBeszelState("success");
      setBeszelMessage(`Connected to Beszel: ${result.up} of ${result.total} systems are up.`);
    } catch (error) {
      setBeszelState("error");
      setBeszelMessage(error instanceof Error ? error.message : "Could not connect to Beszel.");
    }
  }

  async function testCalendar() {
    if (!selected || selected.type !== "calendar-agenda") return;
    setCalendarState("loading");
    setCalendarMessage("");
    try {
      const result = await api<{ calendarName: string; upcoming: number; hasMore: boolean }>(
        `/api/widgets/calendar-agenda/${encodeURIComponent(selected.id)}/test`,
        {
          method: "POST",
          body: JSON.stringify({
            config: {
              label: String(configDraft.label ?? "Agenda"),
              daysAhead: Number(configDraft.daysAhead ?? 14),
              maxEvents: Number(configDraft.maxEvents ?? 8),
            },
            credentials: calendarFeedUrl ? { feedUrl: calendarFeedUrl } : {},
          }),
        },
      );
      setCalendarState("success");
      const calendarName = result.calendarName ? ` “${result.calendarName}”` : "";
      const more = result.hasMore ? "+" : "";
      setCalendarMessage(`Connected to calendar${calendarName}: ${result.upcoming}${more} upcoming events loaded.`);
    } catch (error) {
      setCalendarState("error");
      setCalendarMessage(error instanceof Error ? error.message : "Could not connect to the calendar feed.");
    }
  }

  async function testFeedReader() {
    if (!selected || selected.type !== "feed-reader") return;
    setReaderState("loading");
    setReaderMessage("");
    try {
      const result = await api<{ feedTitle: string; items: number; hasMore: boolean }>(
        `/api/widgets/feed-reader/${encodeURIComponent(selected.id)}/test`,
        {
          method: "POST",
          body: JSON.stringify({
            config: {
              label: String(configDraft.label ?? "Latest news"),
              mode: configDraft.mode === "releases" ? "releases" : "articles",
              feedPreset: configDraft.feedPreset,
              repository: configDraft.repository,
              maxItems: Number(configDraft.maxItems ?? 6),
              maxAgeDays: Number(configDraft.maxAgeDays ?? 30),
              showImages: configDraft.showImages !== false,
            },
            credentials: !configDraft.feedPreset && readerFeedUrl ? { add: { name: readerFeedName, feedUrl: readerFeedUrl } } : {},
          }),
        },
      );
      setReaderState("success");
      const feedTitle = result.feedTitle ? ` “${result.feedTitle}”` : "";
      const more = result.hasMore ? "+" : "";
      setReaderMessage(`Connected to feed${feedTitle}: ${result.items}${more} items loaded.`);
    } catch (error) {
      setReaderState("error");
      setReaderMessage(error instanceof Error ? error.message : "Could not connect to the feed.");
    }
  }

  async function moveSelected(direction: -1 | 1) {
    if (!selected) return;
    await commitWidgets(moveDashboardWidget(data.widgets, selected.id, direction), t("Widget order updated"));
  }

  async function deleteSelected() {
    if (!selected) return;
    const remaining = orderedWidgets.filter((widget) => widget.id !== selected.id);
    const next = remaining[Math.min(selectedIndex, Math.max(0, remaining.length - 1))];
    setSelectedId(next?.id ?? "");
    setConfigDraft({ ...(next?.config ?? {}) });
    setPendingDeleteId("");
    await commitWidgets(remaining, `${widgetTitle(selected)} widget deleted`);
  }

  function renderWidgetCard(widget: DashboardWidget) {
    const meta = widgetMeta[widget.type];
    const Icon = meta.icon;
    return (
      <article
        key={widget.id}
        className={`admin-widget-card ${selected?.id === widget.id ? "admin-widget-card--active" : ""}`}
      >
        <div className="admin-widget-card__top">
          <button type="button" className="admin-widget-card__select" onClick={() => choose(widget)} aria-pressed={selected?.id === widget.id}>
            <span className="admin-widget-card__icon"><Icon size={20} /></span>
          </button>
          <Switch checked={widget.enabled} onChange={(enabled) => void toggleWidget(widget, enabled)} label={`${widgetTitle(widget, t)} widget`} disabled={busy} />
        </div>
        <button type="button" className="admin-widget-card__body" onClick={() => choose(widget)} aria-label={`${t("Configure widget")} · ${widgetTitle(widget, t)}`}>
          <strong>{widgetTitle(widget, t)}</strong>
          <p>{t(meta.description)}</p>
          <span className="admin-widget-card__configure"><SlidersHorizontal size={14} /> {t("Configure")}</span>
        </button>
      </article>
    );
  }

  return (
    <div className="admin-widgets-workspace">
      <header className="admin-widgets-workspace__topbar">
        <span><h1>{t("Widgets")}</h1><small>{t("Configure information in the top bar and on the dashboard.")}</small></span>
        <Button variant={showCatalog ? "secondary" : "primary"} onClick={() => setShowCatalog((visible) => !visible)} disabled={busy}>
          {showCatalog ? <X size={16} /> : <Plus size={16} />}
          {showCatalog ? t("Close catalog") : t("Add widget")}
        </Button>
      </header>

      <div className="admin-widgets-content">
      <p className="admin-widgets-note">{t("Native provider plugins now belong to Services. Use this workspace for top bar and dashboard widgets.")}</p>
      {showCatalog ? (
        <section className="admin-widget-catalog" aria-label={t("Widget catalog")}>
          <header><span><small>{t("Widget catalog")}</small><strong>{t("Choose where it belongs")}</strong></span><p>{t("Top bar widgets stay compact. Dashboard widgets have room for richer visual cards.")}</p></header>
          <div className="admin-widget-catalog__groups">
            {catalogGroups.map((group) => (
              <section className="admin-widget-catalog__group" key={group.placement}>
                <header><span><small>{t(group.eyebrow)}</small><strong>{t(group.title)}</strong></span><p>{t(group.description)}</p></header>
                <div className="admin-widget-catalog__grid">
                  {widgetTypes.filter((type) => dashboardWidgetPlacement(type) === group.placement).map((type) => {
                    const meta = widgetMeta[type];
                    const Icon = meta.icon;
                    const alreadyAdded = SINGLETON_WIDGET_TYPES.has(type) && data.widgets.some((widget) => widget.type === type);
                    return (
                      <button key={type} type="button" onClick={() => void addWidget(type)} disabled={busy || alreadyAdded}>
                        <span><Icon size={19} /></span>
                        <span><strong>{t(meta.title)}</strong><small>{alreadyAdded ? t("Already added") : t(meta.description)}</small></span>
                        {alreadyAdded ? <span className="admin-widget-catalog__added">{t("Added")}</span> : <Plus size={16} />}
                      </button>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        </section>
      ) : null}

      <div className="admin-widget-layout">
        <div className="admin-widget-sections">
          {catalogGroups.map((group) => {
            const widgets = orderedWidgets.filter((widget) => dashboardWidgetPlacement(widget.type) === group.placement);
            return (
              <section className="admin-widget-section" key={group.placement} aria-labelledby={`widget-section-${group.placement}`}>
                <header>
                  <span><small>{t(group.eyebrow)}</small><strong id={`widget-section-${group.placement}`}>{t(group.title)}</strong></span>
                  <span>{widgets.length} configured</span>
                </header>
                <div className="admin-widget-grid">
                  {widgets.map(renderWidgetCard)}
                  {widgets.length === 0 ? (
                    <EmptyState icon={<Blocks size={20} />} title={`No ${group.eyebrow.toLocaleLowerCase()} widgets`}>
                      {t("Open the catalog to add one.")}
                    </EmptyState>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>

        <Panel
          className="admin-widget-settings"
          title={selected ? widgetTitle(selected, t) : t("Widget settings")}
          description={selected ? t("Changes apply to this widget only.") : t("Select or add a widget to configure it.")}
          action={selected ? (
            <span className="admin-widget-order-actions">
              <IconButton label={t("Move widget up")} onClick={() => void moveSelected(-1)} disabled={busy || selectedPlacementIndex <= 0}><ArrowUp size={15} /></IconButton>
              <IconButton label={t("Move widget down")} onClick={() => void moveSelected(1)} disabled={busy || selectedPlacementIndex >= selectedPlacementWidgets.length - 1}><ArrowDown size={15} /></IconButton>
            </span>
          ) : undefined}
        >
          {selected ? (
            <div className="admin-stacked-form">
              {selected.type === "weather" ? (
                <>
                  <Field label={t("Location label")} value={String(configDraft.label ?? data.settings.weatherLabel)} onChange={(event) => setConfigDraft({ ...configDraft, label: event.target.value })} placeholder={t("Your city")} />
                  <div className="admin-form-grid">
                    <Field label={t("Latitude")} type="number" step="any" min={-90} max={90} value={String(configDraft.latitude ?? data.settings.weatherLatitude)} onChange={(event) => setConfigDraft({ ...configDraft, latitude: Number(event.target.value) })} />
                    <Field label={t("Longitude")} type="number" step="any" min={-180} max={180} value={String(configDraft.longitude ?? data.settings.weatherLongitude)} onChange={(event) => setConfigDraft({ ...configDraft, longitude: Number(event.target.value) })} />
                  </div>
                </>
              ) : null}
              {selected.type === "search" ? (
                <SelectField label={t("Search provider")} value={String(configDraft.provider ?? "internal")} onChange={(provider) => setConfigDraft({ ...configDraft, provider })}>
                  <option value="internal">{t("Dashboard services")}</option>
                  <option value="google">Google</option>
                  <option value="duckduckgo">DuckDuckGo</option>
                </SelectField>
              ) : null}
              {selected.type === "clock" ? (
                <SelectField label={t("Clock format")} value={String(configDraft.format ?? "24h")} onChange={(format) => setConfigDraft({ ...configDraft, format })}>
                  <option value="24h">24-hour</option>
                  <option value="12h">12-hour</option>
                </SelectField>
              ) : null}
              {selected.type === "system-resources" ? (
                <>
                  <SelectField label={t("Refresh interval")} value={Number(configDraft.refreshSeconds ?? 5)} onChange={(refreshSeconds) => setConfigDraft({ ...configDraft, refreshSeconds: Number(refreshSeconds) })}>
                    <option value={5}>{t("Every 5 seconds")}</option>
                    <option value={10}>{t("Every 10 seconds")}</option>
                    <option value={30}>{t("Every 30 seconds")}</option>
                  </SelectField>
                  <Notice kind="success">{t("No connection or credentials needed. Dashcenter reads aggregate CPU, memory, disk and uptime values from its host.")}</Notice>
                </>
              ) : null}
              {selected.type === "service-availability" ? (
                <Notice kind="success">{t("No connection or credentials needed. This widget summarizes visible services that have a status indicator enabled and opens a list of services that need attention.")}</Notice>
              ) : null}
              {selected.type === "server-health" ? (
                <>
                  <SelectField label={t("Refresh interval")} value={Number(configDraft.refreshSeconds ?? 5)} onChange={(refreshSeconds) => setConfigDraft({ ...configDraft, refreshSeconds: Number(refreshSeconds) })}>
                    <option value={5}>{t("Every 5 seconds")}</option>
                    <option value={10}>{t("Every 10 seconds")}</option>
                    <option value={30}>{t("Every 30 seconds")}</option>
                  </SelectField>
                  <SelectField label={t("Docker containers")} value={String(configDraft.dockerConnectionId ?? "")} onChange={(dockerConnectionId) => setConfigDraft({ ...configDraft, dockerConnectionId })}>
                    <option value="">{t("Automatic when one connection is enabled")}</option>
                    <option value="none">{t("Do not include Docker containers")}</option>
                    {data.connections.filter((connection) => connection.enabled).map((connection) => <option key={connection.id} value={connection.id}>{connection.name}</option>)}
                  </SelectField>
                  <Notice kind="success">{t("No credentials needed. Host trends are kept in memory for up to 24 hours during the current Dashcenter run. Docker counts appear only when the selected connection responds.")}</Notice>
                </>
              ) : null}
              {selected.type === "service-health" ? (
                <Notice kind="success">{t("No credentials or duplicate checks needed. This dashboard card uses the same monitored-service summary as the Service availability top-bar module.")}</Notice>
              ) : null}
              {selected.type === "media-activity" ? (
                <>
                  <Field label={t("Label")} value={String(configDraft.label ?? "Now playing")} onChange={(event) => setConfigDraft({ ...configDraft, label: event.target.value })} placeholder={t("Now playing")} />
                  <div className="admin-toggle-list" aria-label={t("Media services")}>
                    {mediaServices.map(({ service, groupName }) => (
                      <ToggleRow
                        key={service.id}
                        title={service.name}
                        description={`${groupName} · ${service.plugin?.type === "jellyfin" ? "Jellyfin" : "Plex"}`}
                        checked={selectedMediaServiceIds.includes(service.id)}
                        onChange={(checked) => setConfigDraft({
                          ...configDraft,
                          serviceIds: checked
                            ? [...selectedMediaServiceIds, service.id]
                            : selectedMediaServiceIds.filter((id) => id !== service.id),
                        })}
                      />
                    ))}
                  </div>
                  {mediaServices.length === 0 ? <Notice kind="warning">{t("Add and enable a visible Jellyfin or Plex service plugin before selecting a source.")}</Notice> : null}
                  <div className="admin-form-grid">
                    <SelectField label={t("Maximum sessions")} value={Number(configDraft.maxSessions ?? 4)} onChange={(maxSessions) => setConfigDraft({ ...configDraft, maxSessions: Number(maxSessions) })}>
                      <option value={1}>1 session</option>
                      <option value={2}>2 sessions</option>
                      <option value={4}>4 sessions</option>
                      <option value={6}>6 sessions</option>
                      <option value={8}>8 sessions</option>
                    </SelectField>
                    <SelectField label={t("Artwork")} value={configDraft.showArtwork === false ? "hidden" : "shown"} onChange={(value) => setConfigDraft({ ...configDraft, showArtwork: value === "shown" })}>
                      <option value="shown">{t("Show when available")}</option>
                      <option value="hidden">{t("Hide artwork")}</option>
                    </SelectField>
                  </div>
                  <Notice kind="success">{t("This widget reuses the read-only credentials stored on each selected service. No media server credentials are copied into the widget.")}</Notice>
                </>
              ) : null}
              {selected.type === "network-traffic" ? (
                <>
                  <Field label={t("Label")} value={String(configDraft.label ?? "Network")} onChange={(event) => setConfigDraft({ ...configDraft, label: event.target.value })} placeholder={t("Network")} />
                  <SelectField label={t("MikroTik source")} value={String(configDraft.serviceId ?? "")} onChange={(serviceId) => setConfigDraft({ ...configDraft, serviceId })}>
                    <option value="">{t("Choose a MikroTik service")}</option>
                    {mikrotikServices.map(({ service, groupName }) => (
                      <option key={service.id} value={service.id}>{service.name} · {groupName}</option>
                    ))}
                  </SelectField>
                  {mikrotikServices.length === 0 ? <Notice kind="warning">{t("Add and enable a visible MikroTik service plugin before selecting a source.")}</Notice> : null}
                  {selectedMikrotikService && !String(selectedMikrotikService.plugin?.config.interfaceName ?? "").trim() ? (
                    <Notice kind="warning">{t("Test this MikroTik service and select its traffic interface before using the widget.")}</Notice>
                  ) : null}
                  <Notice kind="success">{t("This widget stores only the selected service ID. RouterOS credentials and the interface selection remain on the MikroTik service plugin.")}</Notice>
                </>
              ) : null}
              {selected.type === "docker" ? (
                <SelectField label={t("Display")} value={String(configDraft.display ?? "summary")} onChange={(display) => setConfigDraft({ ...configDraft, display })}>
                  <option value="summary">{t("Online summary")}</option>
                  <option value="detailed">{t("Detailed health counts")}</option>
                </SelectField>
              ) : null}
              {selected.type === "custom-api" ? (
                <>
                  <Field label={t("Label")} value={String(configDraft.label ?? "")} onChange={(event) => setConfigDraft({ ...configDraft, label: event.target.value })} placeholder={t("Builds")} />
                  <Field label={t("JSON endpoint")} type="url" value={apiEndpoint(configDraft)} onChange={(event) => setConfigDraft({ ...configDraft, url: event.target.value })} placeholder="https://…" />
                  <SelectField label={t("Output")} value={String(configDraft.mode ?? "single")} onChange={(mode) => setConfigDraft({ ...configDraft, mode })}>
                    <option value="single">{t("Single value")}</option>
                    <option value="list">{t("Status list")}</option>
                  </SelectField>
                  <Field label={t("Value path")} value={String(configDraft.valuePath ?? configDraft.path ?? "")}
                    onChange={(event) => setConfigDraft({ ...configDraft, [typeof configDraft.valuePath === "string" ? "valuePath" : "path"]: event.target.value })}
                    placeholder={configDraft.mode === "list" ? "data.items" : "data.value"}
                    hint={configDraft.mode === "list" ? t("Select an array with label, value and status (ok, warning or error). Leave blank for a root array.") : t("Use dot notation or leave empty to display the full response.")} />
                  <ApiHeaders key={JSON.stringify([selected.id, apiEndpoint(selected.config)])} id={selected.id} endpoint={apiEndpoint(selected.config)} changed={apiEndpoint(configDraft) !== apiEndpoint(selected.config)} />
                </>
              ) : null}
              {selected.type === "calendar-agenda" ? (
                <>
                  <Field label={t("Label")} value={String(configDraft.label ?? "Agenda")} onChange={(event) => setConfigDraft({ ...configDraft, label: event.target.value })} placeholder={t("Agenda")} />
                  <Field
                    label={t("iCalendar feed URL")}
                    type="url"
                    value={calendarFeedUrl}
                    onChange={(event) => setCalendarFeedUrl(event.target.value)}
                    placeholder={calendarFeedConfigured ? t("Stored securely on the server") : "https://…/calendar.ics"}
                    hint={calendarFeedConfigured ? t("Leave blank to keep the stored URL. Paste a new one to replace it.") : t("Use a private or public http(s) ICS feed. The URL stays on the Dashcenter server.")}
                    autoComplete="off"
                  />
                  <div className="admin-form-grid">
                    <SelectField label={t("Show events for")} value={Number(configDraft.daysAhead ?? 14)} onChange={(daysAhead) => setConfigDraft({ ...configDraft, daysAhead: Number(daysAhead) })}>
                      <option value={7}>{t("Next 7 days")}</option>
                      <option value={14}>{t("Next 14 days")}</option>
                      <option value={30}>{t("Next 30 days")}</option>
                      <option value={60}>{t("Next 60 days")}</option>
                    </SelectField>
                    <SelectField label={t("Maximum events")} value={Number(configDraft.maxEvents ?? 8)} onChange={(maxEvents) => setConfigDraft({ ...configDraft, maxEvents: Number(maxEvents) })}>
                      <option value={5}>5 events</option>
                      <option value={8}>8 events</option>
                      <option value={12}>12 events</option>
                      <option value={20}>20 events</option>
                    </SelectField>
                  </div>
                  <div className="admin-widget-integration-actions">
                    <Button variant="secondary" onClick={() => void testCalendar()} disabled={busy || calendarState === "loading"}>{calendarState === "loading" ? t("Connecting…") : t("Test connection")}</Button>
                    <span>{t("Read-only integration")}</span>
                  </div>
                  {calendarMessage ? <Notice kind={calendarState === "error" ? "danger" : "success"}>{calendarMessage}</Notice> : null}
                </>
              ) : null}
              {selected.type === "feed-reader" ? (
                <>
                  <Field label={t("Label")} value={String(configDraft.label ?? "Latest news")} onChange={(event) => setConfigDraft({ ...configDraft, label: event.target.value })} placeholder={configDraft.mode === "releases" ? t("New releases") : t("Latest news")} />
                  <SelectField label={t("Content mode")} value={String(configDraft.mode ?? "articles")} onChange={(mode) => setConfigDraft({ ...configDraft, mode })}>
                    <option value="articles">{t("News and articles")}</option>
                    <option value="releases">{t("Software releases")}</option>
                  </SelectField>
                  <SelectField label={t("Feed source")} value={String(configDraft.feedPreset ?? "")} onChange={(source) => {
                    setReaderState("idle");
                    setReaderMessage("");
                    const next = { ...configDraft };
                    delete next.repository;
                    delete next.feedPreset;
                    if (isFeedPreset(source)) {
                      next.feedPreset = source;
                      next.mode = source === "github" ? "releases" : "articles";
                      next.label = t(FEED_PRESETS[source].name);
                      next.maxAgeDays = 0;
                    }
                    setConfigDraft(next);
                  }}>
                    <option value="">{t("My RSS or Atom feeds")}</option>
                    {Object.entries(FEED_PRESETS).map(([id, source]) => <option key={id} value={id}>{t(source.name)}</option>)}
                  </SelectField>
                  {configDraft.feedPreset === "github" ? (
                    <Field label={t("Public GitHub repository")} value={String(configDraft.repository ?? "")} placeholder="owner/repository"
                      onChange={(event) => setConfigDraft({ ...configDraft, repository: event.target.value.trim() })}
                      error={invalidFeed ? t("Enter a public project as owner/repository.") : undefined} />
                  ) : null}
                  {configDraft.feedPreset ? (
                    <>
                      <p className="admin-muted-copy" style={{ overflowWrap: "anywhere" }}>{presetSource(configDraft)?.url}</p>
                      {readerSources.length ? <Notice>{t("Your saved feeds are paused while this preset is selected.")}</Notice> : null}
                    </>
                  ) : (
                    <>
                      <Field
                        label={t("Add RSS or Atom feed URL")}
                        type="url"
                        value={readerFeedUrl}
                        onChange={(event) => setReaderFeedUrl(event.target.value)}
                        placeholder="https://…/feed.xml"
                        hint={t("Add up to five feeds. Private URLs stay on the server. Leave blank to keep existing sources.")}
                        autoComplete="off"
                      />
                      <Field label={t("Source name (optional)")} value={readerFeedName} onChange={(event) => setReaderFeedName(event.target.value)} placeholder="e.g. Project news" maxLength={120} />
                      {readerSources.length ? <div className="admin-feed-sources" aria-label={t("Saved feed sources")}>
                        {readerSources.map((source) => <div key={source.id}><span>{source.name}</span><Button variant="secondary" onClick={() => void removeReaderSource(source.id)} disabled={readerState === "loading"}>{t("Remove")}</Button></div>)}
                      </div> : null}
                    </>
                  )}
                  <div className="admin-form-grid">
                    <SelectField label={t("Maximum items")} value={Number(configDraft.maxItems ?? 6)} onChange={(maxItems) => setConfigDraft({ ...configDraft, maxItems: Number(maxItems) })}>
                      <option value={4}>4 items</option>
                      <option value={6}>6 items</option>
                      <option value={8}>8 items</option>
                      <option value={12}>12 items</option>
                    </SelectField>
                    <SelectField label={t("Maximum age")} value={Number(configDraft.maxAgeDays ?? 30)} onChange={(maxAgeDays) => setConfigDraft({ ...configDraft, maxAgeDays: Number(maxAgeDays) })}>
                      <option value={7}>7 days</option>
                      <option value={30}>30 days</option>
                      <option value={90}>90 days</option>
                      <option value={365}>1 year</option>
                      <option value={0}>{t("Any date")}</option>
                    </SelectField>
                  </div>
                  <SelectField label={t("Feed images")} value={configDraft.showImages === false ? "hidden" : "shown"} onChange={(value) => setConfigDraft({ ...configDraft, showImages: value === "shown" })}>
                    <option value="shown">{t("Show when available")}</option>
                    <option value="hidden">{t("Hide images")}</option>
                  </SelectField>
                  <div className="admin-widget-integration-actions">
                    <Button variant="secondary" onClick={() => void testFeedReader()} disabled={invalidFeed || busy || readerState === "loading"}>{readerState === "loading" ? t("Connecting…") : t("Test connection")}</Button>
                    <span>{t("Read-only RSS/Atom integration")}</span>
                  </div>
                  {readerMessage ? <Notice kind={readerState === "error" ? "danger" : "success"}>{readerMessage}</Notice> : null}
                </>
              ) : null}
              {selected.type === "beszel" ? (
                <>
                  <Field label={t("Label")} value={String(configDraft.label ?? "Beszel")} onChange={(event) => setConfigDraft({ ...configDraft, label: event.target.value })} placeholder="Beszel" />
                  <Field label="Beszel URL" type="url" value={String(configDraft.url ?? "")} onChange={(event) => setConfigDraft({ ...configDraft, url: event.target.value })} placeholder="http://beszel:8090" hint="Use the URL reachable from the Dashcenter container. Do not add /api." />
                  <SelectField label={t("Beszel version")} value={Number(configDraft.version ?? 2)} onChange={(version) => setConfigDraft({ ...configDraft, version: Number(version) })}>
                    <option value={2}>0.9.0 or newer</option>
                    <option value={1}>{t("Older than 0.9.0")}</option>
                  </SelectField>
                  <Field label={t("Superuser email")} type="email" value={beszelUsername} onChange={(event) => setBeszelUsername(event.target.value)} autoComplete="username" />
                  <Field
                    label={t("Password")}
                    type="password"
                    value={beszelPassword}
                    onChange={(event) => setBeszelPassword(event.target.value)}
                    autoComplete="new-password"
                    placeholder={beszelPasswordConfigured ? t("Stored securely on the server") : t("Beszel superuser password")}
                    hint={beszelPasswordConfigured ? t("Leave blank to keep the stored password.") : t("The password is stored server-side and never included in the public dashboard data.")}
                  />
                  {beszelSystems.length > 0 ? (
                    <SelectField label={t("Display")} value={String(configDraft.systemId ?? "")} onChange={(systemId) => setConfigDraft({ ...configDraft, systemId })}>
                      <option value="">{t("All systems overview")}</option>
                      {beszelSystems.map((system) => <option key={system.id} value={system.id}>{system.name} · {system.status}</option>)}
                    </SelectField>
                  ) : (
                    <Field label={t("System ID or name")} value={String(configDraft.systemId ?? "")} onChange={(event) => setConfigDraft({ ...configDraft, systemId: event.target.value })} placeholder={t("Leave blank for all systems")} hint={t("Test the connection to load a dropdown of available systems.")} />
                  )}
                  <div className="admin-widget-integration-actions">
                    <Button variant="secondary" onClick={() => void testBeszel()} disabled={busy || beszelState === "loading"}>{beszelState === "loading" ? t("Connecting…") : t("Test connection")}</Button>
                    <span>{t("Read-only integration")}</span>
                  </div>
                  {beszelMessage ? <Notice kind={beszelState === "error" ? "danger" : "success"}>{beszelMessage}</Notice> : null}
                </>
              ) : null}

              <div className="admin-widget-settings__actions">
                <Button variant="primary" onClick={() => void saveConfig()} disabled={busy || (selected.type === "feed-reader" && invalidFeed)}>{busy ? t("Saving…") : t("Save widget")}</Button>
                <Button variant="danger" onClick={() => setPendingDeleteId(selected.id)} disabled={busy}><Trash2 size={15} /> {t("Delete")}</Button>
              </div>

              {pendingDeleteId === selected.id ? (
                <Notice kind="danger">
                  <div className="admin-widget-delete-confirmation">
                    <span><strong>{t("Delete this widget?")}</strong><small>{t("You can add the same type again from the catalog.")}</small></span>
                    <span><Button variant="ghost" onClick={() => setPendingDeleteId("")}>{t("Cancel")}</Button><Button variant="danger" onClick={() => void deleteSelected()} disabled={busy}>{t("Delete widget")}</Button></span>
                  </div>
                </Notice>
              ) : null}
            </div>
          ) : (
            <p className="admin-muted-copy">{t("No widgets are configured.")}</p>
          )}
        </Panel>
      </div>
      </div>
    </div>
  );
}

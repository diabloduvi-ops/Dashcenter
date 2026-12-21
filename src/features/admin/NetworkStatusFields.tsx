import { useTranslation } from "../../i18n/context";
import { useState } from "react";
import type { DashboardService, ServiceStatusSource } from "../../../shared/types";
import { checkIdentity, checkSettingsError, hostFromLink } from "../../../shared/status-check";
import { api } from "../../lib/api";
import { Button, Field, Notice, ToggleRow } from "./ui";

export function changeSource(service: DashboardService, statusSource: ServiceStatusSource): DashboardService {
  const host = service.statusConfig?.host || hostFromLink(service.href);
  const statusConfig = statusSource === "tcp" ? { host, port: service.statusConfig?.port }
    : statusSource === "ping" ? { host } : undefined;
  return { ...service, statusSource, statusConfig };
}

interface NetworkStatusProps {
  draft: DashboardService;
  saved?: DashboardService;
  onChange: (draft: DashboardService) => void;
  onRefresh: () => Promise<void>;
  busy: boolean;
}

export function NetworkStatusFields({ draft, saved, onChange, onRefresh, busy }: NetworkStatusProps) {
  const t = useTranslation();
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const source = draft.statusSource ?? (draft.dockerServer || draft.container ? "docker" : "http");
  const config = draft.statusConfig;
  const tls = config?.tlsWarningDays !== undefined;
  const https = /^https:\/\//i.test(draft.href.trim());
  const invalid = checkSettingsError({ ...draft, statusSource: source });
  const result = saved && checkIdentity(saved) === checkIdentity(draft) ? saved : undefined;
  const update = (statusConfig: DashboardService["statusConfig"]) => {
    setError("");
    onChange({ ...draft, statusConfig });
  };

  async function refresh() {
    setChecking(true);
    setError("");
    try {
      await api("/api/health/refresh", { method: "POST", body: "{}" });
      await onRefresh();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : t("Could not refresh service checks."));
    } finally {
      setChecking(false);
    }
  }

  return (
    <>
      {source === "tcp" || source === "ping" ? (
        <>
          <Field label={t("Host or IP address")} value={config?.host ?? ""} required maxLength={253}
            onChange={(event) => update({ ...config, host: event.target.value.trim() })}
            hint={t("Dashcenter checks this address from the server. Your dashboard link stays the same.")} />
          {source === "tcp" ? (
            <Field label={t("TCP port")} type="number" min={1} max={65535} step={1} required
              value={config?.port ?? ""} placeholder="443"
              onChange={(event) => update({ ...config, port: event.target.value ? Number(event.target.value) : undefined })}
              hint={t("A successful connection means the port accepts connections.")} />
          ) : (
            <Notice kind="neutral">{t("A device can be online and still block ICMP echo requests.")}</Notice>
          )}
        </>
      ) : null}
      {source === "http" && (https || tls) ? (
        <>
          <ToggleRow title={t("Warn before TLS certificate expiry")} description={t("Keep checking HTTPS availability and flag a certificate due for renewal.")}
            checked={tls} onChange={(enabled) => update(enabled ? { tlsWarningDays: 14 } : undefined)} />
          {tls ? (
            <Field label={t("Warning period (days)")} type="number" min={1} max={365} step={1} required
              value={config?.tlsWarningDays || ""}
              onChange={(event) => update({ tlsWarningDays: Number(event.target.value) })} />
          ) : null}
        </>
      ) : null}
      {invalid ? <Notice kind="danger">{invalid}</Notice> : !result ? (
        <Notice kind="neutral">{t("Save these settings before running the check.")}</Notice>
      ) : (
        <>
          <div role="status">
            <Notice kind={result.status === "warning" ? "warning" : result.status === "unhealthy" ? "danger" : result.status === "healthy" ? "success" : "neutral"}>
              {result.statusMessage || "Waiting for a check result."}
            </Notice>
          </div>
          <div className="admin-service-plugin__actions">
            <Button disabled={busy || checking} onClick={() => void refresh()}>
              {checking ? t("Checking…") : t("Refresh checks")}
            </Button>
            <small>{t("Updates all saved service checks.")}</small>
          </div>
        </>
      )}
      {error ? <Notice kind="danger">{error}</Notice> : null}
    </>
  );
}

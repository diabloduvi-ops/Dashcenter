import { useTranslation } from "../../i18n/context";
import { useEffect, useState } from "react";
import { api } from "../../lib/api";
import { Button, Field, Notice } from "./ui";

type Row = { name: string; value: string; stored: boolean };
type Result = { names: string[] };

function storedRows(names: string[]): Row[] {
  return names.map((name) => ({ name, value: "", stored: true }));
}

export function ApiHeaders({ id, endpoint, changed }: { id: string; endpoint: string; changed: boolean }) {
  const t = useTranslation();
  const path = "/api/widgets/" + encodeURIComponent(id) + "/credentials";
  const [rows, setRows] = useState<Row[]>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");

  useEffect(() => {
    let active = true;
    api<Result>(path).then(({ names }) => {
      if (active) setRows(storedRows(names));
    }).catch(() => { if (active) setError(t("Could not load request headers.")); });
    return () => { active = false; };
  }, [path]);

  function update(next: Row[]) {
    setRows(next);
    setError("");
    setMessage("");
  }

  async function save() {
    if (!rows || changed || !endpoint) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const headers = rows.map(({ name, value, stored }) => stored && !value ? { name } : { name, value });
      const { names } = await api<Result>(path, { method: "PUT", body: JSON.stringify({ endpoint, headers }) });
      setRows(storedRows(names));
      setMessage(names.length ? t("Request headers saved.") : t("Request headers cleared."));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : t("Could not save request headers."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="admin-stacked-form" aria-label={t("Request headers")}>
      <strong>{t("Request headers")}</strong>
      {changed || !endpoint ? (
        <Notice kind={changed && endpoint ? "warning" : "neutral"}>{t("Save the widget before setting headers. Changing the endpoint clears stored headers.")}</Notice>
      ) : rows ? (
        <>
          <p className="admin-muted-copy">{t("Values stay on the server. Use Authorization with Bearer followed by a token, or X-API-Key with a key. Only publish data intended for dashboard viewers.")}</p>
          {endpoint.startsWith("http:") ? <Notice kind="warning">{t("HTTP sends headers without encryption. Use HTTPS for secrets.")}</Notice> : null}
          {rows.map((row, i) => (
            <div className="admin-form-grid" key={i}>
              <Field label={t("Header name")} placeholder="Authorization" value={row.name} disabled={row.stored || saving} maxLength={80}
                onChange={(e) => update(rows.map((item, index) => index === i ? { ...item, name: e.target.value } : item))} />
              <Field label={t("Header value")} type="password" autoComplete="new-password" value={row.value} disabled={saving} maxLength={4096}
                placeholder={row.stored ? t("Leave blank to keep") : "Bearer …"}
                onChange={(e) => update(rows.map((item, index) => index === i ? { ...item, value: e.target.value } : item))} />
              <Button variant="ghost" disabled={saving} onClick={() => update(rows.filter((_, index) => index !== i))}>{t("Remove header")}</Button>
            </div>
          ))}
          <div className="admin-widget-integration-actions">
            <Button variant="secondary" disabled={saving || rows.length >= 12} onClick={() => update([...rows, { name: "", value: "", stored: false }])}>{t("Add header")}</Button>
            <Button variant="secondary" disabled={saving || rows.some((row) => !row.name.trim() || (!row.stored && !row.value.trim()))} onClick={() => void save()}>{t("Save headers")}</Button>
          </div>
        </>
      ) : null}
      {error ? <Notice kind="danger">{error}</Notice> : null}
      {message ? <Notice kind="success">{message}</Notice> : null}
    </section>
  );
}

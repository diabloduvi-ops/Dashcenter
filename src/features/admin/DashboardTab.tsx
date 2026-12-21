import { useTranslation } from "../../i18n/context";
import { useEffect, useMemo, useState } from "react";
import {
  CheckCircle2,
  Monitor,
  Redo2,
  Save,
  Smartphone,
  Tablet,
  Undo2,
  X,
} from "lucide-react";
import type { DashboardData } from "../../../shared/types";
import { StarterBoards } from "./StarterBoards";
import { DashboardView, type DashboardPreviewMode } from "../../components/DashboardView";

interface DashboardTabProps {
  simple: boolean;
  onSimpleChange: (enabled: boolean) => void;
  data: DashboardData;
  onCommit: (next: DashboardData, message?: string) => Promise<boolean>;
  onClose: () => void;
  onOpenServices: () => void;
  onOpenWidgets: () => void;
}

function cloneDashboard(data: DashboardData): DashboardData {
  return structuredClone(data);
}

function dashboardChanged(left: DashboardData, right: DashboardData): boolean {
  return JSON.stringify(left) !== JSON.stringify(right);
}

export function DashboardTab({
  simple,
  onSimpleChange,
  data,
  onCommit,
  onClose,
  onOpenServices,
  onOpenWidgets,
}: DashboardTabProps) {
  const t = useTranslation();
  const [baseline, setBaseline] = useState(() => cloneDashboard(data));
  const [draft, setDraft] = useState(() => cloneDashboard(data));
  const [past, setPast] = useState<DashboardData[]>([]);
  const [future, setFuture] = useState<DashboardData[]>([]);
  const [previewMode, setPreviewMode] = useState<DashboardPreviewMode>("desktop");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const dirty = useMemo(() => dashboardChanged(baseline, draft), [baseline, draft]);
  const nameValid = draft.settings.title.trim().length > 0;

  useEffect(() => {
    setBaseline(cloneDashboard(data));
    setDraft(cloneDashboard(data));
    setPast([]);
    setFuture([]);
    setError("");
  }, [data.revision]);

  function changeDraft(next: DashboardData) {
    setDraft((current) => {
      if (!dashboardChanged(current, next)) return current;
      setPast((history) => [...history, current].slice(-50));
      setFuture([]);
      setError("");
      return cloneDashboard(next);
    });
  }

  function undo() {
    if (!past.length || saving) return;
    const previous = past[past.length - 1];
    setPast((history) => history.slice(0, -1));
    setFuture((history) => [draft, ...history].slice(0, 50));
    setDraft(cloneDashboard(previous));
    setError("");
  }

  function redo() {
    if (!future.length || saving) return;
    const next = future[0];
    setPast((history) => [...history, draft].slice(-50));
    setFuture((history) => history.slice(1));
    setDraft(cloneDashboard(next));
    setError("");
  }

  function cancel() {
    if (saving) return;
    setDraft(cloneDashboard(baseline));
    setPast([]);
    setFuture([]);
    setError("");
  }

  async function save() {
    if (!dirty || saving || !nameValid) return;
    setSaving(true);
    setError("");
    try {
      const next = { ...draft, settings: { ...draft.settings, title: draft.settings.title.trim() } };
      const saved = await onCommit(next, t("Dashboard saved"));
      if (!saved) {
        setError(t("Could not save the dashboard."));
        return;
      }
      setBaseline(cloneDashboard(next));
      setDraft(cloneDashboard(next));
      setPast([]);
      setFuture([]);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : t("Could not save the dashboard."));
    } finally {
      setSaving(false);
    }
  }

  const viewportOptions: Array<{ value: DashboardPreviewMode; label: string; icon: typeof Monitor }> = [
    { value: "desktop", label: "Desktop", icon: Monitor },
    { value: "tablet", label: "Tablet", icon: Tablet },
    { value: "mobile", label: "Mobile", icon: Smartphone },
  ];

  return (
    <section className="admin-dashboard-editor" aria-label={t("Dashboard layout workspace")}>
      <header className="admin-dashboard-editor__topbar">
        <span className="admin-dashboard-editor__title">
          <h1>{t("Dashboard")}</h1>
          <small>{t("Arrange services and widgets")}</small>
        </span>

        <div className="admin-dashboard-editor__viewports" role="radiogroup" aria-label={t("Dashboard preview size")}>
          {viewportOptions.map((option) => {
            const Icon = option.icon;
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={previewMode === option.value}
                onClick={() => setPreviewMode(option.value)}
              >
                <Icon size={15} />
                <span>{t(option.label)}</span>
              </button>
            );
          })}
        </div>

        <div className="admin-dashboard-editor__actions">
          <button className="ui-button ui-button--secondary" type="button" onClick={onClose} aria-label={t("Close editor")} title={t("Close editor")}>
            <X size={16} /> {t("Close editor")}
          </button>
          <button className="ui-button ui-button--primary" type="button" onClick={() => void save()} disabled={!dirty || saving || !nameValid}>
            <Save size={16} /> {saving ? t("Saving…") : t("Save changes")}
          </button>
        </div>
      </header>

      <div className="admin-dashboard-editor__body">
        <div className="admin-dashboard-editor__canvas-bar">
          <button type="button" onClick={undo} disabled={!past.length || saving} aria-label={t("Undo dashboard change")}><Undo2 size={16} /></button>
          <button type="button" onClick={redo} disabled={!future.length || saving} aria-label={t("Redo dashboard change")}><Redo2 size={16} /></button>
          <StarterBoards data={draft} onChange={(next) => {
            if (next.groups.length === draft.groups.length && next.widgets.length === draft.widgets.length) {
              setError(t("All items from this template are already present."));
              return;
            }
            changeDraft(next);
          }} disabled={saving} />
          <label className="admin-dashboard-editor__name-field">
            <span>{t("Dashboard name")}</span>
            <input
              className="ui-input"
              aria-label={t("Dashboard name")}
              aria-invalid={!nameValid}
              maxLength={120}
              required
              value={draft.settings.title}
              onChange={(event) => changeDraft({ ...draft, settings: { ...draft.settings, title: event.target.value } })}
            />
          </label>
          <label className="admin-dashboard-editor__language">
            <span>{t("Interface language")}</span>
            <select className="ui-input ui-select" value={draft.settings.language} disabled={saving}
              onChange={(event) => changeDraft({ ...draft, settings: { ...draft.settings, language: event.target.value } })}>
              {!["en", "sk", "cs", "de"].includes(draft.settings.language) ? (
                <option value={draft.settings.language}>{draft.settings.language}</option>
              ) : null}
              <option value="en" lang="en">English</option>
              <option value="sk" lang="sk">Slovenčina</option>
              <option value="cs" lang="cs">Čeština</option>
              <option value="de" lang="de">Deutsch</option>
            </select>
          </label>
          <label className="admin-dashboard-editor__privacy" title={t("Hide advanced colors, minimum height and start column in this browser.")}>
            <input type="checkbox" checked={simple} onChange={(event) => onSimpleChange(event.target.checked)} />
            {t("Simple mode")}
          </label>
          <label className="admin-dashboard-editor__privacy">
            <input type="checkbox" checked={draft.settings.requireSignIn} onChange={(event) => changeDraft({ ...draft, settings: { ...draft.settings, requireSignIn: event.target.checked } })} />
            {t("Require sign-in to view")}
          </label>
          <span className={dirty ? "is-dirty" : ""}>
            <CheckCircle2 size={14} />
            {!nameValid ? t("Enter a dashboard name") : saving ? t("Saving dashboard…") : dirty ? t("Unsaved changes") : t("Dashboard saved on server")}
          </span>
          {dirty ? <button className="admin-dashboard-editor__cancel" type="button" onClick={cancel} disabled={saving}>{t("Reset changes")}</button> : null}
        </div>

        <DashboardView
          data={draft}
          mode="workspace"
          previewMode={previewMode}
          onOpenSettings={onOpenWidgets}
          onManageServices={onOpenServices}
          onManageWidgets={onOpenWidgets}
          onRefresh={async () => undefined}
          editor={{
            active: true,
            baseline,
            saving,
            dirty,
            canUndo: past.length > 0,
            canRedo: future.length > 0,
            error,
            onChange: changeDraft,
            onUndo: undo,
            onRedo: redo,
            onCancel: cancel,
            onSave: () => void save(),
          }}
        />
      </div>
    </section>
  );
}

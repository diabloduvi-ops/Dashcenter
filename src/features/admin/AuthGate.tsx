import { useTranslation } from "../../i18n/context";
import { BOARD_IDS, STARTER_BOARDS, type BoardId } from "../../../shared/quick-start";
import { FormEvent, useState } from "react";
import { Eye, EyeOff, KeyRound, LockKeyhole, ShieldCheck } from "lucide-react";
import type { AuthState } from "../../../shared/types";
import { DashcenterMark } from "../../components/DashcenterMark";
import { apiRequest } from "./api";
import { Button, Field, Notice } from "./ui";

interface AuthGateProps {
  auth: AuthState;
  onRefresh: () => Promise<void>;
}

export function AuthGate({ auth, onRefresh }: AuthGateProps) {
  const t = useTranslation();
  const setup = auth.needsSetup;
  const [username, setUsername] = useState("admin");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [starter, setStarter] = useState<"empty" | "demo" | BoardId>("empty");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (setup && password !== confirmation) {
      setError(t("Passwords do not match."));
      return;
    }
    setBusy(true);
    setError("");
    try {
      await apiRequest(setup ? "/api/auth/setup" : "/api/auth/login", {
        method: "POST",
        body: JSON.stringify(setup ? { username, displayName, password, starter } : { username, password }),
      });
      await onRefresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : t("Authentication failed."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="admin-auth">
      <div className="admin-auth__backdrop" />
      <section className="admin-auth__card">
        <div className="admin-auth__brand">
          <DashcenterMark className="admin-brand-mark" size={38} />
          <span><strong>Dashcenter</strong><small>{t("Dashboard")}</small></span>
        </div>
        <div className="admin-auth__icon">
          {setup ? <ShieldCheck size={30} /> : <LockKeyhole size={30} />}
        </div>
        <h1>{setup ? t("Set up your dashboard") : t("Welcome back")}</h1>
        <p>
          {setup
            ? t("Create the local administrator used to manage services, connections, and appearance.")
            : auth.requireSignIn ? t("Sign in to view your dashboard.") : t("Sign in to open the dashboard editor.")}
        </p>
        <form className="admin-auth__form" onSubmit={submit}>
          {setup ? (
            <Field
              label={t("Display name")}
              value={displayName}
              onChange={(event) => setDisplayName(event.target.value)}
              placeholder={t("Your name")}
              autoComplete="name"
            />
          ) : null}
          {setup ? (
            <fieldset className="admin-starter-choice">
              <legend>{t("Starting dashboard")}</legend>
              <label><input type="radio" name="starter" value="empty" checked={starter === "empty"} onChange={() => setStarter("empty")} /> {t("Empty board")} <small>{t("Add your own services and widgets.")}</small></label>
              <label><input type="radio" name="starter" value="demo" checked={starter === "demo"} onChange={() => setStarter("demo")} /> {t("Demo board")} <small>{t("Try generic example links.")}</small></label>
              <label>
                <span>{t("Starter boards")}</span>
                <select className="ui-input ui-select" aria-label={t("Starter boards")} value={starter === "empty" || starter === "demo" ? "" : starter}
                  onChange={(event) => setStarter((event.target.value || "empty") as BoardId | "empty")}>
                  <option value="">{t("Choose a template")}</option>
                  {BOARD_IDS.map((id) => <option key={id} value={id}>{t(STARTER_BOARDS[id].title)}</option>)}
                </select>
              </label>
              {starter !== "empty" && starter !== "demo" ? (
                <small>{STARTER_BOARDS[starter].groups.map(([name]) => t(name)).join(" · ")}. {t("Includes public news feeds. You can edit or remove every item.")}</small>
              ) : null}
            </fieldset>
          ) : null}
          <Field
            label={t("Username")}
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            placeholder="admin"
            autoComplete="username"
            required
          />
          <label className="ui-field">
            <span className="ui-field__label">{t("Password")}</span>
            <span className="ui-password">
              <KeyRound size={16} />
              <input
                className="ui-input"
                type={showPassword ? "text" : "password"}
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={setup ? "new-password" : "current-password"}
                minLength={8}
                required
              />
              <button type="button" onClick={() => setShowPassword((value) => !value)} aria-label={showPassword ? t("Hide password") : t("Show password")}>
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </span>
          </label>
          {setup ? (
            <Field
              label={t("Confirm password")}
              type={showPassword ? "text" : "password"}
              value={confirmation}
              onChange={(event) => setConfirmation(event.target.value)}
              autoComplete="new-password"
              minLength={8}
              required
            />
          ) : null}
          {error ? <Notice kind="danger">{error}</Notice> : null}
          <Button variant="primary" type="submit" disabled={busy}>
            {busy ? t("Please wait…") : setup ? t("Create administrator") : t("Sign in")}
          </Button>
        </form>
        <footer>
          <ShieldCheck size={14} /> {t("Credentials stay on this server.")}
        </footer>
      </section>
    </main>
  );
}

import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import type { AuthState, DashboardData } from "../shared/types";
import { DashboardView } from "./components/DashboardView";
import { DashcenterMark } from "./components/DashcenterMark";
import { AdminEditor } from "./features/admin/AdminEditor";
import { ApiError, getAuthState, getDashboard } from "./lib/api";
import { interfaceLanguage } from "../shared/ui-language";
import { LanguageContext } from "./i18n/context";
import { translator } from "./i18n/translate";
import { AuthGate } from "./features/admin/AuthGate";

export function App() {
  const location = useLocation();
  const navigate = useNavigate();
  const [data, setData] = useState<DashboardData | null>(null);
  const [auth, setAuth] = useState<AuthState>({ needsSetup: false, authenticated: false });
  const [error, setError] = useState<string>("");
  const dashboardRequestRef = useRef<Promise<DashboardData> | null>(null);

  const loadDashboard = useCallback(() => {
    if (dashboardRequestRef.current) return dashboardRequestRef.current;
    const request = getDashboard();
    dashboardRequestRef.current = request;
    const clear = () => {
      if (dashboardRequestRef.current === request) dashboardRequestRef.current = null;
    };
    void request.then(clear, clear);
    return request;
  }, []);

  const refreshDashboard = useCallback(async () => {
    try {
      setData(await loadDashboard());
      setError("");
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.status === 401) {
        setData(null);
        setAuth(await getAuthState());
        return;
      }
      setError(requestError instanceof Error ? requestError.message : "Dashcenter could not reach its server.");
    }
  }, [loadDashboard]);

  const refresh = useCallback(async () => {
    try {
      const nextAuth = await getAuthState();
      setAuth(nextAuth);
      if (nextAuth.requireSignIn && !nextAuth.authenticated && !nextAuth.devBypass) {
        setData(null);
        setError("");
        return;
      }
      await refreshDashboard();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Dashcenter could not reach its server.");
    }
  }, [refreshDashboard]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const language = interfaceLanguage(data?.settings.language ?? auth.language);
  const t = translator(language);
  useEffect(() => { document.documentElement.lang = language; }, [language]);

  function renderPage() {
    if (auth.needsSetup) return <AuthGate auth={auth} onRefresh={refresh} />;

    if (!data) {
      if (auth.requireSignIn && !auth.authenticated && !auth.devBypass) {
        return <AuthGate auth={auth} onRefresh={refresh} />;
      }
      return (
        <main className="boot-screen">
          <div className="boot-brand"><DashcenterMark className="boot-brand__mark" size={32} /><strong>Dashcenter</strong></div>
          {error ? (
            <div className="boot-error">
              <strong>{t("Dashboard unavailable")}</strong>
              <p>{t(error)}</p>
              <button type="button" onClick={() => void refresh()}>{t("Try again")}</button>
            </div>
          ) : <span className="boot-loader" aria-label={t("Loading dashboard")} />}
        </main>
      );
    }

    if (location.pathname.startsWith("/admin")) {
      return (
        <AdminEditor
          data={data}
          auth={auth}
          onDataChange={setData}
          onRefresh={refresh}
          onExit={() => navigate("/")}
        />
      );
    }

    return (
      <DashboardView
        data={data}
        onOpenSettings={() => navigate("/admin")}
        onRefresh={refreshDashboard}
      />
    );
  }

  return <LanguageContext.Provider value={language}>{renderPage()}</LanguageContext.Provider>;
}

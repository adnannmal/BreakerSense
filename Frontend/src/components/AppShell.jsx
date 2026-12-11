import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import "./AppShell.css";

const THEME_STORAGE_KEY = "breakersense-theme";
const THEMES = new Set(["system", "light", "dark"]);

function getStoredTheme() {
  const savedTheme = window.localStorage.getItem(THEME_STORAGE_KEY);
  return THEMES.has(savedTheme) ? savedTheme : "system";
}

function AppShell({ children }) {
  const location = useLocation();
  const navigate = useNavigate();
  const [theme, setTheme] = useState(getStoredTheme);
  const handlingSessionExpiry = useRef(false);
  const selection = new URLSearchParams();

  for (const key of ["panel_id", "controller_id", "breaker_id"]) {
    const value = new URLSearchParams(location.search).get(key);
    if (value) selection.set(key, value);
  }

  const withSelection = (path) =>
    `${path}${selection.size ? `?${selection.toString()}` : ""}`;
  const aiHref = `${withSelection("/success")}#ai-learning`;
  const alertsHref = `${withSelection("/success")}#alerts-history`;

  useEffect(() => {
    const colorScheme = window.matchMedia("(prefers-color-scheme: dark)");
    function applyTheme() {
      const resolvedTheme =
        theme === "system" ? (colorScheme.matches ? "dark" : "light") : theme;
      document.documentElement.dataset.theme = theme;
      document.documentElement.dataset.colorScheme = resolvedTheme;
      document.documentElement.style.colorScheme = resolvedTheme;
    }

    applyTheme();
    if (theme === "system") {
      colorScheme.addEventListener("change", applyTheme);
    }
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    return () => colorScheme.removeEventListener("change", applyTheme);
  }, [theme]);

  useEffect(() => {
    function handleSessionExpired() {
      if (handlingSessionExpiry.current) return;
      handlingSessionExpiry.current = true;
      sessionStorage.removeItem("token");
      sessionStorage.removeItem("email");
      navigate("/", { replace: true, state: { sessionExpired: true } });
    }

    window.addEventListener("breakersense:session-expired", handleSessionExpired);
    return () =>
      window.removeEventListener(
        "breakersense:session-expired",
        handleSessionExpired
      );
  }, [navigate]);

  function isCurrent(path, hash = "") {
    return location.pathname === path &&
      (hash ? location.hash === hash : !location.hash);
  }

  return (
    <div className="app-shell">
      {import.meta.env.MODE === "rehearsal" && <p className="local-rehearsal-banner" role="status">Local rehearsal · synthetic readings · no hardware switching or real email</p>}
      <header className="app-shell-header">
        <Link
          className="app-shell-brand"
          to={withSelection("/success")}
          aria-label="BreakerSense overview"
        >
          <img className="app-shell-brand__mark" src="/brand/breakersense-logo.png" alt="" aria-hidden="true" width="32" height="32" />
          <span>BreakerSense</span>
        </Link>
        <label className="app-shell-theme">
          <span>Theme</span>
          <select
            aria-label="Color theme"
            value={theme}
            onChange={(event) => setTheme(event.target.value)}
          >
            <option value="system">System</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </label>
        <nav className="app-shell-nav" aria-label="Main navigation">
          <Link
            to={withSelection("/success")}
            aria-current={isCurrent("/success") ? "page" : undefined}
          >
            Overview
          </Link>
          <Link
            to={withSelection("/measurements")}
            aria-current={isCurrent("/measurements") ? "page" : undefined}
          >
            Measurements
          </Link>
          <Link
            to={aiHref}
            aria-current={isCurrent("/success", "#ai-learning") ? "page" : undefined}
          >
            AI / Learning
          </Link>
          <Link
            to={alertsHref}
            aria-current={isCurrent("/success", "#alerts-history") ? "page" : undefined}
          >
            Alerts
          </Link>
          <Link
            to={withSelection("/settings")}
            aria-current={isCurrent("/settings") ? "page" : undefined}
          >
            Settings
          </Link>
          <Link
            to={withSelection("/account")}
            aria-current={isCurrent("/account") ? "page" : undefined}
          >
            Account
          </Link>
        </nav>
      </header>
      {children}
    </div>
  );
}

export default AppShell;

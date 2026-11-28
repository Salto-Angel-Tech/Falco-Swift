import { useCallback, useEffect, useState } from "react";

export type Theme = "dark" | "light";

/** Also read by the no-flash script in index.html; keep the two in sync. */
export const THEME_STORAGE_KEY = "falco-theme";
const DEFAULT_THEME: Theme = "dark";

/** Storage can be blocked (private mode, disabled site data), so every access is guarded. */
function readStoredTheme(): Theme {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

function storeTheme(theme: Theme) {
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // The theme still applies for this session; it just isn't remembered.
  }
}

/** Dark by default; the choice is applied as `.dark` on <html> and remembered per browser. */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(readStoredTheme);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
  }, [theme]);

  const toggle = useCallback(() => {
    setTheme((current) => {
      const next: Theme = current === "dark" ? "light" : "dark";
      storeTheme(next);
      return next;
    });
  }, []);

  return { theme, toggle };
}

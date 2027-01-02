import { useCallback, useEffect, useState } from "react";

export type ThemeMode = "dark" | "light";

const THEME_KEY = "localai_theme";
const SIDEBAR_KEY = "localai_sidebar_expanded";
const FAV_IMAGES_KEY = "localai_fav_images";
const FAV_CHECKPOINTS_KEY = "localai_fav_checkpoints";
const FAV_LORAS_KEY = "localai_fav_loras";

export function getInitialTheme(): ThemeMode {
  try {
    const attr = document.documentElement.getAttribute("data-theme");
    if (attr === "light" || attr === "dark") return attr;
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // ignore storage errors
  }
  return "dark";
}

export function applyTheme(theme: ThemeMode): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // ignore
  }
  document.documentElement.setAttribute("data-theme", theme);
  document.documentElement.style.colorScheme = theme;
}

export function useTheme(): [ThemeMode, () => void, (t: ThemeMode) => void] {
  const [theme, setThemeState] = useState<ThemeMode>(getInitialTheme);

  const setTheme = useCallback((next: ThemeMode) => {
    setThemeState(next);
    applyTheme(next);
  }, []);

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: ThemeMode = prev === "dark" ? "light" : "dark";
      applyTheme(next);
      return next;
    });
  }, []);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  return [theme, toggleTheme, setTheme];
}

export function useSidebarExpanded(): [boolean, () => void, (v: boolean) => void] {
  const [expanded, setExpandedState] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(SIDEBAR_KEY);
      return saved === "true";
    } catch {
      return false;
    }
  });

  const setExpanded = useCallback((next: boolean) => {
    setExpandedState(next);
    try {
      localStorage.setItem(SIDEBAR_KEY, String(next));
    } catch {
      // ignore
    }
  }, []);

  const toggleExpanded = useCallback(() => {
    setExpandedState((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_KEY, String(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  return [expanded, toggleExpanded, setExpanded];
}

function readSet(key: string): Set<string> {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function writeSet(key: string, set: Set<string>): void {
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {
    // ignore
  }
}

export function useFavorites(kind: "images" | "checkpoints" | "loras") {
  const key =
    kind === "images"
      ? FAV_IMAGES_KEY
      : kind === "checkpoints"
      ? FAV_CHECKPOINTS_KEY
      : FAV_LORAS_KEY;

  const [favorites, setFavorites] = useState<Set<string>>(() => readSet(key));

  const toggleFavorite = useCallback(
    (id: string) => {
      setFavorites((prev) => {
        const next = new Set(prev);
        if (next.has(id)) {
          next.delete(id);
        } else {
          next.add(id);
        }
        writeSet(key, next);
        return next;
      });
    },
    [key]
  );

  const isFavorite = useCallback((id: string) => favorites.has(id), [favorites]);

  return { favorites, isFavorite, toggleFavorite };
}

"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Icon } from "./Icon";

export type ThemeMode = "light" | "dark" | "system";
const STORAGE_KEY = "openbgp_theme";

export function readThemeMode(): ThemeMode {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    return stored === "light" || stored === "dark" ? stored : "system";
  } catch {
    return "system";
  }
}

// Applies and persists a theme choice. "system" removes the override and follows the OS.
export function applyThemeMode(mode: ThemeMode) {
  const root = document.documentElement;
  try {
    if (mode === "system") {
      localStorage.removeItem(STORAGE_KEY);
      delete root.dataset.theme;
    } else {
      localStorage.setItem(STORAGE_KEY, mode);
      root.dataset.theme = mode;
    }
  } catch {
    if (mode !== "system") root.dataset.theme = mode;
  }
}

function effectiveTheme(): "light" | "dark" {
  const attr = document.documentElement.dataset.theme;
  if (attr === "light" || attr === "dark") return attr;
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

// One-tap light/dark switch.
export function ThemeToggle() {
  const t = useTranslations("common");
  const [theme, setTheme] = useState<"light" | "dark">("dark");

  useEffect(() => setTheme(effectiveTheme()), []);

  function toggle() {
    const next = theme === "dark" ? "light" : "dark";
    applyThemeMode(next);
    setTheme(next);
  }

  return (
    <button type="button" className="btn btn-ghost btn-icon btn-sm" onClick={toggle} aria-label={t("toggle_theme")}>
      <Icon name={theme === "dark" ? "sun" : "moon"} />
    </button>
  );
}

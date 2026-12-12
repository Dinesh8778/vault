"use client";

import { useSyncExternalStore } from "react";
import { MaterialIcon } from "./MaterialIcon";
import {
  applyVaultTheme,
  getActiveVaultTheme,
  VAULT_THEME_STORAGE_KEY,
  type VaultTheme,
} from "@/lib/theme";

function subscribeToTheme(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onThemeEvent = () => callback();
  const onStorage = (event: StorageEvent) => {
    if (event.key === VAULT_THEME_STORAGE_KEY) {
      const next: VaultTheme = event.newValue === "light" ? "light" : "dark";
      const root = document.documentElement;
      if (!root.classList.contains(next)) {
        applyVaultTheme(next);
      }
      callback();
    }
  };
  window.addEventListener("vault-theme-change", onThemeEvent);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("vault-theme-change", onThemeEvent);
    window.removeEventListener("storage", onStorage);
  };
}

function getClientThemeSnapshot(): VaultTheme {
  return getActiveVaultTheme();
}

function getServerThemeSnapshot(): VaultTheme {
  return "dark";
}

export interface ThemeToggleProps {
  variant?: "topbar" | "icon" | "row";
  className?: string;
}

export function ThemeToggle({
  variant = "topbar",
  className = "",
}: ThemeToggleProps) {
  const theme = useSyncExternalStore(
    subscribeToTheme,
    getClientThemeSnapshot,
    getServerThemeSnapshot
  );

  const isLight = theme === "light";
  const nextTheme: VaultTheme = isLight ? "dark" : "light";
  const label = isLight ? "LIGHT" : "DARK";
  const icon = isLight ? "light_mode" : "dark_mode";

  function handleToggle() {
    applyVaultTheme(nextTheme);
  }

  if (variant === "icon") {
    return (
      <button
        type="button"
        onClick={handleToggle}
        aria-label={`Switch to ${nextTheme} theme`}
        title={`Theme: ${isLight ? "Light" : "Dark"} (switch to ${nextTheme})`}
        className={`w-[44px] h-[44px] shrink-0 rounded bg-surface-raised border border-border text-text-secondary hover:text-on-surface hover:bg-surface-hover inline-flex items-center justify-center leading-none box-border transition-colors duration-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-strong-accent focus-visible:outline-offset-2 ${className}`.trim()}
      >
        <MaterialIcon name={icon} size={18} />
      </button>
    );
  }

  if (variant === "row") {
    return (
      <button
        type="button"
        onClick={handleToggle}
        aria-label={`Switch to ${nextTheme} theme`}
        className={`p-md rounded bg-surface-raised border border-border flex items-center justify-between gap-sm text-on-surface min-h-[48px] hover:bg-surface-hover w-full transition-colors duration-state-change ${className}`.trim()}
      >
        <span className="flex items-center gap-sm">
          <MaterialIcon name={icon} size={18} className="text-strong-accent" />
          <span className="font-body text-body-sm">
            Appearance · {isLight ? "Light" : "Dark"}
          </span>
        </span>
        <span className="font-label text-label-xs uppercase text-strong-accent">
          Switch
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      aria-label={`Switch to ${nextTheme} theme`}
      title={`Current theme: ${isLight ? "Light" : "Dark"}. Click to switch to ${nextTheme}.`}
      className={`inline-flex items-center justify-center gap-xs bg-surface-raised border border-border rounded px-md h-[44px] min-w-[44px] leading-none box-border whitespace-nowrap shrink-0 text-text-secondary hover:text-on-surface hover:bg-surface-hover transition-colors duration-state-change focus-visible:outline focus-visible:outline-2 focus-visible:outline-strong-accent focus-visible:outline-offset-2 ${className}`.trim()}
    >
      <MaterialIcon name={icon} size={16} />
      <span className="font-label text-label-xs uppercase">{label}</span>
    </button>
  );
}

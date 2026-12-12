export const VAULT_THEME_STORAGE_KEY = "vault-theme";

export type VaultTheme = "dark" | "light";

export const VAULT_THEME_COLORS: Record<VaultTheme, string> = {
  dark: "#0B0D0F",
  light: "#F5F7F4",
};

export function getActiveVaultTheme(): VaultTheme {
  if (typeof document === "undefined") return "dark";
  return document.documentElement.classList.contains("light") ? "light" : "dark";
}

export function applyVaultTheme(theme: VaultTheme): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.classList.remove("dark", "light");
  root.classList.add(theme);
  root.dataset.theme = theme;
  root.style.colorScheme = theme;

  const themeColor = VAULT_THEME_COLORS[theme];
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  if (metas.length === 0) {
    const meta = document.createElement("meta");
    meta.name = "theme-color";
    meta.content = themeColor;
    document.head.appendChild(meta);
  } else {
    metas.forEach((meta) => {
      meta.setAttribute("content", themeColor);
    });
  }

  try {
    localStorage.setItem(VAULT_THEME_STORAGE_KEY, theme);
  } catch {
    // Storage unavailable in restricted browser context
  }

  window.dispatchEvent(new CustomEvent("vault-theme-change", { detail: theme }));
}

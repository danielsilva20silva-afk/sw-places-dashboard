import { useState, useEffect } from "react";

// Runtime theme control for brandon's two token sets (brandon-dark / brandon-light).
// swplaces never sets data-theme and never renders the toggle, so none of this runs
// there — it stays byte-identical.
//
// The data-theme attribute on <html> IS the source of truth (it drives every CSS
// token + the chip/chart JS that branches on it). Toggling it is instant and needs
// no reload; a custom event lets React subtrees re-render so the JS-computed colours
// (recharts SVG fills, dark-adapted chips) follow the switch.

export const THEME_EVENT = "brandon-theme";
const STORAGE_KEY = "brandon.theme";

export function currentTheme() {
  return (typeof document !== "undefined" && document.documentElement.getAttribute("data-theme")) || "";
}

export function isBrandonTheme() {
  return currentTheme().indexOf("brandon-") === 0;
}

// The stored preference ("dark" | "light"), defaulting to light. Only an explicit
// stored "dark" goes dark; an empty or invalid store resolves to light. This matches
// the pre-paint init in main.jsx so there's no first-paint flash.
export function storedThemeMode() {
  try { return localStorage.getItem(STORAGE_KEY) === "dark" ? "dark" : "light"; } catch { return "light"; }
}

export function setThemeMode(mode) {
  const v = mode === "light" ? "brandon-light" : "brandon-dark";
  if (typeof document !== "undefined") document.documentElement.setAttribute("data-theme", v);
  try { localStorage.setItem(STORAGE_KEY, mode === "light" ? "light" : "dark"); } catch { /* ignore */ }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(THEME_EVENT));
}

export function toggleThemeMode() {
  setThemeMode(currentTheme() === "brandon-light" ? "dark" : "light");
}

// Subscribe a component to theme changes — returns the current data-theme value and
// re-renders on toggle. Used by the top-level dashboard so its whole subtree (chips,
// charts, modal) re-reads the theme, and by the toggle button itself.
export function useThemeMode() {
  const [v, setV] = useState(currentTheme());
  useEffect(() => {
    const on = () => setV(currentTheme());
    window.addEventListener(THEME_EVENT, on);
    return () => window.removeEventListener(THEME_EVENT, on);
  }, []);
  return v;
}

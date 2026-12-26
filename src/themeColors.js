// Runtime colour helpers for the brandon dark theme. The status / classification
// palettes in constants.js are light pastels (bg/text/border tuned for a white
// card). On dark those read as bright chips, so when the dark theme is active we
// derive a dark-adapted chip from the entry's saturated `dot` colour instead:
// a translucent tint fill + a lightened ink + a translucent border — same hue,
// same meaning. swplaces (no data-theme) always gets the original light values,
// so its output is unchanged.

export function isDarkTheme() {
  return typeof document !== "undefined" &&
    document.documentElement.getAttribute("data-theme") === "brandon-dark";
}

export function hexToRgba(hex, a) {
  const h = String(hex || "").replace("#", "");
  if (h.length < 6) return hex;
  const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
}

// Mix a hex colour toward white by `amt` (0..1) → a brighter shade for dark bgs.
export function lighten(hex, amt) {
  const h = String(hex || "").replace("#", "");
  if (h.length < 6) return hex;
  const ch = (i) => parseInt(h.slice(i, i + 2), 16);
  const mix = (c) => Math.round(c + (255 - c) * amt).toString(16).padStart(2, "0");
  return `#${mix(ch(0))}${mix(ch(2))}${mix(ch(4))}`;
}

// Solid-chip style (StatusPill, confirmed ClassificationBadge). `c` is a config
// entry { bg, text, dot, border }. Returns { background, color, border }.
export function solidChipStyle(c) {
  if (!isDarkTheme()) return { background: c.bg, color: c.text, border: `1px solid ${c.border}` };
  const dot = c.dot || "#9CA3AF";
  return { background: hexToRgba(dot, 0.17), color: lighten(dot, 0.5), border: `1px solid ${hexToRgba(dot, 0.4)}` };
}

// Hollow/outlined chip (suggested ClassificationBadge). Transparent fill.
export function hollowChipStyle(c) {
  if (!isDarkTheme()) return { color: c.text, border: `1px dashed ${c.border}` };
  const dot = c.dot || "#9CA3AF";
  return { color: lighten(dot, 0.45), border: `1px dashed ${hexToRgba(dot, 0.5)}` };
}

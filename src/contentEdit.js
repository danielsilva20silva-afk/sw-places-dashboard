// Pure rules for editing the content calendar in the browser (src/tabs/ContentTab.jsx).
// They only decide what LOOKS editable; Silva OS checks every change again.

// Today in Lisbon (YYYY-MM-DD), the day Silva OS compares with.
export const lisbonToday = (now = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);

// Only a post still waiting on a day can change.
export const canEditPost = (p) => p?.status === "scheduled" && !!p.date;

// Why a post is read-only, for its popover. null = editable.
export function readOnlyReason(p) {
  if (canEditPost(p)) return null;
  if (p?.status === "published") return "Already published, so it can't be changed.";
  if (p?.status === "failed") return "Publishing failed. Silva Visuals is on it, so it can't be changed here.";
  return "Still being prepared. You can edit it once it has a day.";
}

export const isPastDay = (dayKey, today = lisbonToday()) => dayKey < today;

// The post on another day, keeping its hour when the date has one.
export const withDay = (p, dayKey) => ({ ...p, date: dayKey + String(p.date || "").slice(10) });

// Ids are only unique within a month, so a post is matched by both. (A move stays in its month.)
export const postMonth = (p) => (p?.date ? p.date.slice(0, 7) : undefined);
export const samePost = (a, b) => !!a && !!b && a.id === b.id && postMonth(a) === postMonth(b);

// The four networks Brandon posts to, plus any other the post already has.
const EDITABLE_PLATFORMS = ["instagram", "facebook", "tiktok", "youtube"];
export const platformChoices = (p) => [...EDITABLE_PLATFORMS, ...(p?.platforms || []).filter((x) => !EDITABLE_PLATFORMS.includes(x))];

export const samePlatforms = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

// Pure mapping logic for brandon's content-calendar notes (api/brandon-store.js
// ?resource=content-notes). No I/O — imported by the serverless handler AND unit
// tested directly. A note is attached to a post, to a day, or is a general note.

const s = (v) => (v == null ? "" : String(v));

// A video position for a note, as a clean non-negative integer number of seconds, or null
// when absent/invalid. Fractional seconds are floored (the player seeks to whole seconds).
export function normalizeTimestampSeconds(v) {
  if (v == null || v === "") return null;
  const n = Math.floor(Number(v));
  return Number.isFinite(n) && n >= 0 ? n : null;
}

// "m:ss" for a note's timestamp (e.g. 42 → "0:42", 125 → "2:05"). null/invalid → "".
export function formatTimestamp(seconds) {
  const n = normalizeTimestampSeconds(seconds);
  if (n == null) return "";
  const m = Math.floor(n / 60);
  const sec = n % 60;
  return `${m}:${String(sec).padStart(2, "0")}`;
}

// Build the Supabase insert row from a create request body. Returns { row } on
// success or { error } when the note text is empty. post_id/post_title/day are all
// optional (a general note has none); day is normalised to a YYYY-MM-DD string.
// timestamp_seconds is included only when present, so a note without one never references
// the column (keeps working before the idempotent ALTER in api/_emails.sql is applied).
export function buildNoteInsert(body) {
  const note = s(body?.note).trim();
  if (!note) return { error: "Note text is required." };
  const dayRaw = s(body?.day).trim();
  const row = {
    post_id: s(body?.post_id).trim() || null,
    post_title: s(body?.post_title).trim() || null,
    day: /^\d{4}-\d{2}-\d{2}/.test(dayRaw) ? dayRaw.slice(0, 10) : null,
    note,
  };
  const ts = normalizeTimestampSeconds(body?.timestamp_seconds);
  if (ts != null) row.timestamp_seconds = ts;
  return { row };
}

// Human label for where a note was left — used in the email subject and body.
// Priority: the post's title → a bare post id → the day → "General".
export function noteContext(note) {
  const title = s(note?.post_title).trim();
  if (title) return title;
  const pid = s(note?.post_id).trim();
  if (pid) return `post ${pid}`;
  const day = s(note?.day).trim();
  if (day) return day.slice(0, 10);
  return "General";
}

// Subject + plain-text body for the per-note notification email to Daniel.
export function noteEmail(note) {
  const ctx = noteContext(note);
  const day = s(note?.day).trim();
  const title = s(note?.post_title).trim();
  const ts = formatTimestamp(note?.timestamp_seconds); // "" when the note has no timestamp
  const lines = [
    "Brandon left a note on the content calendar.",
    "",
    `Context: ${ctx}`,
    title ? `Post: ${title}` : null,
    day ? `Day: ${day.slice(0, 10)}` : null,
    ts ? `Video timestamp: ${ts}` : null,
    "",
    "Note:",
    s(note?.note),
  ].filter((l) => l !== null);
  // A timestamped note flags the position in the subject too, so it's visible at a glance.
  const subject = ts ? `Content note from Brandon — ${ctx} @ ${ts}` : `Content note from Brandon — ${ctx}`;
  return { subject, text: lines.join("\n") };
}

// Only "open" and "done" are valid; anything else (incl. empty) means "open".
export function sanitizeNoteStatus(v) {
  return s(v).trim().toLowerCase() === "done" ? "done" : "open";
}

// Normalise an update request: a mark-done/reply PATCH. Returns the fields to write.
export function buildNoteUpdate(body) {
  const patch = {};
  if (body && "status" in body) patch.status = sanitizeNoteStatus(body.status);
  if (body && "reply" in body) patch.reply = s(body.reply).trim() || null;
  // Default action is "mark done" when neither field is given explicitly.
  if (!("status" in patch) && !("reply" in patch)) patch.status = "done";
  return patch;
}

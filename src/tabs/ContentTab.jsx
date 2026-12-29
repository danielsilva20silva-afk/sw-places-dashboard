import { useState, useEffect, useMemo, useCallback, useRef, useLayoutEffect } from "react";
import * as api from "../api";
import LoadingBar from "../components/LoadingBar";
import { GOLD } from "../constants";
import { ymd, addMonths, startOfWeekMon, addDays } from "../calendarUtils";
import { canEditPost, readOnlyReason, lisbonToday, isPastDay, withDay, postMonth, samePost, platformChoices, samePlatforms } from "../contentEdit";
import { mergeEditedPost } from "../../api/_adapters/contentUpdate";
import { formatTimestamp, normalizeTimestampSeconds } from "../../api/_adapters/contentNotes";

// Brandon-only "Content" page: a month calendar of Brandon's posting schedule, proxied
// from Silva OS (api/brandon-store.js?resource=content-calendar). Three edits only, saved
// in Silva OS (resource=content-update): drag a post to another day (desktop), change its
// platforms, edit its caption. Silva OS checks them; its messages are shown as they come.
// Brandon has no Silva OS access, so there are NO links to the portal anywhere here.
// Brandon can leave notes/requests on posts, days, or in general; Daniel gets an
// email per note (api?resource=content-notes) and marks them done. English UI, glass
// style, theme-aware, usable down to 390px. Never rendered for swplaces.

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]; // Monday-first, matches startOfWeekMon

// Fixed desktop month-cell height. Every cell is this tall — empty, 1 post, or 2+ — so a
// busy day never makes its week's row taller than the rest. Sized to fit one rich post
// card (≈60px image band + title + meta); 2 cards share the same area and compress.
const CELL_H = 150;

// Status → accent colour + soft background + label. Theme tokens with literal
// fallbacks so dark and light both read well and swplaces is never affected.
const STATUS = {
  scheduled: { color: GOLD, bg: GOLD + "22", border: GOLD + "55", label: "Scheduled" },
  published: { color: "var(--ok, #3F9D3F)", bg: "var(--ok-bg, rgba(74,222,128,0.16))", border: "var(--ok-border, rgba(34,197,94,0.30))", label: "Published" },
  failed: { color: "var(--danger, #DC2626)", bg: "var(--danger-bg, rgba(244,63,94,0.10))", border: "var(--danger-border, rgba(244,63,94,0.28))", label: "Failed" },
  backlog: { color: "var(--text-muted, #6B7280)", bg: "var(--surface-2, #F3F4F6)", border: "var(--border, #E5E5E5)", label: "In preparation" },
};
const statusOf = (p) => STATUS[p?.status] || STATUS.backlog;

// Note status colours: open = gold, done = green (reuses the published green token).
const NOTE_OPEN = GOLD;
const NOTE_DONE = "var(--ok, #3F9D3F)";

const card = {
  background: "var(--surface, #fff)",
  border: "1px solid var(--border, #EBEBEB)",
  borderRadius: 16,
  boxShadow: "var(--shadow-card, 0 1px 3px rgba(0,0,0,0.05))",
};
const muted = "var(--text-muted, #6B6B6B)";
const faint = "var(--text-faint, #AEAEAE)";
const inputStyle = {
  boxSizing: "border-box", width: "100%", border: "1px solid var(--border, #E0DCD2)", borderRadius: 10,
  padding: "8px 10px", fontSize: 13, outline: "none", color: "var(--text, #111)",
  background: "var(--surface-2, #fff)", fontFamily: "inherit", resize: "vertical",
};
const primaryBtn = (extra) => ({ background: GOLD, color: "#000", border: "none", borderRadius: 8, padding: "7px 13px", fontSize: 13, fontWeight: 700, cursor: "pointer", ...extra });
const ghostBtn = (extra) => ({ border: "1px solid var(--border, #E5E5E5)", background: "var(--surface-2, white)", borderRadius: 8, padding: "6px 10px", fontSize: 13, cursor: "pointer", color: muted, ...extra });

function useIsMobile(bp = 720) {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(`(max-width:${bp}px)`).matches);
  useEffect(() => {
    const mq = window.matchMedia(`(max-width:${bp}px)`);
    const h = (e) => setM(e.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, [bp]);
  return m;
}

// True only on genuinely wide viewports. Used to put the Backlog in a right rail;
// below this (incl. the ~1024px side-pane) it falls back under the calendar so the
// calendar is never squeezed.
function useMinWidth(bp) {
  const [m, setM] = useState(() => typeof window !== "undefined" && window.matchMedia(`(min-width:${bp}px)`).matches);
  useEffect(() => {
    const mq = window.matchMedia(`(min-width:${bp}px)`);
    const h = (e) => setM(e.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, [bp]);
  return m;
}

// The logged-in dashboard user. Daniel is the admin who receives the note emails and
// marks them done; Brandon (and anyone else) can create notes but not resolve them.
function readUserName() {
  try {
    return (JSON.parse(localStorage.getItem("sw_places_user") || "null")?.name || "").trim();
  } catch { return ""; }
}

// What to call a post: its title, else the start of its caption.
const postName = (p) => p.title || p.caption;

// ── small shared bits ────────────────────────────────────────────────────────
const PLATFORM_ABBR = {
  instagram: "IG", facebook: "FB", "facebook_page": "FB", tiktok: "TT", youtube: "YT",
  linkedin: "in", twitter: "X", x: "X", pinterest: "P", threads: "Th", whatsapp: "WA", blog: "Bl", website: "W",
};
function platformAbbr(name) {
  const key = String(name || "").toLowerCase().trim();
  return PLATFORM_ABBR[key] || (key ? key[0].toUpperCase() + (key[1] || "") : "•");
}
function PlatformBadge({ name, color, size = 16 }) {
  return (
    <span title={name} style={{
      display: "inline-flex", alignItems: "center", justifyContent: "center",
      minWidth: size, height: size, padding: "0 3px", borderRadius: 4,
      fontSize: size <= 16 ? 9 : 10, fontWeight: 800, lineHeight: 1,
      color, border: `1px solid ${color}`, background: "transparent", letterSpacing: 0.2,
    }}>{platformAbbr(name)}</span>
  );
}
function StatusDot({ status, size = 7 }) {
  return <span style={{ width: size, height: size, borderRadius: "50%", background: statusOf({ status }).color, display: "inline-block", flex: "none" }} />;
}

// Short content-type label shown on a post's placeholder tile when it has no thumbnail.
function typeLabel(type) {
  const s = String(type || "").toLowerCase();
  if (s.includes("carousel") || s.includes("album")) return "CAROUSEL";
  if (s.includes("reel")) return "REEL";
  if (s.includes("story") || s.includes("stories")) return "STORY";
  if (s.includes("video")) return "VIDEO";
  return s ? s.toUpperCase() : "POST";
}

// A square post thumbnail. A placeholder base (the type label on a soft surface) is
// ALWAYS rendered, with the real image on top; the image hides itself on error (same
// height-stable pattern as the Properties cards), so a missing/404 thumbnail never
// changes the row height. Gated to this brandon-only tab; swplaces never renders it.
function Thumb({ post, size = 34, radius = 7 }) {
  const label = typeLabel(post.type);
  return (
    <div style={{ position: "relative", width: size, height: size, borderRadius: radius, flex: "none", overflow: "hidden", background: "linear-gradient(135deg, var(--surface-inset, #EFEBE3), var(--surface-3, #E4DECF))" }}>
      <span style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", padding: 1, fontSize: size >= 40 ? 8 : 6.5, fontWeight: 800, letterSpacing: size >= 40 ? 0.3 : 0, lineHeight: 1.05, color: "var(--accent, #8A6D2F)", wordBreak: "break-word" }}>{label}</span>
      {post.thumbnailUrl && (
        <img src={post.thumbnailUrl} alt="" loading="lazy"
          onError={(e) => { e.currentTarget.style.display = "none"; }}
          style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
      )}
    </div>
  );
}
function StatusBadge({ status }) {
  const st = statusOf({ status });
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 700, color: st.color, background: st.bg, border: `1px solid ${st.border}` }}>
      <StatusDot status={status} size={6} />{st.label}
    </span>
  );
}

// A note "pin" dot — gold when any note is open, green when all are done. null = none.
function noteDot(notes) {
  if (!notes || notes.length === 0) return null;
  return notes.some((n) => n.status !== "done") ? NOTE_OPEN : NOTE_DONE;
}
function NoteBadge({ notes, size = 8 }) {
  const color = noteDot(notes);
  if (!color) return null;
  const open = notes.filter((n) => n.status !== "done").length;
  return (
    <span title={open ? `${open} open note${open > 1 ? "s" : ""}` : "notes (all done)"}
      style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", minWidth: size + 6, height: size + 6, padding: "0 3px", borderRadius: 999, background: color, color: "#000", fontSize: 9, fontWeight: 800, lineHeight: 1, flex: "none" }}>
      {notes.length > 1 ? notes.length : ""}
    </span>
  );
}

// ── note composer + items ─────────────────────────────────────────────────────
// Parse an "m:ss" (or bare-seconds) string back to whole seconds, or null if invalid.
function parseMmSs(str) {
  const m = String(str).trim().match(/^(\d+):([0-5]?\d)$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  return normalizeTimestampSeconds(str); // bare seconds fallback
}

// Editable/removable timestamp chip shown in the composer once a position is captured.
function TimestampChip({ seconds, onChange, onRemove }) {
  const [txt, setTxt] = useState(formatTimestamp(seconds));
  // Reformat to canonical m:ss on commit (no effect needed — `seconds` only ever changes
  // through this very onChange, so there's nothing external to sync back).
  const commit = () => { const p = parseMmSs(txt); if (p != null) { setTxt(formatTimestamp(p)); onChange(p); } else setTxt(formatTimestamp(seconds)); };
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "3px 6px 3px 9px", borderRadius: 999, border: `1px solid ${GOLD}`, background: GOLD + "1A", fontSize: 12, fontWeight: 600, color: "var(--text, #111)" }}>
      <span style={{ color: muted }}>at</span>
      <input value={txt} onChange={(e) => setTxt(e.target.value)} onBlur={commit}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(); } }}
        aria-label="Note timestamp (m:ss)"
        style={{ width: 42, border: "none", background: "transparent", font: "inherit", fontWeight: 700, color: "var(--text, #111)", outline: "none", textAlign: "center", padding: 0 }} />
      <button type="button" onClick={onRemove} aria-label="Remove timestamp"
        style={{ border: "none", background: "transparent", cursor: "pointer", color: muted, fontSize: 13, lineHeight: 1, padding: "0 2px" }}>✕</button>
    </span>
  );
}

// `playerTime` (seconds, or null when there's no video) drives the "Add note at m:ss"
// button; onSubmit gets (text, timestampSeconds|null).
function NoteComposer({ placeholder, onSubmit, compact, playerTime }) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [ts, setTs] = useState(null); // captured timestamp, or null
  const canStamp = typeof playerTime === "number";
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true); setErr("");
    try { await onSubmit(t, ts); setText(""); setTs(null); }
    catch (e) { setErr(e?.message || "Couldn't save the note."); }
    finally { setBusy(false); }
  };
  return (
    <div>
      <textarea value={text} onChange={(e) => setText(e.target.value)} rows={compact ? 2 : 3}
        placeholder={placeholder || "Add a note…"} style={inputStyle} />
      {err && <p style={{ color: "var(--danger, #DC2626)", fontSize: 12, margin: "4px 0 0" }}>{err}</p>}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 6, flexWrap: "wrap" }}>
        {canStamp && (ts == null
          ? <button type="button" onClick={() => setTs(Math.max(0, Math.floor(playerTime || 0)))} style={ghostBtn({ fontSize: 12, fontWeight: 600 })}>+ Add note at {formatTimestamp(playerTime || 0)}</button>
          : <TimestampChip seconds={ts} onChange={setTs} onRemove={() => setTs(null)} />)}
        <button onClick={send} disabled={busy || !text.trim()} style={primaryBtn({ marginLeft: "auto", opacity: busy || !text.trim() ? 0.5 : 1, cursor: busy || !text.trim() ? "default" : "pointer" })}>
          {busy ? "Sending…" : "Send"}
        </button>
      </div>
    </div>
  );
}

function noteScopeLabel(n) {
  if (n.post_title) return n.post_title;
  if (n.post_id) return `Post ${n.post_id}`;
  if (n.day) return `Day ${String(n.day).slice(0, 10)}`;
  return "General";
}

function NoteItem({ note, isAdmin, onUpdate, showContext, onSeek }) {
  const [reply, setReply] = useState(note.reply || "");
  const [busy, setBusy] = useState(false);
  const open = note.status !== "done";
  const color = open ? NOTE_OPEN : NOTE_DONE;
  const act = async (status) => {
    setBusy(true);
    try { await onUpdate(note.id, status, reply.trim() || null); }
    finally { setBusy(false); }
  };
  const when = note.created_at ? new Date(note.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
  const ts = normalizeTimestampSeconds(note.timestamp_seconds);
  const tsLabel = ts == null ? "" : formatTimestamp(ts);
  return (
    <div style={{ background: "var(--surface-2, #F8F7F4)", border: "1px solid var(--border, #EBEBEB)", borderLeft: `3px solid ${color}`, borderRadius: 10, padding: "9px 11px" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "1px 7px", borderRadius: 999, fontSize: 10.5, fontWeight: 700, color, border: `1px solid ${color}`, background: "transparent" }}>
          <span style={{ width: 6, height: 6, borderRadius: "50%", background: color }} />{open ? "Open" : "Done"}
        </span>
        {tsLabel && (onSeek
          ? <button type="button" onClick={() => onSeek(ts)} title="Jump to this moment"
              style={{ display: "inline-flex", alignItems: "center", gap: 4, padding: "1px 8px", borderRadius: 999, border: `1px solid ${GOLD}`, background: GOLD + "1A", color: "var(--text, #111)", fontSize: 10.5, fontWeight: 700, cursor: "pointer" }}>▶ {tsLabel}</button>
          : <span style={{ padding: "1px 8px", borderRadius: 999, border: `1px solid ${GOLD}`, background: GOLD + "1A", color: "var(--text, #111)", fontSize: 10.5, fontWeight: 700 }}>{tsLabel}</span>)}
        {showContext && <span style={{ fontSize: 11, color: muted, fontWeight: 600 }}>{noteScopeLabel(note)}</span>}
        {when && <span style={{ fontSize: 11, color: faint, marginLeft: "auto" }}>{when}</span>}
      </div>
      <p style={{ fontSize: 13, lineHeight: 1.45, color: "var(--text, #111)", margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>{note.note}</p>
      {note.reply && (
        <p style={{ fontSize: 12.5, lineHeight: 1.45, color: muted, margin: "6px 0 0", paddingLeft: 8, borderLeft: `2px solid var(--border, #E5E5E5)` }}>
          <b style={{ color: "var(--text, #333)" }}>Reply:</b> {note.reply}
        </p>
      )}
      {isAdmin && open && (
        <div style={{ marginTop: 8 }}>
          <input value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Optional reply…" style={{ ...inputStyle, padding: "6px 9px" }} />
          <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}>
            <button onClick={() => act("done")} disabled={busy} style={primaryBtn({ background: NOTE_DONE, color: "#fff", opacity: busy ? 0.5 : 1 })}>{busy ? "Saving…" : "Mark done"}</button>
          </div>
        </div>
      )}
      {isAdmin && !open && (
        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 6 }}>
          <button onClick={() => act("open")} disabled={busy} style={ghostBtn({ fontSize: 12 })}>Reopen</button>
        </div>
      )}
    </div>
  );
}

// List of scoped notes + a composer. Used in the post popover, day popover, the
// general-note modal and (list only) the all-notes panel.
function NotesSection({ title, notes, scope, isAdmin, onCreate, onUpdate, showContext, playerTime, onSeek }) {
  return (
    <div>
      {title && <h3 style={{ fontSize: 13, fontWeight: 700, color: "var(--text, #111)", margin: "0 0 8px" }}>{title}</h3>}
      {notes.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 10 }}>
          {notes.map((n) => <NoteItem key={n.id} note={n} isAdmin={isAdmin} onUpdate={onUpdate} showContext={showContext} onSeek={onSeek} />)}
        </div>
      )}
      {onCreate && <NoteComposer placeholder="Add a note or request…" compact playerTime={playerTime} onSubmit={(text, ts) => onCreate({ ...scope, note: text, timestamp_seconds: ts })} />}
    </div>
  );
}

// ── modal shell (centred card + backdrop; works at every width) ──
function ModalShell({ children, onClose, width = 420 }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return (
    <div onClick={onClose} role="presentation" style={{ position: "fixed", inset: 0, background: "rgba(10,10,10,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, zIndex: 1000 }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" style={{ ...card, background: "var(--pop-bg, #fff)", width: `min(${width}px, 100%)`, maxHeight: "88vh", overflow: "auto", padding: 0 }}>
        {children}
      </div>
    </div>
  );
}

// ── platforms + caption editor (post popover) ──
const PLATFORM_NAME = { instagram: "Instagram", facebook: "Facebook", tiktok: "TikTok", youtube: "YouTube", linkedin: "LinkedIn" };
const CAPTION_MAX = 10000; // Silva OS's own limit
const fieldLabel = { fontSize: 12, fontWeight: 700, color: muted, margin: "0 0 6px" };

function PostEditor({ post, onSave, onDone, onDirty }) {
  const isStory = typeLabel(post.type) === "STORY";
  const [platforms, setPlatforms] = useState(post.platforms);
  const [caption, setCaption] = useState(post.caption);
  const [busy, setBusy] = useState(false);
  const platformsChanged = !samePlatforms(platforms, post.platforms);
  const captionChanged = !isStory && caption !== post.caption;
  const dirty = platformsChanged || captionChanged;
  useEffect(() => { onDirty(dirty); return () => onDirty(false); }, [dirty, onDirty]);

  const toggle = (name) => setPlatforms((l) => (l.includes(name) ? l.filter((x) => x !== name) : [...l, name]));
  const save = async () => {
    if (busy) return;
    if (!dirty) { onDone(); return; }
    setBusy(true);
    const ok = await onSave(post, { ...(captionChanged ? { caption } : {}), ...(platformsChanged ? { platforms } : {}) });
    setBusy(false);
    if (ok) onDone(); // refused: stay open with what was typed
  };
  const off = busy || platforms.length === 0;
  return (
    <div style={{ marginBottom: 16 }}>
      <p style={fieldLabel}>Platforms</p>
      <div role="group" aria-label="Platforms" style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 14 }}>
        {platformChoices(post).map((name) => {
          const on = platforms.includes(name);
          return (
            <button key={name} type="button" aria-pressed={on} disabled={busy} onClick={() => toggle(name)}
              style={{ display: "inline-flex", alignItems: "center", gap: 6, minHeight: 38, padding: "0 12px", borderRadius: 999, fontSize: 13, fontWeight: 600, fontFamily: "inherit", cursor: busy ? "default" : "pointer", color: on ? "var(--text, #111)" : muted, background: on ? GOLD + "2E" : "var(--surface-2, white)", border: `1px solid ${on ? GOLD : "var(--border, #E5E5E5)"}` }}>
              <span aria-hidden="true" style={{ width: 12, textAlign: "center" }}>{on ? "✓" : "+"}</span>{PLATFORM_NAME[name] || name}
            </button>
          );
        })}
      </div>
      {isStory ? (
        <p style={{ fontSize: 12.5, color: muted, margin: "0 0 12px" }}>Stories have no caption.</p>
      ) : (
        <label style={{ display: "block" }}>
          <span style={{ ...fieldLabel, display: "block" }}>Caption</span>
          <textarea value={caption} onChange={(e) => setCaption(e.target.value)} disabled={busy} maxLength={CAPTION_MAX} rows={8}
            placeholder="Write the caption…" style={{ ...inputStyle, fontSize: 16, lineHeight: 1.45 }} />
        </label>
      )}
      <div style={{ display: "flex", justifyContent: "flex-end", alignItems: "center", gap: 8, marginTop: 8 }}>
        {platforms.length === 0 && <span style={{ fontSize: 12, color: muted, marginRight: "auto" }}>Choose at least one platform.</span>}
        <button type="button" onClick={onDone} disabled={busy} style={ghostBtn({ minHeight: 38 })}>Cancel</button>
        <button type="button" onClick={save} disabled={off} style={primaryBtn({ minHeight: 38, opacity: off ? 0.5 : 1, cursor: off ? "default" : "pointer" })}>{busy ? "Saving…" : "Save"}</button>
      </div>
    </div>
  );
}

// ── post detail popover (media + meta + edit + notes) ──
function PostPopover({ post, notes, isAdmin, onCreate, onUpdate, onSave, onClose, onExpire }) {
  const [editing, setEditing] = useState(false);
  const videoRef = useRef(null);
  const [playerTime, setPlayerTime] = useState(0);   // live position, for "Add note at m:ss"
  const [expired, setExpired] = useState(false);      // signed URL 403/410'd on play
  const dirtyRef = useRef(false);
  const setDirty = useCallback((d) => { dirtyRef.current = d; }, []);
  // A stray tap outside (or Esc) never throws away a half-written caption unasked.
  const close = useCallback(() => {
    if (dirtyRef.current && !window.confirm("Discard your changes?")) return;
    onClose();
  }, [onClose]);
  // Click a note's m:ss chip → seek the player there and play.
  const seekTo = useCallback((sec) => {
    const v = videoRef.current;
    if (!v) return;
    try { v.currentTime = Math.max(0, Number(sec) || 0); v.play?.().catch(() => {}); } catch { /* ignore */ }
  }, []);
  // A signed link (~48h) can expire between the feed read and playback. Surface a clear
  // message and refetch the calendar so reopening the post gets a fresh URL.
  const onVideoError = useCallback(() => { setExpired(true); onExpire?.(); }, [onExpire]);
  const st = statusOf(post);
  const dateLabel = post.date ? new Date(post.date.slice(0, 10) + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "Not scheduled";
  const scoped = notes.filter((n) => n.post_id === post.id);
  const locked = readOnlyReason(post);
  // With no title of its own, the feed sends the caption's start: don't show it twice.
  const flat = (v) => v.replace(/\s+/g, " ").trim();
  const showTitle = post.title && !flat(post.caption).startsWith(flat(post.title).replace(/(…|\.\.\.)$/, "").trim());
  const hasVideo = !!post.videoUrl;
  return (
    <ModalShell onClose={close}>
      {hasVideo ? (
        // Vertical-friendly: the video sizes itself (contain), capped so portrait clips fit.
        <div style={{ position: "relative", width: "100%", background: "#000", borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: "hidden", display: "flex", justifyContent: "center" }}>
          <video ref={videoRef} src={post.videoUrl} poster={post.thumbnailUrl || undefined}
            controls preload="metadata" playsInline
            onTimeUpdate={(e) => setPlayerTime(e.currentTarget.currentTime || 0)}
            onError={onVideoError}
            style={{ width: "100%", maxHeight: "min(68vh, 560px)", objectFit: "contain", display: "block", background: "#000" }} />
          <div style={{ position: "absolute", top: 10, right: 10 }}><StatusBadge status={post.status} /></div>
          {expired && (
            <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", padding: 16, background: "rgba(10,10,10,0.72)", color: "#fff", fontSize: 13.5, fontWeight: 600 }}>
              Preview expired — reopen the post to watch it again.
            </div>
          )}
        </div>
      ) : (
        <div style={{ position: "relative", width: "100%", aspectRatio: "1.6", background: "var(--surface-2, #F3F4F6)", borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
          {post.thumbnailUrl
            ? <img src={post.thumbnailUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={(e) => { e.currentTarget.style.display = "none"; }} />
            : <div style={{ display: "flex", gap: 6 }}>{(post.platforms.length ? post.platforms : ["post"]).map((p, i) => <PlatformBadge key={i} name={p} color={muted} size={22} />)}</div>}
          <div style={{ position: "absolute", top: 10, right: 10 }}><StatusBadge status={post.status} /></div>
        </div>
      )}
      <div style={{ padding: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
          {post.platforms.map((p, i) => <PlatformBadge key={i} name={p} color={st.color} size={18} />)}
          {post.type && <span style={{ fontSize: 11, fontWeight: 700, color: muted, textTransform: "uppercase", letterSpacing: 0.4 }}>{post.type}</span>}
          {!locked && !editing && <button type="button" onClick={() => setEditing(true)} style={ghostBtn({ marginLeft: "auto", minHeight: 38, fontWeight: 600 })}>Edit</button>}
        </div>
        <p style={{ fontSize: 12, color: faint, margin: "0 0 8px" }}>{dateLabel}</p>
        {showTitle && <p style={{ fontSize: 15, fontWeight: 700, lineHeight: 1.35, color: "var(--text, #111)", margin: "0 0 8px", wordBreak: "break-word" }}>{post.title}</p>}
        {editing && !locked ? (
          <PostEditor post={post} onSave={onSave} onDone={() => setEditing(false)} onDirty={setDirty} />
        ) : (
          <>
            <p style={{ fontSize: 14, lineHeight: 1.5, color: "var(--text, #111)", margin: "0 0 16px", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
              {post.caption || <span style={{ color: faint, fontStyle: "italic" }}>No caption yet.</span>}
            </p>
            {locked && <p style={{ fontSize: 12.5, color: muted, margin: "-6px 0 16px" }}>{locked}</p>}
          </>
        )}
        <div style={{ borderTop: "1px solid var(--border-soft, #F0F0F0)", paddingTop: 12 }}>
          <NotesSection title={`Notes${scoped.length ? ` (${scoped.length})` : ""}`} notes={scoped} scope={{ post_id: post.id, post_title: postName(post) || null }} isAdmin={isAdmin} onCreate={onCreate} onUpdate={onUpdate} playerTime={hasVideo ? playerTime : null} onSeek={hasVideo ? seekTo : null} />
        </div>
      </div>
      <div style={{ padding: "0 16px 16px", textAlign: "right" }}>
        <button onClick={close} style={ghostBtn()}>Close</button>
      </div>
    </ModalShell>
  );
}

// ── day popover (posts of the day + day notes) ──
function DayPopover({ dayKey, posts, notes, isAdmin, onCreate, onUpdate, onOpenPost, onClose }) {
  const d = new Date(dayKey + "T00:00:00");
  const scoped = notes.filter((n) => n.day && String(n.day).slice(0, 10) === dayKey);
  return (
    <ModalShell onClose={onClose}>
      <div style={{ padding: 16 }}>
        <p style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)", margin: "0 0 12px" }}>{d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</p>
        {posts.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 14 }}>
            {posts.map((p) => <PostRow key={p.id} post={p} notes={notes} onClick={() => onOpenPost(p)} />)}
          </div>
        )}
        <div style={{ borderTop: posts.length ? "1px solid var(--border-soft, #F0F0F0)" : "none", paddingTop: posts.length ? 12 : 0 }}>
          <NotesSection title="Note for this day" notes={scoped} scope={{ day: dayKey }} isAdmin={isAdmin} onCreate={onCreate} onUpdate={onUpdate} />
        </div>
      </div>
      <div style={{ padding: "0 16px 16px", textAlign: "right" }}>
        <button onClick={onClose} style={ghostBtn()}>Close</button>
      </div>
    </ModalShell>
  );
}

// ── calendar cards / rows ──
// Rich calendar card (desktop month grid): a full card-width image band — a placeholder
// tile with the type label when there's no thumbnail, same height so nothing jumps — over
// the post title (1–2 lines, ellipsis) and a compact "type · platforms" row with a status
// dot. The card is a flex child that shares the cell's fixed post-area, so a 2-post day
// COMPRESSES the image band instead of making the week's row taller. `dense` (2+ posts)
// trims the title to one line and shrinks the image band's floor.
// Drag follows the Pipeline kanban's HTML5 pattern; only a post that can change is draggable.
function PostCard({ post, notes, dense, onClick, drag }) {
  const st = statusOf(post);
  const scoped = notes.filter((n) => n.post_id === post.id);
  const label = typeLabel(post.type);
  const abbr = post.platforms.length ? post.platforms.map(platformAbbr).join(" ") : "";
  const meta = abbr ? `${label} · ${abbr}` : label;
  const saving = drag.isSaving(post);
  const movable = canEditPost(post) && !saving;
  return (
    <div
      draggable={movable}
      onDragStart={(e) => {
        if (!movable) return;
        try {
          e.dataTransfer.setData("text/plain", post.id);
          e.dataTransfer.effectAllowed = "move";
        } catch { /* some browsers restrict dataTransfer during tests */ }
        drag.start(post);
      }}
      onDrag={drag.moving}
      onDragEnd={drag.end}
      onClick={(e) => { e.stopPropagation(); if (!drag.justMoved()) onClick(post); }}
      title={postName(post) || meta}
      style={{ opacity: saving ? 0.55 : 1, flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column", border: `1px solid ${st.border}`, borderLeft: `3px solid ${st.color}`, borderRadius: 7, overflow: "hidden", cursor: movable ? "grab" : "pointer", background: "var(--surface, #fff)" }}>
      {/* Image band — flexes to fill the card. Placeholder base (type label) is always
          present; the image sits on top and hides itself on error (height-stable). */}
      <div style={{ flex: "1 1 0", minHeight: dense ? 14 : 22, position: "relative", overflow: "hidden", background: "linear-gradient(135deg, var(--surface-inset, #EFEBE3), var(--surface-3, #E4DECF))" }}>
        <span style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 8, fontWeight: 800, letterSpacing: 0.3, color: "var(--accent, #8A6D2F)" }}>{label}</span>
        {post.thumbnailUrl && (
          <img src={post.thumbnailUrl} alt="" loading="lazy" draggable={false}
            onError={(e) => { e.currentTarget.style.display = "none"; }}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        )}
      </div>
      {/* Title + meta */}
      <div style={{ flex: "none", padding: "3px 5px 4px", background: st.bg }}>
        <div style={{ fontSize: 11, fontWeight: 650, lineHeight: 1.22, color: "var(--text, #222)", display: "-webkit-box", WebkitLineClamp: dense ? 1 : 2, WebkitBoxOrient: "vertical", overflow: "hidden", wordBreak: "break-word" }}>{postName(post) || "No caption yet."}</div>
        <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 2, minWidth: 0 }}>
          <StatusDot status={post.status} size={6} />
          <span style={{ fontSize: 9.5, fontWeight: 700, color: muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flex: 1, minWidth: 0, letterSpacing: 0.2 }}>{meta}</span>
          <NoteBadge notes={scoped} size={7} />
        </div>
      </div>
    </div>
  );
}

function PostRow({ post, notes, onClick }) {
  const st = statusOf(post);
  const scoped = notes ? notes.filter((n) => n.post_id === post.id) : [];
  return (
    <div onClick={() => onClick(post)} style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0, padding: "9px 11px", background: "var(--surface-2, #F8F7F4)", border: "1px solid var(--border, #EBEBEB)", borderLeft: `3px solid ${st.color}`, borderRadius: 10, cursor: "pointer" }}>
      <Thumb post={post} size={42} radius={8} />
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
          {post.platforms.slice(0, 3).map((p, i) => <PlatformBadge key={i} name={p} color={st.color} size={15} />)}
          {post.type && <span style={{ fontSize: 10, fontWeight: 700, color: faint, textTransform: "uppercase", letterSpacing: 0.3 }}>{post.type}</span>}
        </div>
        <p style={{ fontSize: 13, color: "var(--text, #111)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{postName(post) || "No caption yet."}</p>
      </div>
      <NoteBadge notes={scoped} />
      <StatusDot status={post.status} />
    </div>
  );
}

// ── desktop month grid ──
function MonthGrid({ anchor, byDay, notesByDay, notes, todayKey, onPost, onDay, onMove, isSaving }) {
  const dragRef = useRef(null);       // the post being dragged
  const justDragged = useRef(false);  // guards a click firing right after a drag
  const [dragging, setDragging] = useState(false); // fades the days it can't go to
  const [overKey, setOverKey] = useState(null);
  const minDay = lisbonToday();
  const drag = {
    isSaving,
    justMoved: () => justDragged.current,
    moving: () => { justDragged.current = true; },
    // Next tick: restyling the grid inside dragstart makes Chrome drop the drag.
    start: (post) => { dragRef.current = post; justDragged.current = false; setTimeout(() => { if (dragRef.current) setDragging(true); }, 0); },
    end: () => { dragRef.current = null; setDragging(false); setOverKey(null); setTimeout(() => { justDragged.current = false; }, 0); },
  };
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const gridStart = startOfWeekMon(first);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const month = anchor.getMonth();
  return (
    <div style={{ ...card, padding: 16 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 4, marginBottom: 6 }}>
        {WEEKDAYS.map((d) => <div key={d} style={{ fontSize: 11, color: faint, fontWeight: 700, textAlign: "center" }}>{d}</div>)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 4 }}>
        {cells.map((d, i) => {
          const key = ymd(d);
          const posts = byDay[key] || [];
          const dayNotes = notesByDay[key] || [];
          const inMonth = d.getMonth() === month;
          const isToday = key === todayKey;
          const past = isPastDay(key, minDay);
          const isOver = overKey === key;
          // Both dragenter and dragover: a quick flick can be released before any dragover.
          const accept = (e) => {
            if (!dragRef.current || past) return; // no preventDefault: not a drop target
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            if (!isOver) setOverKey(key);
          };
          return (
            <div key={i} onClick={() => onDay(key)} title="Open day / add a note"
              onDragEnter={accept}
              onDragOver={accept}
              onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setOverKey((k) => (k === key ? null : k)); }}
              onDrop={(e) => {
                e.preventDefault();
                const post = dragRef.current;
                drag.end();
                if (post && !past && post.date.slice(0, 10) !== key) onMove(post, key);
              }}
              style={{ height: CELL_H, opacity: dragging && past ? 0.35 : 1, transition: "opacity 120ms ease, border-color 120ms ease", border: `1px solid ${isOver ? "var(--accent, #C9A96E)" : "var(--border-soft, #F0F0F0)"}`, borderRadius: 8, padding: 5, background: isOver ? "var(--surface-3, #ECECEC)" : inMonth ? "var(--surface, white)" : "var(--surface-2, #FAFAF9)", overflow: "hidden", cursor: "pointer", display: "flex", flexDirection: "column" }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 3, flex: "none" }}>
                <NoteBadge notes={dayNotes} />
                <span style={{ fontSize: 12, fontWeight: isToday ? 700 : 500, color: isToday ? "var(--btn-primary-text, white)" : inMonth ? "var(--text-muted, #333)" : faint, background: isToday ? "var(--btn-primary-bg, #111)" : "transparent", borderRadius: "50%", width: 20, height: 20, display: "flex", alignItems: "center", justifyContent: "center", marginLeft: "auto" }}>{d.getDate()}</span>
              </div>
              {/* Fixed-height post area: up to 2 cards flex to share it (so 2 posts compress,
                  never grow the row), then "+N more". */}
              <div style={{ flex: "1 1 0", minHeight: 0, display: "flex", flexDirection: "column", gap: 3 }}>
                {posts.slice(0, 2).map((p) => <PostCard key={p.id} post={p} notes={notes} dense={posts.length > 1} onClick={onPost} drag={drag} />)}
                {posts.length > 2 && <div style={{ flex: "none", fontSize: 10, color: muted, fontWeight: 600, paddingLeft: 2 }}>+{posts.length - 2} more</div>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── mobile month grid + day agenda ──
function MobileMonth({ anchor, byDay, notesByDay, notes, todayKey, selectedDay, setSelectedDay, isAdmin, onPost, onCreate, onUpdate }) {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const gridStart = startOfWeekMon(first);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const month = anchor.getMonth();
  const dayPosts = byDay[selectedDay] || [];
  const dayNotes = (notesByDay[selectedDay] || []);
  const selDate = new Date(selectedDay + "T00:00:00");
  return (
    <div style={{ ...card, padding: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 2, marginBottom: 4 }}>
        {WEEKDAYS.map((d) => <div key={d} style={{ fontSize: 10, color: faint, fontWeight: 700, textAlign: "center" }}>{d[0]}</div>)}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7,1fr)", gap: 2 }}>
        {cells.map((d, i) => {
          const key = ymd(d);
          const posts = byDay[key] || [];
          const inMonth = d.getMonth() === month;
          const isToday = key === todayKey;
          const isSel = key === selectedDay;
          const hasNotes = (notesByDay[key] || []).length > 0;
          const dots = posts.slice(0, 3);
          return (
            <div key={i} onClick={() => setSelectedDay(key)} style={{ aspectRatio: "1", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", borderRadius: 8, cursor: "pointer", background: isSel ? "var(--surface-2, #F0EDE6)" : "transparent", position: "relative" }}>
              {hasNotes && <span style={{ position: "absolute", top: 4, right: 6, width: 6, height: 6, borderRadius: "50%", background: noteDot(notesByDay[key]) }} />}
              <span style={{ fontSize: 13, fontWeight: isToday ? 700 : 500, color: isToday ? "var(--btn-primary-text, white)" : inMonth ? "var(--text-muted, #333)" : "var(--text-ghost, #CCC)", background: isToday ? "var(--btn-primary-bg, #111)" : "transparent", borderRadius: "50%", width: 24, height: 24, display: "flex", alignItems: "center", justifyContent: "center" }}>{d.getDate()}</span>
              {dots.length > 0 && <span style={{ display: "flex", gap: 2, marginTop: 2, position: "absolute", bottom: 3 }}>{dots.map((p, j) => <StatusDot key={j} status={p.status} size={5} />)}</span>}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 14, borderTop: "1px solid var(--border-soft, #F0F0F0)", paddingTop: 12 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text, #111)", margin: "0 0 10px" }}>{selDate.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
        {dayPosts.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginBottom: 12 }}>
            {dayPosts.map((p) => <PostRow key={p.id} post={p} notes={notes} onClick={onPost} />)}
          </div>
        )}
        <NotesSection title="Note for this day" notes={dayNotes} scope={{ day: selectedDay }} isAdmin={isAdmin} onCreate={onCreate} onUpdate={onUpdate} />
      </div>
    </div>
  );
}

// ── all-notes panel (collapsible) ──
function NotesPanel({ notes, isAdmin, onUpdate }) {
  const [open, setOpen] = useState(false);
  const openCount = notes.filter((n) => n.status !== "done").length;
  return (
    <div style={{ marginBottom: 16 }}>
      <button onClick={() => setOpen((o) => !o)} style={ghostBtn({ display: "inline-flex", alignItems: "center", gap: 7, fontWeight: 600 })}>
        <span style={{ width: 8, height: 8, borderRadius: "50%", background: openCount ? NOTE_OPEN : (notes.length ? NOTE_DONE : "var(--border, #CCC)") }} />
        Notes ({openCount} open){notes.length ? ` · ${notes.length} total` : ""}
        <span style={{ color: faint }}>{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div style={{ ...card, padding: 14, marginTop: 10 }}>
          {notes.length === 0 ? (
            <p style={{ fontSize: 13, color: faint, textAlign: "center", padding: "12px 0", margin: 0 }}>No notes yet. Leave one on a post, a day, or as a general note.</p>
          ) : (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(260px, 1fr))", gap: 10 }}>
              {notes.map((n) => <NoteItem key={n.id} note={n} isAdmin={isAdmin} onUpdate={onUpdate} showContext />)}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

export default function ContentTab() {
  const isMobile = useIsMobile();
  const isWide = useMinWidth(1200); // right-rail backlog only on wide viewports
  // The app shell scrolls on <html> but wraps content in overflow:auto, which breaks
  // position:sticky. So on wide desktop we bound the calendar+rail row to the viewport
  // (calendar scrolls inside its column; the rail stays put) and size it from the row's
  // measured offset below the tab header.
  const railRowRef = useRef(null);
  const [railRowH, setRailRowH] = useState(null);
  const userName = useMemo(() => readUserName(), []);
  const isAdmin = userName.toLowerCase() === "daniel";
  const [posts, setPosts] = useState([]);
  const [notes, setNotes] = useState([]);
  const [loading, setLoading] = useState(true);
  const [everLoaded, setEverLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [anchor, setAnchor] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState(() => ymd(new Date()));
  const [selectedPost, setSelectedPost] = useState(null); // post popover (desktop)
  const [selectedDayKey, setSelectedDayKey] = useState(null); // day popover (desktop)
  const [generalOpen, setGeneralOpen] = useState(false);

  const loadNotes = useCallback(async () => { setNotes(await api.getContentNotes()); }, []);
  const load = useCallback(async () => {
    setLoading(true);
    const [cal] = await Promise.all([api.getContentCalendar(), loadNotes()]);
    setPosts(Array.isArray(cal.posts) ? cal.posts : []);
    setUnavailable(!!cal.unavailable);
    setLoading(false);
    setEverLoaded(true);
  }, [loadNotes]);
  // Refetch the calendar without the loading curtain — used when a signed video link has
  // expired, so reopening the post picks up a freshly-signed URL.
  const reloadQuiet = useCallback(async () => {
    const cal = await api.getContentCalendar();
    if (Array.isArray(cal.posts)) setPosts(cal.posts);
    setUnavailable(!!cal.unavailable);
  }, []);
  useEffect(() => { load(); }, [load]);

  // Size the wide-desktop calendar+rail row to fill the viewport below the tab header,
  // so the row (and its backlog rail) never scrolls off the page. absTop is the row's
  // offset from the document top — stable regardless of scroll position.
  useLayoutEffect(() => {
    if (!isWide || loading) { setRailRowH(null); return; }
    let raf = 0;
    const compute = () => {
      const el = railRowRef.current;
      if (!el) { raf = requestAnimationFrame(compute); return; } // row not mounted yet (loading transition)
      const absTop = el.getBoundingClientRect().top + window.scrollY;
      setRailRowH(Math.max(440, Math.round(window.innerHeight - absTop - 16)));
    };
    compute();
    window.addEventListener("resize", compute);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", compute); };
  }, [isWide, loading, unavailable]);

  // Create / update helpers reload notes so every badge + list stays in sync.
  const createNote = useCallback(async (payload) => { await api.createContentNote(payload); await loadNotes(); }, [loadNotes]);
  const updateNote = useCallback(async (id, status, reply) => { await api.updateContentNote({ id, status, reply }); await loadNotes(); }, [loadNotes]);

  // Edits. The card changes in place from Silva OS's answer; a refusal shows its message.
  const [toast, setToast] = useState(null); // { text, error }
  const toastTimer = useRef(null);
  useEffect(() => () => clearTimeout(toastTimer.current), []);
  const showToast = useCallback((text, error = false) => {
    clearTimeout(toastTimer.current);
    setToast({ text, error });
    toastTimer.current = setTimeout(() => setToast(null), error ? 7000 : 2500);
  }, []);
  const [saving, setSaving] = useState([]); // posts with a move on its way
  const isSaving = useCallback((p) => saving.some((x) => samePost(x, p)), [saving]);
  // Apply a write response, but keep the media (thumbnail/video) from the post as it was —
  // calendar-write answers don't carry those fields (signed links come only from a feed read).
  const replacePost = useCallback((next) => {
    setPosts((l) => l.map((p) => (samePost(p, next) ? mergeEditedPost(p, next) : p)));
    setSelectedPost((p) => (samePost(p, next) ? mergeEditedPost(p, next) : p));
  }, []);
  const send = useCallback((post, op, change) => api.updateContentPost({ op, postId: post.id, month: postMonth(post), ...change }), []);

  const movePost = useCallback(async (post, dayKey) => {
    const moved = withDay(post, dayKey);
    // Optimistic, matched on the post as it was: a day of another month changes the match.
    const swap = (from, to) => setPosts((l) => l.map((p) => (samePost(p, from) ? to : p)));
    swap(post, moved);
    setSaving((l) => [...l, moved]);
    try {
      // Keep the media from the optimistic post (= the last feed payload) — the move
      // response doesn't carry thumbnail/video.
      swap(moved, mergeEditedPost(moved, await send(post, "move", { newDate: dayKey })));
      showToast("Saved");
    } catch (e) {
      swap(moved, post);
      showToast(e.message, true);
    } finally {
      setSaving((l) => l.filter((x) => x !== moved));
    }
  }, [send, showToast]);

  // Caption and platforms are two changes in Silva OS: what the first one saved stays even
  // if the second is refused.
  const savePost = useCallback(async (post, change) => {
    try {
      for (const op of ["caption", "platforms"]) {
        if (op in change) replacePost(await send(post, op, { [op]: change[op] }));
      }
      showToast("Saved");
      return true;
    } catch (e) {
      showToast(e.message, true);
      return false;
    }
  }, [send, replacePost, showToast]);

  const dayKey = (p) => (p.date ? p.date.slice(0, 10) : null);
  const byDay = useMemo(() => {
    const m = {};
    for (const p of posts) { const k = dayKey(p); if (k) (m[k] ||= []).push(p); }
    return m;
  }, [posts]);
  const backlog = useMemo(() => posts.filter((p) => !dayKey(p)), [posts]);
  const notesByDay = useMemo(() => {
    const m = {};
    for (const n of notes) { if (n.day) (m[String(n.day).slice(0, 10)] ||= []).push(n); }
    return m;
  }, [notes]);
  const generalNotes = useMemo(() => notes.filter((n) => !n.post_id && !n.day), [notes]);

  const monthPrefix = `${anchor.getFullYear()}-${String(anchor.getMonth() + 1).padStart(2, "0")}`;
  const monthCounts = useMemo(() => {
    let scheduled = 0, published = 0;
    for (const p of posts) {
      const k = dayKey(p);
      if (!k || !k.startsWith(monthPrefix)) continue;
      if (p.status === "scheduled") scheduled++;
      else if (p.status === "published") published++;
    }
    return { scheduled, published };
  }, [posts, monthPrefix]);

  const todayKey = ymd(new Date());
  const step = (dir) => setAnchor((a) => addMonths(a, dir));
  const goToday = () => { const n = new Date(); setAnchor(n); setSelectedDay(ymd(n)); };
  const title = `${MONTHS[anchor.getMonth()]} ${anchor.getFullYear()}`;
  const closePost = useCallback(() => setSelectedPost(null), []);
  const openPostFromDay = (p) => { setSelectedDayKey(null); setSelectedPost(p); };

  // Backlog body — reused in the desktop right rail (railed) and the below-calendar
  // fallback. Railed → single column + a plain empty line (the rail is itself a card);
  // otherwise the responsive grid + a boxed empty state.
  const renderBacklog = (railed) => (
    <>
      <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
        <h2 style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>Backlog</h2>
        <span style={{ fontSize: 12, color: faint }}>Being prepared — not scheduled yet.</span>
      </div>
      {backlog.length === 0 ? (
        railed
          ? <p style={{ fontSize: 13, color: faint, margin: "2px 2px 0" }}>Nothing in the backlog.</p>
          : <div style={{ ...card, padding: "18px 16px", textAlign: "center", color: faint, fontSize: 13 }}>Nothing in the backlog.</div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: railed || isMobile ? "1fr" : "repeat(auto-fill, minmax(260px, 1fr))", gap: 10 }}>
          {backlog.map((p) => <PostRow key={p.id} post={p} notes={notes} onClick={setSelectedPost} />)}
        </div>
      )}
    </>
  );

  return (
    <div>
      <div style={{ marginBottom: 18 }}>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>Content</h1>
        <p style={{ fontSize: 13, color: muted, margin: "3px 0 0" }}>Your posting calendar — prepared and scheduled by the Silva Visuals team. {isMobile ? "Open a post to change its caption or platforms." : "Drag a post to another day, or open it to change its caption or platforms."} Leave a note on any post or day and the team gets it.</p>
      </div>

      <LoadingBar loading={loading} variant={everLoaded ? "mini" : "full"} label="Loading content…">
        {!loading && (
          <>
            {unavailable && (
              <div style={{ ...card, padding: "12px 16px", marginBottom: 16, fontSize: 13, color: muted }}>
                The content calendar is temporarily unavailable. Your schedule will appear here once the connection is restored.
              </div>
            )}

            <NotesPanel notes={notes} isAdmin={isAdmin} onUpdate={updateNote} />

            {/* Header: month navigation + counts + general-note */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <button onClick={() => step(-1)} style={ghostBtn({ fontWeight: 700 })} aria-label="Previous month">‹</button>
                <button onClick={() => step(1)} style={ghostBtn({ fontWeight: 700 })} aria-label="Next month">›</button>
                <button onClick={goToday} style={ghostBtn()}>Today</button>
                <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)", marginLeft: 4 }}>{title}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 12, fontWeight: 600, color: muted }}>
                  <span style={{ display: "flex", alignItems: "center", gap: 5 }}><StatusDot status="scheduled" />{monthCounts.scheduled} scheduled</span>
                  <span style={{ display: "flex", alignItems: "center", gap: 5 }}><StatusDot status="published" />{monthCounts.published} published</span>
                </div>
                <button onClick={() => setGeneralOpen(true)} style={ghostBtn({ fontWeight: 600 })}>General note</button>
              </div>
            </div>

            {isMobile ? (
              <>
                <MobileMonth anchor={anchor} byDay={byDay} notesByDay={notesByDay} notes={notes} todayKey={todayKey} selectedDay={selectedDay} setSelectedDay={setSelectedDay} isAdmin={isAdmin} onPost={setSelectedPost} onCreate={createNote} onUpdate={updateNote} />
                <div style={{ marginTop: 20 }}>{renderBacklog(false)}</div>
              </>
            ) : isWide ? (
              // Wide desktop: calendar + a Backlog rail beside it. The row is bounded to
              // the viewport so the calendar scrolls inside its own column while the rail
              // stays put (position:sticky can't be used — see railRowH above).
              <div ref={railRowRef} style={{ display: "flex", gap: 16, alignItems: "stretch", height: railRowH || undefined, minHeight: 440 }}>
                <div style={{ flex: 1, minWidth: 0, overflowY: "auto", paddingRight: 2 }}>
                  <MonthGrid anchor={anchor} byDay={byDay} notesByDay={notesByDay} notes={notes} todayKey={todayKey} onPost={setSelectedPost} onDay={setSelectedDayKey} onMove={movePost} isSaving={isSaving} />
                </div>
                <aside style={{ ...card, width: 296, flex: "none", padding: 14, overflowY: "auto" }}>
                  {renderBacklog(true)}
                </aside>
              </div>
            ) : (
              // Narrow desktop / side-pane: keep the calendar full width, Backlog below.
              <>
                <MonthGrid anchor={anchor} byDay={byDay} notesByDay={notesByDay} notes={notes} todayKey={todayKey} onPost={setSelectedPost} onDay={setSelectedDayKey} onMove={movePost} isSaving={isSaving} />
                <div style={{ marginTop: 20 }}>{renderBacklog(false)}</div>
              </>
            )}
          </>
        )}
      </LoadingBar>

      {selectedPost && <PostPopover key={selectedPost.id} post={selectedPost} notes={notes} isAdmin={isAdmin} onCreate={createNote} onUpdate={updateNote} onSave={savePost} onClose={closePost} onExpire={reloadQuiet} />}
      {selectedDayKey && <DayPopover dayKey={selectedDayKey} posts={byDay[selectedDayKey] || []} notes={notes} isAdmin={isAdmin} onCreate={createNote} onUpdate={updateNote} onOpenPost={openPostFromDay} onClose={() => setSelectedDayKey(null)} />}
      {toast && (
        <div role={toast.error ? "alert" : "status"} style={{
          position: "fixed", left: "50%", transform: "translateX(-50%)",
          bottom: "calc(20px + env(safe-area-inset-bottom))", zIndex: 1100,
          background: "var(--pop-bg, #111)", color: "var(--text-strong, white)",
          border: `1px solid ${toast.error ? "var(--danger, #DC2626)" : "var(--border, transparent)"}`, borderRadius: 12,
          padding: "12px 16px", boxShadow: "var(--shadow-pop, 0 10px 40px rgba(0,0,0,0.28))",
          fontSize: 13, lineHeight: 1.4, width: "max-content", maxWidth: "min(420px, calc(100vw - 32px))", boxSizing: "border-box",
        }}>{toast.text}</div>
      )}
      {generalOpen && (
        <ModalShell onClose={() => setGeneralOpen(false)}>
          <div style={{ padding: 16 }}>
            <p style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)", margin: "0 0 4px" }}>General note</p>
            <p style={{ fontSize: 12, color: faint, margin: "0 0 12px" }}>Not tied to a specific post or day.</p>
            <NotesSection notes={generalNotes} scope={{}} isAdmin={isAdmin} onCreate={createNote} onUpdate={updateNote} />
          </div>
          <div style={{ padding: "0 16px 16px", textAlign: "right" }}>
            <button onClick={() => setGeneralOpen(false)} style={ghostBtn()}>Close</button>
          </div>
        </ModalShell>
      )}
    </div>
  );
}

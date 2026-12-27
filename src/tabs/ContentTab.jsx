import { useState, useEffect, useMemo, useCallback } from "react";
import * as api from "../api";
import LoadingBar from "../components/LoadingBar";
import { GOLD } from "../constants";
import { ymd, addMonths, startOfWeekMon, addDays } from "../calendarUtils";

// Brandon-only "Content" page: a VIEW-ONLY month calendar of Brandon's posting
// schedule, proxied from Silva OS (api/brandon-store.js?resource=content-calendar).
// Brandon has no Silva OS access, so there are NO links to the portal anywhere here.
// English UI, glass style, theme-aware via theme.css tokens, usable down to 390px.
// Never rendered for swplaces (contentEnabled absent).

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]; // Monday-first, matches startOfWeekMon

// Status → accent colour + soft background + label. Theme tokens with literal
// fallbacks so dark and light both read well and swplaces is never affected.
const STATUS = {
  scheduled: { color: GOLD, bg: GOLD + "22", border: GOLD + "55", label: "Scheduled" },
  published: { color: "var(--ok, #3F9D3F)", bg: "var(--ok-bg, rgba(74,222,128,0.16))", border: "var(--ok-border, rgba(34,197,94,0.30))", label: "Published" },
  failed: { color: "var(--danger, #DC2626)", bg: "var(--danger-bg, rgba(244,63,94,0.10))", border: "var(--danger-border, rgba(244,63,94,0.28))", label: "Failed" },
  backlog: { color: "var(--text-muted, #6B7280)", bg: "var(--surface-2, #F3F4F6)", border: "var(--border, #E5E5E5)", label: "In preparation" },
};
const statusOf = (p) => STATUS[p?.status] || STATUS.backlog;

const card = {
  background: "var(--surface, #fff)",
  border: "1px solid var(--border, #EBEBEB)",
  borderRadius: 16,
  boxShadow: "var(--shadow-card, 0 1px 3px rgba(0,0,0,0.05))",
};
const muted = "var(--text-muted, #6B6B6B)";
const faint = "var(--text-faint, #AEAEAE)";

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

// Compact platform glyph. Known platforms get a short monogram in a rounded badge;
// unknown ones fall back to the first letter. Tinted by the post's status colour.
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

function StatusBadge({ status }) {
  const st = statusOf({ status });
  return (
    <span style={{ display: "inline-flex", alignItems: "center", gap: 5, padding: "2px 8px", borderRadius: 999, fontSize: 11, fontWeight: 700, color: st.color, background: st.bg, border: `1px solid ${st.border}` }}>
      <StatusDot status={status} size={6} />{st.label}
    </span>
  );
}

// ── Post detail popover (centred card + backdrop; works at every width) ──
function PostPopover({ post, onClose }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  if (!post) return null;
  const st = statusOf(post);
  const dateLabel = post.date ? new Date(post.date.slice(0, 10) + "T00:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "Not scheduled";
  return (
    <div onClick={onClose} role="presentation" style={{ position: "fixed", inset: 0, background: "rgba(10,10,10,0.45)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16, zIndex: 1000 }}>
      <div onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" style={{ ...card, width: "min(380px, 100%)", maxHeight: "85vh", overflow: "auto", padding: 0 }}>
        {/* Thumbnail, or a platform-tinted placeholder when null */}
        <div style={{ position: "relative", width: "100%", aspectRatio: "1.6", background: "var(--surface-2, #F3F4F6)", borderTopLeftRadius: 16, borderTopRightRadius: 16, overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
          {post.thumbnailUrl
            ? <img src={post.thumbnailUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={(e) => { e.currentTarget.style.display = "none"; }} />
            : <div style={{ display: "flex", gap: 6 }}>{(post.platforms.length ? post.platforms : ["post"]).map((p, i) => <PlatformBadge key={i} name={p} color={muted} size={22} />)}</div>}
          <div style={{ position: "absolute", top: 10, right: 10 }}><StatusBadge status={post.status} /></div>
        </div>
        <div style={{ padding: 16 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", marginBottom: 10 }}>
            {post.platforms.map((p, i) => <PlatformBadge key={i} name={p} color={st.color} size={18} />)}
            {post.type && <span style={{ fontSize: 11, fontWeight: 700, color: muted, textTransform: "uppercase", letterSpacing: 0.4 }}>{post.type}</span>}
          </div>
          <p style={{ fontSize: 12, color: faint, margin: "0 0 8px" }}>{dateLabel}</p>
          <p style={{ fontSize: 14, lineHeight: 1.5, color: "var(--text, #111)", margin: 0, whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
            {post.caption || <span style={{ color: faint, fontStyle: "italic" }}>No caption yet.</span>}
          </p>
        </div>
        <div style={{ padding: "0 16px 16px", textAlign: "right" }}>
          <button onClick={onClose} style={{ background: "var(--btn-primary-bg, #111)", color: "var(--btn-primary-text, white)", border: "none", borderRadius: 8, padding: "7px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" }}>Close</button>
        </div>
      </div>
    </div>
  );
}

// A single chip inside a calendar day cell (desktop).
function PostChip({ post, onClick }) {
  const st = statusOf(post);
  const label = post.platforms.length ? post.platforms.map(platformAbbr).join(" ") : (post.type || "Post");
  return (
    <div onClick={(e) => { e.stopPropagation(); onClick(post); }} title={post.caption || label}
      style={{ display: "flex", alignItems: "center", gap: 5, background: st.bg, border: `1px solid ${st.border}`, borderLeft: `3px solid ${st.color}`, borderRadius: 5, padding: "2px 5px", fontSize: 11, lineHeight: 1.3, cursor: "pointer", overflow: "hidden", whiteSpace: "nowrap", textOverflow: "ellipsis", marginBottom: 2, color: "var(--text, #222)" }}>
      <StatusDot status={post.status} size={6} />
      <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{label}</span>
    </div>
  );
}

// ── Desktop month grid ──
function MonthGrid({ anchor, byDay, todayKey, onPost }) {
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
          const inMonth = d.getMonth() === month;
          const isToday = key === todayKey;
          return (
            <div key={i} style={{ minHeight: 98, border: "1px solid var(--border-soft, #F0F0F0)", borderRadius: 8, padding: 5, background: inMonth ? "var(--surface, white)" : "var(--surface-2, #FAFAF9)", overflow: "hidden" }}>
              <div style={{ display: "flex", justifyContent: "flex-end", marginBottom: 2 }}>
                <span style={{ fontSize: 12, fontWeight: isToday ? 700 : 500, color: isToday ? "var(--btn-primary-text, white)" : inMonth ? "var(--text-muted, #333)" : faint, background: isToday ? "var(--btn-primary-bg, #111)" : "transparent", borderRadius: "50%", width: 20, height: 20, display: "flex", alignItems: "center", justifyContent: "center" }}>{d.getDate()}</span>
              </div>
              {posts.slice(0, 3).map((p) => <PostChip key={p.id} post={p} onClick={onPost} />)}
              {posts.length > 3 && <div style={{ fontSize: 10, color: muted, fontWeight: 600, paddingLeft: 2 }}>+{posts.length - 3} more</div>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ── Mobile month grid + agenda for the selected day ──
function MobileMonth({ anchor, byDay, todayKey, selectedDay, setSelectedDay, onPost }) {
  const first = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
  const gridStart = startOfWeekMon(first);
  const cells = Array.from({ length: 42 }, (_, i) => addDays(gridStart, i));
  const month = anchor.getMonth();
  const dayPosts = byDay[selectedDay] || [];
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
          // Up to 3 status dots summarising the day's posts.
          const dots = posts.slice(0, 3);
          return (
            <div key={i} onClick={() => setSelectedDay(key)} style={{ aspectRatio: "1", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", borderRadius: 8, cursor: "pointer", background: isSel ? "var(--surface-2, #F0EDE6)" : "transparent", position: "relative" }}>
              <span style={{ fontSize: 13, fontWeight: isToday ? 700 : 500, color: isToday ? "var(--btn-primary-text, white)" : inMonth ? "var(--text-muted, #333)" : "var(--text-ghost, #CCC)", background: isToday ? "var(--btn-primary-bg, #111)" : "transparent", borderRadius: "50%", width: 24, height: 24, display: "flex", alignItems: "center", justifyContent: "center" }}>{d.getDate()}</span>
              {dots.length > 0 && (
                <span style={{ display: "flex", gap: 2, marginTop: 2, position: "absolute", bottom: 3 }}>
                  {dots.map((p, j) => <StatusDot key={j} status={p.status} size={5} />)}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div style={{ marginTop: 14, borderTop: "1px solid var(--border-soft, #F0F0F0)", paddingTop: 12 }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text, #111)", margin: "0 0 10px" }}>{selDate.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" })}</p>
        {dayPosts.length === 0 ? (
          <p style={{ fontSize: 13, color: faint, textAlign: "center", padding: "16px 0", margin: 0 }}>No posts this day.</p>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {dayPosts.map((p) => <PostRow key={p.id} post={p} onClick={onPost} />)}
          </div>
        )}
      </div>
    </div>
  );
}

// Compact tappable row used in the mobile agenda and the backlog list.
function PostRow({ post, onClick }) {
  const st = statusOf(post);
  return (
    <div onClick={() => onClick(post)} style={{ display: "flex", gap: 10, alignItems: "center", minWidth: 0, padding: "9px 11px", background: "var(--surface-2, #F8F7F4)", border: "1px solid var(--border, #EBEBEB)", borderLeft: `3px solid ${st.color}`, borderRadius: 10, cursor: "pointer" }}>
      <div style={{ width: 42, height: 42, borderRadius: 8, flex: "none", background: "var(--surface-3, #ECECEC)", overflow: "hidden", display: "flex", alignItems: "center", justifyContent: "center" }}>
        {post.thumbnailUrl
          ? <img src={post.thumbnailUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} onError={(e) => { e.currentTarget.style.display = "none"; }} />
          : <PlatformBadge name={post.platforms[0] || "post"} color={muted} size={18} />}
      </div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
          {post.platforms.slice(0, 3).map((p, i) => <PlatformBadge key={i} name={p} color={st.color} size={15} />)}
          {post.type && <span style={{ fontSize: 10, fontWeight: 700, color: faint, textTransform: "uppercase", letterSpacing: 0.3 }}>{post.type}</span>}
        </div>
        <p style={{ fontSize: 13, color: "var(--text, #111)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{post.caption || "No caption yet."}</p>
      </div>
      <StatusDot status={post.status} />
    </div>
  );
}

export default function ContentTab() {
  const isMobile = useIsMobile();
  const [posts, setPosts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [everLoaded, setEverLoaded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [anchor, setAnchor] = useState(() => new Date());
  const [selectedDay, setSelectedDay] = useState(() => ymd(new Date()));
  const [selected, setSelected] = useState(null); // post shown in the popover

  const load = useCallback(async () => {
    setLoading(true);
    const res = await api.getContentCalendar();
    setPosts(Array.isArray(res.posts) ? res.posts : []);
    setUnavailable(!!res.unavailable);
    setLoading(false);
    setEverLoaded(true);
  }, []);
  useEffect(() => { load(); }, [load]);

  // Dated posts grouped by local day key; undated posts are the backlog.
  const dayKey = (p) => (p.date ? p.date.slice(0, 10) : null);
  const byDay = useMemo(() => {
    const m = {};
    for (const p of posts) { const k = dayKey(p); if (k) (m[k] ||= []).push(p); }
    return m;
  }, [posts]);
  const backlog = useMemo(() => posts.filter((p) => !dayKey(p)), [posts]);

  // Counts for the displayed month.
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

  const btn = (extra) => ({ border: "1px solid var(--border, #E5E5E5)", background: "var(--surface-2, white)", borderRadius: 8, padding: "6px 10px", fontSize: 13, cursor: "pointer", color: muted, ...extra });

  return (
    <div>
      <div style={{ marginBottom: 18 }}>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>Content</h1>
        <p style={{ fontSize: 13, color: muted, margin: "3px 0 0" }}>Your posting calendar — prepared and scheduled by the Silva Visuals team.</p>
      </div>

      <LoadingBar loading={loading} variant={everLoaded ? "mini" : "full"} label="Loading content…">
        {!loading && (
          <>
            {unavailable && (
              <div style={{ ...card, padding: "12px 16px", marginBottom: 16, fontSize: 13, color: muted }}>
                The content calendar is temporarily unavailable. Your schedule will appear here once the connection is restored.
              </div>
            )}

            {/* Header: month navigation + counts */}
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 14, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <button onClick={() => step(-1)} style={btn({ fontWeight: 700 })} aria-label="Previous month">‹</button>
                <button onClick={() => step(1)} style={btn({ fontWeight: 700 })} aria-label="Next month">›</button>
                <button onClick={goToday} style={btn()}>Today</button>
                <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)", marginLeft: 4 }}>{title}</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 14, fontSize: 12, fontWeight: 600, color: muted }}>
                <span style={{ display: "flex", alignItems: "center", gap: 5 }}><StatusDot status="scheduled" />{monthCounts.scheduled} scheduled</span>
                <span style={{ display: "flex", alignItems: "center", gap: 5 }}><StatusDot status="published" />{monthCounts.published} published</span>
              </div>
            </div>

            {isMobile
              ? <MobileMonth anchor={anchor} byDay={byDay} todayKey={todayKey} selectedDay={selectedDay} setSelectedDay={setSelectedDay} onPost={setSelected} />
              : <MonthGrid anchor={anchor} byDay={byDay} todayKey={todayKey} onPost={setSelected} />}

            {/* Backlog — undated posts being prepared */}
            <div style={{ marginTop: 20 }}>
              <div style={{ display: "flex", alignItems: "baseline", gap: 10, marginBottom: 10, flexWrap: "wrap" }}>
                <h2 style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>Backlog</h2>
                <span style={{ fontSize: 12, color: faint }}>Being prepared — not scheduled yet.</span>
              </div>
              {backlog.length === 0 ? (
                <div style={{ ...card, padding: "18px 16px", textAlign: "center", color: faint, fontSize: 13 }}>Nothing in the backlog.</div>
              ) : (
                <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "repeat(auto-fill, minmax(260px, 1fr))", gap: 10 }}>
                  {backlog.map((p) => <PostRow key={p.id} post={p} onClick={setSelected} />)}
                </div>
              )}
            </div>
          </>
        )}
      </LoadingBar>

      {selected && <PostPopover post={selected} onClose={() => setSelected(null)} />}
    </div>
  );
}

import { useState, useEffect, useMemo, useCallback } from "react";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid } from "recharts";
import { GOLD } from "../constants";
import * as api from "../api";
import { computeSegments, computeCustomSegments, makeCustomSegment, recipientsForSegment } from "../../api/_adapters/emailSegments";
import { autoMatchListings, listingToCampaignProperty } from "../../api/_adapters/listings";
import { renderCampaignEmail } from "../../api/_adapters/emailTemplate";
import CampaignModal from "../components/CampaignModal";
import SegmentModal from "../components/SegmentModal";
import AutomationsView from "../components/AutomationsView";
import LoadingBar from "../components/LoadingBar";

// Brandon-only "Emails" page (Phase 1): audience segments computed from leads, and
// manual broadcast campaigns sent via Resend with mandatory unsubscribe. Glass style,
// theme-aware via theme.css tokens. Never rendered for swplaces (emailsEnabled off).

const card = {
  background: "var(--surface-2, #fff)",
  border: "1px solid var(--border, #E8E4DC)",
  borderRadius: 16,
  boxShadow: "var(--shadow-card, 0 1px 3px rgba(0,0,0,0.05))",
};
const muted = "var(--text-muted, #6B6B6B)";
const faint = "var(--text-faint, #AEAEAE)";

// Quieter sentence-case section label (shared by Overview and the Segments view).
const sectionLabel = { fontSize: 12, fontWeight: 650, color: muted, margin: "0 0 10px" };

const GROUP_LABELS = { list: "Lists", budget: "By budget", area: "By area" };
const GROUP_ORDER = ["list", "budget", "area"];

// One Overview KPI card (glass stat). Caller supplies the value/sub content.
function OvStat({ label, children }) {
  return (
    <div style={{ ...card, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 5, minWidth: 0 }}>
      <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.5px", textTransform: "uppercase", color: faint }}>{label}</span>
      {children}
    </div>
  );
}

function SegmentCard({ seg, onUse, onEdit, onDelete }) {
  return (
    <div style={{ ...card, padding: "13px 15px", display: "flex", flexDirection: "column", gap: 8, minWidth: 0 }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 10 }}>
        <span style={{ fontSize: 13, fontWeight: 650, color: "var(--text, #111)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis" }}>{seg.name}</span>
        <span style={{ fontSize: 20, fontWeight: 700, color: "var(--text, #111)", lineHeight: 1 }}>{seg.emailable}</span>
      </div>
      <div style={{ fontSize: 11, color: faint, marginTop: -4 }}>emailable {seg.emailable === 1 ? "lead" : "leads"}</div>
      {seg.breakdown.length > 0 && (
        <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
          {seg.breakdown.map((b) => (
            <span key={b.label} style={{ fontSize: 10.5, color: muted, background: "var(--surface-inset, #F3F1EC)", border: "1px solid var(--border-soft, #ECE8E0)", borderRadius: 20, padding: "2px 8px", whiteSpace: "nowrap" }}>
              {b.label} · {b.count}
            </span>
          ))}
        </div>
      )}
      <div style={{ marginTop: 2, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <button onClick={() => onUse(seg)} disabled={seg.emailable === 0}
          style={{ border: "none", background: "transparent", color: seg.emailable === 0 ? faint : "var(--accent, #8A6D2F)", cursor: seg.emailable === 0 ? "default" : "pointer", fontSize: 12, fontWeight: 600, padding: 0 }}>
          New campaign →
        </button>
        {onEdit && (
          <button onClick={() => onEdit(seg)} style={{ border: "none", background: "transparent", color: muted, cursor: "pointer", fontSize: 12, fontWeight: 600, padding: 0 }}>Edit</button>
        )}
        {onDelete && (
          <button onClick={() => onDelete(seg)} style={{ border: "none", background: "transparent", color: muted, cursor: "pointer", fontSize: 12, fontWeight: 600, padding: 0, marginLeft: "auto" }}>Delete</button>
        )}
      </div>
    </div>
  );
}

function StatusBadge({ status }) {
  const map = {
    sent: { bg: "var(--accent-tint, #F3EEE2)", fg: "var(--accent, #8A6D2F)", label: "Sent" },
    complete: { bg: "var(--accent-tint, #F3EEE2)", fg: "var(--accent, #8A6D2F)", label: "Complete" },
    sending: { bg: "#E0F2FE", fg: "#075985", label: "Sending" },
    test: { bg: "#FEF3C7", fg: "#92400E", label: "Test sent" },
    draft: { bg: "var(--surface-inset, #F0F0F0)", fg: muted, label: "Draft" },
  };
  const c = map[status] || map.draft;
  return <span style={{ fontSize: 11, fontWeight: 600, color: c.fg, background: c.bg, borderRadius: 20, padding: "2px 10px" }}>{c.label}</span>;
}

// Right-hand count for a campaign row. A queued/sending campaign shows live drip
// progress ("Sent 160 of 220 · ~80/day"); anything else shows the final tally.
function CampaignProgress({ c, dailyBudget }) {
  const sent = c.sent_count ?? 0;
  const total = c.recipient_count ?? 0;
  const text = c.status === "sending"
    ? `Sent ${sent} of ${total} · ~${dailyBudget}/day`
    : `${sent}/${total} sent`;
  return <div style={{ fontSize: 12, color: muted, whiteSpace: "nowrap" }}>{text}</div>;
}

// Chart ink that works in both brandon themes (recharts SVG props can't use CSS var()),
// mirroring the Ads tab. swplaces never renders this component (emailsEnabled off).
function emailChartInk() {
  const dark = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "brandon-dark";
  return {
    grid: dark ? "rgba(255,255,255,0.08)" : "#EFEDE8",
    tick: dark ? "#8C867C" : "#AAA",
    bar: dark ? "rgba(201,169,110,0.30)" : "#E7DFCB",
  };
}
const pct = (r) => (r == null ? "—" : `${Math.round(r * 100)}%`);

// One performance row: name, sent count, open%, click%. "—" rates for sends predating
// the webhook (hasEvents false). A small bounce/complaint flag when present.
function PerfRow({ label, emoji, sent, openRate, clickRate, hasEvents, bounced, complained }) {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto", gap: 10, alignItems: "center", padding: "7px 0", borderTop: "1px solid var(--border-soft, #ECE8E0)" }}>
      <span style={{ fontSize: 12.5, color: "var(--text, #111)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", minWidth: 0 }}>
        {emoji ? `${emoji} ` : ""}{label}
        {(bounced > 0 || complained > 0) && (
          <span style={{ fontSize: 10.5, color: "var(--danger, #B91C1C)", marginLeft: 8 }}>
            {bounced > 0 ? `${bounced} bounced` : ""}{bounced > 0 && complained > 0 ? " · " : ""}{complained > 0 ? `${complained} spam` : ""}
          </span>
        )}
      </span>
      <span style={{ fontSize: 12.5, color: muted, textAlign: "right", width: 58 }}>{sent} sent</span>
      <span style={{ fontSize: 12.5, fontWeight: 650, color: hasEvents ? "var(--text, #111)" : faint, textAlign: "right", width: 48 }}>{pct(openRate)}</span>
      <span style={{ fontSize: 12.5, fontWeight: 650, color: hasEvents ? "var(--text, #111)" : faint, textAlign: "right", width: 48 }}>{pct(clickRate)}</span>
    </div>
  );
}

// Overview analytics: weekly sent bars, per-campaign / per-automation open & click rates,
// and section counts. Styling matches the Ads tab charts. `counts` is assembled by the
// caller from data it already holds (segments, newsletter) plus the analytics payload.
function EmailAnalytics({ analytics, counts }) {
  const ink = emailChartInk();
  const weekly = (analytics.weeklySends || []).map((w) => ({ label: w.label, sent: Number(w.sent) || 0 }));
  const hasWeekly = weekly.some((w) => w.sent > 0);
  // Campaigns actually sent (skip drafts); automations that have sent at least once.
  const camps = (analytics.campaigns || []).filter((c) => (c.sent || 0) > 0 || c.status === "sent" || c.status === "sending").slice(0, 8);
  const autos = (analytics.automations || []).filter((a) => (a.sent || 0) > 0).slice(0, 8);
  const countChips = [
    { label: "Segments", value: counts.segments },
    { label: "Campaigns", value: counts.campaigns },
    { label: "Automations", value: counts.automations },
    { label: "Newsletter subs", value: counts.newsletter == null ? "—" : counts.newsletter },
  ];
  return (
    <div>
      <p style={sectionLabel}>Analytics</p>

      {/* Section counts */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(130px, 1fr))", gap: 10, marginBottom: 16 }}>
        {countChips.map((c) => (
          <div key={c.label} style={{ ...card, padding: "11px 14px", display: "flex", flexDirection: "column", gap: 2 }}>
            <span style={{ fontSize: 20, fontWeight: 700, color: "var(--text, #111)", lineHeight: 1.1 }}>{c.value}</span>
            <span style={{ fontSize: 11, color: faint }}>{c.label}</span>
          </div>
        ))}
      </div>

      {/* Emails sent per week (last 8 weeks) */}
      <div style={{ ...card, padding: "14px 16px 10px", marginBottom: 16 }}>
        <div style={{ fontSize: 12.5, fontWeight: 650, color: "var(--text, #111)", marginBottom: 8 }}>Emails sent · last 8 weeks</div>
        {hasWeekly ? (
          <ResponsiveContainer width="100%" height={180}>
            <BarChart data={weekly} margin={{ top: 6, right: 4, left: -22, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke={ink.grid} vertical={false} />
              <XAxis dataKey="label" tick={{ fontSize: 10, fill: ink.tick }} tickLine={false} axisLine={false} />
              <YAxis tick={{ fontSize: 11, fill: ink.tick }} tickLine={false} axisLine={false} allowDecimals={false} />
              <Tooltip formatter={(v) => [`${v} sent`, ""]} labelFormatter={(l) => `Week of ${l}`} cursor={{ fill: "rgba(201,169,110,0.08)" }} />
              <Bar dataKey="sent" name="Sent" fill={ink.bar} radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        ) : (
          <div style={{ fontSize: 12.5, color: faint, padding: "18px 2px" }}>No sends in the last 8 weeks yet.</div>
        )}
      </div>

      {/* Open & click rate per campaign / automation */}
      {(camps.length > 0 || autos.length > 0) && (
        <div style={{ ...card, padding: "14px 16px" }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto auto", gap: 10, paddingBottom: 6 }}>
            <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: "0.4px", textTransform: "uppercase", color: faint }}>Campaign / automation</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: faint, textAlign: "right", width: 58 }}>Sent</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: faint, textAlign: "right", width: 48 }}>Open</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: faint, textAlign: "right", width: 48 }}>Click</span>
          </div>
          {camps.map((c) => (
            <PerfRow key={`c-${c.id}`} label={c.subject || "(no subject)"} sent={c.sent} openRate={c.openRate} clickRate={c.clickRate} hasEvents={c.hasEvents} bounced={c.bounced} complained={c.complained} />
          ))}
          {autos.map((a) => (
            <PerfRow key={`a-${a.id}`} label={a.name || "Automation"} emoji={a.emoji} sent={a.sent} openRate={a.openRate} clickRate={a.clickRate} hasEvents={a.hasEvents} bounced={a.bounced} complained={a.complained} />
          ))}
        </div>
      )}

      {/* Privacy note — mandatory per the brief. */}
      <p style={{ fontSize: 11.5, color: faint, margin: "10px 2px 0", lineHeight: 1.5 }}>
        Open rates are approximate — privacy proxies (Apple Mail, Gmail) pre-load images and inflate opens. Treat clicks as the reliable signal. A “—” means a send predates open/click tracking.
      </p>
    </div>
  );
}

export default function EmailsTab({ leads = [], suppressedIds }) {
  const [view, setView] = useState("overview");
  const [suppressed, setSuppressed] = useState(() => new Set((suppressedIds || []).map(String)));
  const [suppressionRows, setSuppressionRows] = useState([]); // [{ lead_id, created_at }] for the Overview unsubscribe KPI
  const [campaigns, setCampaigns] = useState([]);
  const [customRows, setCustomRows] = useState([]); // user-defined segments from the DB
  const [listings, setListings] = useState([]); // live BSV listings for the composer
  const [newsletterTotal, setNewsletterTotal] = useState(null); // { total, unavailable } — live, never stored
  const [budget, setBudget] = useState({ dailyBudget: 80, sentToday: 0 }); // global daily send budget
  const [analytics, setAnalytics] = useState(null); // Overview analytics (open/click, weekly sends) — null until loaded
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [loading, setLoading] = useState(true);
  const [everLoaded, setEverLoaded] = useState(false); // full loader on first load, mini on refetch
  const [modal, setModal] = useState(null); // { segmentKey } | null
  const [segModal, setSegModal] = useState(null); // { initial } | null
  const [deleteTarget, setDeleteTarget] = useState(null); // custom segment pending delete | null

  // Keep in sync if the parent refetches suppression.
  useEffect(() => { setSuppressed(new Set((suppressedIds || []).map(String))); }, [suppressedIds]);

  const refresh = useCallback(async () => {
    setLoading(true);
    const [camp, supp, segs, props, news, anal] = await Promise.all([api.getEmailCampaigns(), api.getEmailSuppressionRows(), api.getEmailSegments(), api.getProperties(), api.getNewsletterAudience(), api.getEmailAnalytics()]);
    setCampaigns(camp.campaigns || []);
    if (camp.budget) setBudget(camp.budget);
    setAnalytics(anal && !anal.unavailable ? anal : null);
    setSetupNeeded(!!camp.setupNeeded);
    setUnavailable(!!camp.unavailable);
    const rows = Array.isArray(supp) ? supp : [];
    setSuppressionRows(rows);
    setSuppressed(new Set(rows.map((r) => String(r.lead_id)).filter(Boolean)));
    setCustomRows(Array.isArray(segs) ? segs : []);
    setListings(Array.isArray(props?.properties) ? props.properties : []);
    setNewsletterTotal(news ? { total: news.total, unavailable: news.unavailable } : { total: 0, unavailable: true });
    setLoading(false);
    setEverLoaded(true);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  const segments = useMemo(() => computeSegments(leads, suppressed), [leads, suppressed]);
  const grouped = useMemo(() => {
    const g = {};
    for (const s of segments) (g[s.group] ||= []).push(s);
    return g;
  }, [segments]);

  // Custom segments: stat cards (with id + conditions for editing) and segment objects
  // (for resolving their recipient counts in the campaign modal, the same way the
  // server resolves them on send). The campaign dropdown lists built-ins + custom.
  const customSegments = useMemo(() => computeCustomSegments(leads, suppressed, customRows), [leads, suppressed, customRows]);
  const customSegObjs = useMemo(() => customRows.map(makeCustomSegment), [customRows]);
  const allSegments = useMemo(() => [...segments, ...customSegments], [segments, customSegments]);

  const openModal = (seg) => setModal({ segmentKey: seg?.key || "list:all" });
  // Open the composer preset to a specific segment key (Overview starting points).
  const startCampaign = (segmentKey) => setModal({ segmentKey: segmentKey || "list:all" });

  // ── Overview KPIs (all from data we already load) ──
  const emailableTotal = useMemo(
    () => segments.find((s) => s.key === "list:all")?.emailable ?? 0,
    [segments]
  );
  const unsub30d = useMemo(() => {
    const cutoff = Date.now() - 30 * 86400000;
    return suppressionRows.filter((r) => {
      const t = new Date(r?.created_at || 0).getTime();
      return isFinite(t) && t >= cutoff;
    }).length;
  }, [suppressionRows]);
  const lastCampaign = campaigns[0] || null; // campaigns arrive newest-first
  const recentCampaigns = useMemo(() => campaigns.slice(0, 3), [campaigns]);

  // Curated starting points — each opens the composer preset to a segment.
  const startingPoints = [
    { key: "list:c", title: "Property digest · C leads", desc: "Fresh listings to your coldest-but-valid list." },
    { key: "list:b-stale60", title: "Re-engage · B leads stale 60d+", desc: "Warm leads you haven't emailed in two months." },
    { key: null, title: "Custom audience…", desc: "Start blank and pick any segment in the composer." },
  ];

  // Show the new/edited segment immediately from the saved row, then refresh to reconcile.
  // (refresh() awaits several fetches incl. the now-slower properties op, so don't make the
  // list wait on it.)
  const onSegmentSaved = (saved) => {
    setSegModal(null);
    if (saved && saved.id != null) {
      setCustomRows((rows) => {
        const i = rows.findIndex((r) => String(r.id) === String(saved.id));
        if (i >= 0) { const next = rows.slice(); next[i] = saved; return next; }
        return [...rows, saved];
      });
    }
    refresh();
  };
  const confirmDelete = async () => {
    const t = deleteTarget;
    setDeleteTarget(null);
    if (!t) return;
    try { await api.deleteEmailSegment(t.id); } catch { /* best-effort; refresh reflects truth */ }
    refresh();
  };

  const onSent = () => {
    setModal(null);
    refresh();
  };

  return (
    <div>
      {/* Header + sub-view switch */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>Emails</h1>
          <p style={{ fontSize: 13, color: muted, margin: "3px 0 0" }}>Audience segments and property-digest broadcasts.</p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap", justifyContent: "flex-end" }}>
          <div style={{ display: "flex", gap: 6, background: "var(--surface-inset, #F2EFE9)", padding: 4, borderRadius: 12 }}>
            {[["overview", "Overview"], ["segments", "Segments"], ["campaigns", "Campaigns"], ["automations", "Automations"]].map(([key, label]) => (
              <button key={key} onClick={() => setView(key)} style={{
                border: "none", cursor: "pointer", borderRadius: 9, padding: "7px 15px", fontSize: 13, fontWeight: 600,
                background: view === key ? "var(--surface-2, #fff)" : "transparent",
                color: view === key ? "var(--text, #111)" : muted,
                boxShadow: view === key ? "var(--shadow-card, 0 1px 3px rgba(0,0,0,0.08))" : "none",
              }}>{label}</button>
            ))}
          </div>
          {/* ONE contextual primary action in a fixed-width slot (minWidth), so switching
              views never shifts the toggle. Overview + Campaigns → new campaign; Segments →
              new segment (a campaign can still be started from each segment card). */}
          {/* Automations has its own "+ New automation" action (in its list header). */}
          {view === "automations" ? null : view === "segments" ? (
            <button onClick={() => setSegModal({ initial: null })} style={{ border: "none", background: GOLD, color: "#1a1505", cursor: "pointer", borderRadius: 10, padding: "8px 15px", fontSize: 13, fontWeight: 700, minWidth: 150, textAlign: "center" }}>+ New segment</button>
          ) : (
            <button onClick={() => openModal(null)} style={{ border: "none", background: GOLD, color: "#1a1505", cursor: "pointer", borderRadius: 10, padding: "8px 15px", fontSize: 13, fontWeight: 700, minWidth: 150, textAlign: "center" }}>+ New campaign</button>
          )}
        </div>
      </div>

      {unavailable && (
        <div style={{ ...card, padding: "12px 16px", marginBottom: 16, fontSize: 13, color: muted }}>
          Couldn't reach the email service — showing live segment counts from your leads. Campaign history and sending will return when the backend is reachable.
        </div>
      )}
      {setupNeeded && !unavailable && (
        <div style={{ ...card, padding: "12px 16px", marginBottom: 16, fontSize: 13, color: muted, borderColor: "var(--accent-tint-strong, #EADFC2)", background: "var(--accent-tint, #FBF8F1)" }}>
          <strong style={{ color: "var(--text, #111)" }}>One-time setup:</strong> the email tables aren't created yet. Segments work now; create the tables (SQL in the setup guide) to send campaigns and record history.
        </div>
      )}

      {view === "overview" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 28 }}>
          {/* KPI strip */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12 }}>
            <OvStat label="Emailable leads">
              <span style={{ fontSize: 26, fontWeight: 700, color: "var(--text, #111)", lineHeight: 1.1 }}>{emailableTotal}</span>
              <span style={{ fontSize: 11.5, color: faint }}>{suppressed.size} suppressed</span>
            </OvStat>
            <OvStat label="Last campaign">
              {lastCampaign ? (
                <>
                  <span style={{ fontSize: 14.5, fontWeight: 650, color: "var(--text, #111)", lineHeight: 1.35, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{lastCampaign.subject || "(no subject)"}</span>
                  <span style={{ fontSize: 11.5, color: faint }}>{lastCampaign.sent_count ?? 0} sent · {fmtDate(lastCampaign.sent_at || lastCampaign.created_at)}</span>
                </>
              ) : (
                <>
                  <span style={{ fontSize: 16, fontWeight: 650, color: "var(--text, #111)", lineHeight: 1.2 }}>No campaigns yet</span>
                  <span style={{ fontSize: 11.5, color: faint }}>Start your first below</span>
                </>
              )}
            </OvStat>
            <OvStat label="Unsubscribes · 30d">
              <span style={{ fontSize: 26, fontWeight: 700, color: "var(--text, #111)", lineHeight: 1.1 }}>{unsub30d}</span>
              <span style={{ fontSize: 11.5, color: faint }}>opt-outs in the last 30 days</span>
            </OvStat>
            <OvStat label="Newsletter · BSV">
              <span style={{ fontSize: 26, fontWeight: 700, color: "var(--text, #111)", lineHeight: 1.1 }}>
                {newsletterTotal == null ? "…" : newsletterTotal.unavailable ? "—" : newsletterTotal.total}
              </span>
              <span style={{ fontSize: 11.5, color: faint }}>{newsletterTotal?.unavailable ? "list unavailable" : "website subscribers"}</span>
            </OvStat>
          </div>

          {/* Daily send budget — campaigns drip-feed through this; automations + test sends count too. */}
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: -16, fontSize: 12.5, color: muted }}>
            <span style={{ width: 7, height: 7, borderRadius: "50%", background: budget.sentToday >= budget.dailyBudget ? "var(--danger, #B91C1C)" : "#16A34A" }} />
            Today's sends: <strong style={{ color: "var(--text, #111)", fontWeight: 650 }}>{budget.sentToday}</strong> of {budget.dailyBudget}
            <span style={{ color: faint }}>· campaigns send ~{budget.dailyBudget}/day to protect deliverability</span>
          </div>

          {/* Analytics — weekly sends, open/click rates, section counts (open/click tracking) */}
          {analytics && (
            <EmailAnalytics
              analytics={analytics}
              counts={{
                segments: allSegments.length,
                campaigns: analytics.counts?.campaigns ?? campaigns.length,
                automations: analytics.counts?.automations ?? 0,
                newsletter: newsletterTotal == null ? null : (newsletterTotal.unavailable ? null : newsletterTotal.total),
              }}
            />
          )}

          {/* Start a campaign — curated starting points */}
          <div>
            <p style={sectionLabel}>Start a campaign</p>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))", gap: 12 }}>
              {startingPoints.map((sp) => (
                <button key={sp.title} onClick={() => startCampaign(sp.key)}
                  style={{ ...card, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 6, alignItems: "flex-start", textAlign: "left", cursor: "pointer", font: "inherit" }}>
                  <span style={{ fontSize: 13.5, fontWeight: 650, color: "var(--text, #111)" }}>{sp.title}</span>
                  <span style={{ fontSize: 12, color: muted, lineHeight: 1.45 }}>{sp.desc}</span>
                  <span style={{ fontSize: 12, fontWeight: 650, color: "var(--accent, #8A6D2F)", marginTop: 4 }}>Compose →</span>
                </button>
              ))}
            </div>
          </div>

          {/* Recent campaigns */}
          <div>
            <div style={{ display: "flex", alignItems: "baseline", justifyContent: "space-between", gap: 10, margin: "0 0 10px" }}>
              <p style={{ ...sectionLabel, margin: 0 }}>Recent campaigns</p>
              {campaigns.length > 0 && (
                <button onClick={() => setView("campaigns")} style={{ border: "none", background: "transparent", color: "var(--accent, #8A6D2F)", cursor: "pointer", fontSize: 12, fontWeight: 650, padding: 0 }}>View all →</button>
              )}
            </div>
            <LoadingBar loading={loading} variant="mini" label="Loading campaigns…">
            {!loading && (recentCampaigns.length === 0 ? (
              <div style={{ ...card, padding: "28px 24px", textAlign: "center", color: muted, fontSize: 13.5 }}>
                Nothing sent yet — your campaigns will show up here once you send one.
              </div>
            ) : (
              <div style={{ ...card, overflow: "hidden" }}>
                {recentCampaigns.map((c, i) => (
                  <div key={c.id || i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 18px", borderTop: i === 0 ? "none" : "1px solid var(--border-soft, #EFEBE3)" }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text, #111)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.subject || "(no subject)"}</div>
                      <div style={{ fontSize: 12, color: muted, marginTop: 2 }}>{c.segment_name || c.segment_key} · {fmtDate(c.sent_at || c.created_at)}</div>
                    </div>
                    <CampaignProgress c={c} dailyBudget={budget.dailyBudget} />
                    <StatusBadge status={c.status} />
                  </div>
                ))}
              </div>
            ))}
            </LoadingBar>
          </div>
        </div>
      )}

      {view === "segments" && (
        <LoadingBar loading={loading} variant={everLoaded ? "mini" : "full"} label="Loading segments…">
        {!loading && (
        <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
          {GROUP_ORDER.filter((g) => grouped[g]?.length).map((g) => (
            <div key={g}>
              <p style={sectionLabel}>{GROUP_LABELS[g]}</p>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 12 }}>
                {grouped[g].map((seg) => <SegmentCard key={seg.key} seg={seg} onUse={openModal} />)}
              </div>
            </div>
          ))}

          {/* Custom (user-defined) segments */}
          <div>
            <p style={sectionLabel}>Custom</p>
            {customSegments.length === 0 ? (
              <div style={{ ...card, padding: "18px 20px", display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between" }}>
                <span style={{ fontSize: 13, color: muted }}>Build your own audience from lead conditions — class, budget, area, status, recency.</span>
                <button onClick={() => setSegModal({ initial: null })} style={{ border: "none", background: "transparent", color: "var(--accent, #8A6D2F)", cursor: "pointer", fontSize: 13, fontWeight: 650, padding: 0 }}>+ New segment</button>
              </div>
            ) : (
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 12 }}>
                {customSegments.map((seg) => (
                  <SegmentCard key={seg.key} seg={seg} onUse={openModal}
                    onEdit={(s) => setSegModal({ initial: { id: s.id, name: s.name, conditions: s.conditions } })}
                    onDelete={(s) => setDeleteTarget(s)} />
                ))}
              </div>
            )}
          </div>
        </div>
        )}
        </LoadingBar>
      )}

      {view === "campaigns" && (
        <LoadingBar loading={loading} variant={everLoaded ? "mini" : "full"} label="Loading campaigns…">
        {!loading && (
        <div>
          {campaigns.length === 0 ? (
            <div style={{ ...card, padding: "40px 24px", textAlign: "center" }}>
              <p style={{ fontSize: 15, fontWeight: 600, color: "var(--text, #111)", margin: 0 }}>No campaigns yet</p>
              <p style={{ fontSize: 13, color: muted, margin: "6px 0 16px" }}>Create your first property-digest broadcast.</p>
              <button onClick={() => openModal(null)} style={{ border: "none", background: GOLD, color: "#1a1505", cursor: "pointer", borderRadius: 10, padding: "9px 18px", fontSize: 13, fontWeight: 700 }}>+ New campaign</button>
            </div>
          ) : (
            <div style={{ ...card, overflow: "hidden" }}>
              {campaigns.map((c, i) => (
                <div key={c.id || i} style={{ display: "flex", alignItems: "center", gap: 12, padding: "14px 18px", borderTop: i === 0 ? "none" : "1px solid var(--border-soft, #EFEBE3)" }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 600, color: "var(--text, #111)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{c.subject || "(no subject)"}</div>
                    <div style={{ fontSize: 12, color: muted, marginTop: 2 }}>{c.segment_name || c.segment_key} · {fmtDate(c.sent_at || c.created_at)}</div>
                  </div>
                  <CampaignProgress c={c} dailyBudget={budget.dailyBudget} />
                  <StatusBadge status={c.status} />
                </div>
              ))}
            </div>
          )}
        </div>
        )}
        </LoadingBar>
      )}

      {view === "automations" && (
        <AutomationsView
          segments={allSegments}
          listings={listings}
          autoMatchListings={autoMatchListings}
          listingToCampaignProperty={listingToCampaignProperty}
        />
      )}

      {modal && (
        <CampaignModal
          leads={leads}
          suppressed={suppressed}
          initialSegmentKey={modal.segmentKey}
          segments={allSegments}
          customSegments={customSegObjs}
          dailyBudget={budget.dailyBudget}
          listings={listings}
          autoMatchListings={autoMatchListings}
          listingToCampaignProperty={listingToCampaignProperty}
          onClose={() => setModal(null)}
          onSent={onSent}
          recipientsForSegment={recipientsForSegment}
          renderCampaignEmail={renderCampaignEmail}
        />
      )}

      {segModal && (
        <SegmentModal
          leads={leads}
          suppressed={suppressed}
          initial={segModal.initial}
          onClose={() => setSegModal(null)}
          onSaved={onSegmentSaved}
        />
      )}

      {deleteTarget && (
        <div onClick={() => setDeleteTarget(null)} style={confirmOverlay}>
          <div onClick={(e) => e.stopPropagation()} style={confirmSheet}>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text, #111)", margin: "0 0 8px" }}>Delete segment?</h3>
            <p style={{ fontSize: 13.5, color: muted, lineHeight: 1.6, margin: "0 0 18px" }}>
              “{deleteTarget.name}” will be removed. Past campaigns that used it keep their history; this only removes the saved segment.
            </p>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button onClick={() => setDeleteTarget(null)} style={{ border: "1px solid var(--border, #E0DCD2)", background: "var(--surface-2, #fff)", color: "var(--text-muted, #555)", cursor: "pointer", borderRadius: 10, padding: "9px 16px", fontSize: 13, fontWeight: 650 }}>Cancel</button>
              <button onClick={confirmDelete} style={{ border: "none", background: "var(--danger, #B91C1C)", color: "#fff", cursor: "pointer", borderRadius: 10, padding: "9px 16px", fontSize: 13, fontWeight: 650 }}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Delete-confirm scrim + surface — same foreground treatment as the modals.
const confirmOverlay = {
  position: "fixed", inset: 0, zIndex: 320, background: "var(--overlay, rgba(10,8,6,0.55))",
  backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)",
  display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
};
const confirmSheet = {
  background: "var(--pop-bg, #fff)", border: "1px solid var(--border, #E6E2DA)", borderRadius: 18,
  boxShadow: "var(--shadow-pop, 0 24px 80px rgba(0,0,0,0.28))", width: "min(400px, 100%)", padding: 24,
};

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" });
}

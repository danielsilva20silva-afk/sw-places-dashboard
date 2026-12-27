import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  ResponsiveContainer, ComposedChart, LineChart, Line, Area, Bar, XAxis, YAxis,
  Tooltip, CartesianGrid, Legend, PieChart, Pie, Cell, ReferenceLine, LabelList,
} from "recharts";
import { GOLD } from "../constants";
import { getAdsInsights } from "../api";
import useIsMobile from "../useIsMobile";
import Sparkline from "../components/Sparkline";
import LoadingBar from "../components/LoadingBar";

// Chart ink that works in both themes (recharts SVG props can't use CSS var()).
// brandon-dark gets light inks; brandon-light and swplaces get dark inks.
function chartInk() {
  const dark = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "brandon-dark";
  return {
    dark,
    grid: dark ? "rgba(255,255,255,0.08)" : "#EFEDE8",
    tick: dark ? "#8C867C" : "#AAA",
    muted: dark ? "rgba(201,169,110,0.30)" : "#E7DFCB",
    track: dark ? "rgba(255,255,255,0.07)" : "#F1EFEA",
    leads: dark ? "#4FD2E0" : "#2B74D8",   // info / cyan-blue
    cpl: dark ? "#B79BFF" : "#7C3AED",     // violet
    tagText: dark ? "#1B1407" : "#FFFFFF",
  };
}
// Donut slice palette (stable multi-accent).
const SLICE = (dark) => [GOLD, dark ? "#4FD2E0" : "#2B74D8", dark ? "#B79BFF" : "#7C3AED", dark ? "#8BE06A" : "#3F9D3F", dark ? "#F4B64C" : "#B4740B", dark ? "#5FD6C6" : "#0D9488"];

// ── Brandon-only "Ads" page ──────────────────────────────────────────────────
// Meta Ads creative performance joined with our lead-quality data. English copy
// (brandon-only, like the rest of this client). All numbers come assembled from
// /api/brandon-store?resource=ads-insights — this component only formats + charts.
// Gated by the adsInsights feature; never rendered for other clients.

const RANGES = [
  ["7d", "7 days"],
  ["14d", "14 days"],
  ["30d", "30 days"],
  ["maximum", "Maximum"],
];

const card = { background: "var(--surface, white)", borderRadius: 16, border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)" };
const muted = "var(--text-muted, #8A857C)";

// ── formatters (null = no data → em-dash, never NaN) ──
const nf = new Intl.NumberFormat("en-GB");
const fmtNum = (n) => (n == null ? "—" : nf.format(Math.round(n)));
const fmtEur = (n) => {
  if (n == null) return "—";
  const v = Number(n);
  return `€${v >= 100 ? nf.format(Math.round(v)) : v.toFixed(2)}`;
};
const fmtCost = (n) => {
  if (n == null) return "—";
  const v = Number(n);
  return `€${v < 10 ? v.toFixed(2) : nf.format(Math.round(v))}`;
};
const fmtPct = (frac) => {
  if (frac == null) return "—";
  const p = frac * 100;
  return `${p < 10 ? p.toFixed(2) : p.toFixed(1)}%`;
};
const fmtSec = (n) => (n == null || n === 0 ? "—" : `${Number(n).toFixed(1)}s`);

// Creative thumbnail with graceful fallback: a missing/expired/broken signed CDN
// URL degrades to a neutral placeholder tile, never a broken-image icon. A small
// ▶ badge marks thumbnails whose ad has a playable video.
function Thumb({ url, name, size = 32, radius = 7, hasVideo = false }) {
  const [broken, setBroken] = useState(false);
  const common = {
    width: size, height: size, borderRadius: radius, flexShrink: 0,
    objectFit: "cover", background: "var(--surface-2, #EDEAE3)", border: "1px solid var(--border, #ECE7DC)", display: "block",
  };
  const badge = hasVideo ? (
    <span style={{
      position: "absolute", right: -3, bottom: -3, width: 15, height: 15, borderRadius: "50%",
      background: "rgba(17,17,17,0.82)", color: "white", fontSize: 8, display: "flex",
      alignItems: "center", justifyContent: "center", border: "1.5px solid white",
    }}>▶</span>
  ) : null;
  const inner = (!url || broken)
    ? <div title={name} style={{ ...common, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-faint, #C3BBA9)", fontSize: Math.round(size * 0.42) }}>▦</div>
    : <img src={url} alt="" title={name} loading="lazy" onError={() => setBroken(true)} style={common} />;
  if (!badge) return inner;
  return <span style={{ position: "relative", display: "inline-block", flexShrink: 0, lineHeight: 0 }}>{inner}{badge}</span>;
}

// Large creative media, in preference order:
//   1. muted <video> player — when Meta served the raw `source` (preload="none",
//      poster = thumbnail, so nothing downloads until play);
//   2. rendered ad-preview iframe — the primary fallback when `source` is refused
//      (phone-sized, shows the REAL ad, playable). Only mounted when `allowPreview`
//      (the modal/detail panel — never the always-visible compare cards), and the
//      component only renders when its parent is open, so the iframe is lazy;
//   3. the thumbnail image; 4. a neutral placeholder.
function AdMedia({ ad, maxHeight = 260, allowPreview = false }) {
  const [broken, setBroken] = useState(false);
  const box = { width: "100%", maxHeight, borderRadius: 12, display: "block", background: "#121212" };
  if (ad.videoUrl) {
    return <video key={ad.videoUrl} src={ad.videoUrl} poster={ad.thumbnailUrl || undefined} controls muted preload="none" playsInline style={{ ...box, objectFit: "contain" }} />;
  }
  if (allowPreview && ad.previewUrl) {
    return (
      <div style={{ display: "flex", justifyContent: "center", background: "var(--surface-2, #F2EFE9)", borderRadius: 12, padding: 8 }}>
        <iframe key={ad.previewUrl} src={ad.previewUrl} title={`Ad preview: ${ad.adName}`} loading="lazy" scrolling="no"
          style={{ width: 340, maxWidth: "100%", height: 600, border: "none", borderRadius: 10, background: "white" }} />
      </div>
    );
  }
  if (ad.thumbnailUrl && !broken) {
    return <img src={ad.thumbnailUrl} alt="" onError={() => setBroken(true)} style={{ ...box, height: maxHeight, objectFit: "cover", background: "var(--surface-2, #EDEAE3)" }} />;
  }
  return <div style={{ ...box, height: 120, display: "flex", alignItems: "center", justifyContent: "center", color: "var(--text-faint, #C3BBA9)", fontSize: 40, background: "var(--surface-2, #EDEAE3)" }}>▦</div>;
}

// Small "Open ad on Facebook ↗" escape-hatch link (only when a permalink exists).
function FacebookLink({ ad }) {
  if (!ad.facebookUrl) return null;
  return (
    <a href={ad.facebookUrl} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
      style={{ fontSize: 12, color: "#1877F2", fontWeight: 600, textDecoration: "none", whiteSpace: "nowrap" }}>
      Open ad on Facebook ↗
    </a>
  );
}

// True when an ad has any playable media (raw video OR a preview iframe) — drives
// the ▶ badge on thumbnails.
const hasPlayable = (ad) => !!(ad && (ad.videoUrl || ad.previewUrl));

// Generic modal overlay: dim backdrop, click-outside + Esc to close, body-scroll
// locked while open, content scrolls on small screens.
function Modal({ onClose, children, maxWidth = 680 }) {
  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, background: "var(--overlay, rgba(20,18,14,0.55))", zIndex: 300, display: "flex", alignItems: "flex-start", justifyContent: "center", padding: "5vh 16px 16px", overflowY: "auto" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ ...card, background: "var(--pop-bg, white)", boxShadow: "var(--shadow-pop, none)", maxWidth, width: "100%", padding: 0, overflow: "hidden" }}>{children}</div>
    </div>
  );
}

// Column legend — one marketer-friendly line per column. Reused for header
// title= tooltips and the "Legend" modal.
const LEGEND = [
  { key: "adName", label: "Ad", text: "The ad creative and its name." },
  { key: "spend", label: "Spend", text: "Amount spent on this ad in the selected period. Hover the cell for impressions." },
  { key: "hookRate", label: "Hook", text: "% of impressions that watched at least 3 seconds. Does the first moment grab attention?" },
  { key: "holdRate", label: "Hold", text: "% of 3s viewers that watched to the end (ThruPlay). Does the video keep people?" },
  { key: "ctr", label: "CTR", text: "% of impressions that clicked the link." },
  { key: "leads", label: "Leads", text: "Form submissions (leads) from Meta, with cost per lead (CPL) below. Sorts by CPL." },
  { key: "qualified", label: "Qualified", text: "Leads Brandon marked qualified or better, with spend ÷ qualified below. Sorts by € per qualified. Grades lag lead creation, so a short window shows fewer than exist — a muted \u201call-time\u201d line gives the full count." },
  { key: "aLeads", label: "A-leads", text: "A-grade (hot) leads, with € per A-lead below — the single best measure of creative quality. Hover for the A/B/C breakdown (period and all-time). Sorts by € per A. A muted \u201call-time\u201d line appears when the period under-counts." },
  { key: "viewings", label: "Viewings", text: "Leads from this ad that reached a booked viewing or a close, within the selected period. A muted \u201call-time\u201d line shows the full count when the window under-counts." },
];
const LEGEND_TEXT = Object.fromEntries(LEGEND.map((l) => [l.key, l.text]));

// Grades (A/B/C) and pipeline statuses are applied by hand, days after a lead is
// created — so any short, recent window necessarily shows fewer qualified / A /
// viewings than the ad has actually produced. Shown in the legend so a 0 in a
// 7-day view reads as "not graded yet", not "the page is broken".
const GRADE_LAG_NOTE = "Qualified, A-leads and Viewings are graded by hand and lag lead creation. A short window (7/14/30 days) under-counts them until leads are graded; the muted \u201call-time\u201d line under a cell is the window-independent total. Spend, cost-per and the benchmarks always reflect the selected period only.";

// A/B/C breakdown as a one-line tooltip string, e.g. "A 2 · B 2 · C 2 · +25 unclassified".
function abcTip(byClass) {
  if (!byClass) return "";
  const parts = [`A ${byClass.A || 0}`, `B ${byClass.B || 0}`, `C ${byClass.C || 0}`];
  if (byClass.unclassified) parts.push(`+${byClass.unclassified} unclassified`);
  return parts.join(" · ");
}

// A/B/C hover tip showing the period breakdown and, when it differs (any window
// but "maximum"), the all-time breakdown on a second line.
function abcTipBoth(ad, range) {
  const period = abcTip(ad.byClass);
  if (range === "maximum") return period;
  const all = abcTip(ad.byClassAll);
  if (!all || all === period) return period;
  return `Period: ${period}\nAll-time: ${all}`;
}

// Subtle vs-benchmark cell tint: green when better by >10%, red when worse by
// >10%, nothing inside the ±10% neutral band. `higherBetter` flips direction for
// cost metrics (lower CPL is better).
function tintBg(value, benchmark, higherBetter) {
  if (value == null || benchmark == null || !(benchmark > 0)) return undefined;
  const r = value / benchmark;
  if (higherBetter ? r >= 1.1 : r <= 0.9) return "var(--ok-bg, #F0F8F1)"; // green tint
  if (higherBetter ? r <= 0.9 : r >= 1.1) return "var(--danger-bg, #FDF3F2)"; // red tint
  return undefined;
}

// ── Main sortable table columns ──
// Trimmed to fit a 13" laptop with no horizontal scroll: impressions live in the
// Spend cell's tooltip, avg-watch lives in the detail panel, and the three
// count+cost pairs are merged into two-line cells ("kind: two") — the big number
// is the count, the muted line under it is the cost (which also carries the
// benchmark tint and drives the column's sort).
const COLUMNS = [
  { key: "adName", label: "Ad", align: "left", get: (a) => a.adName, text: true, kind: "ad" },
  { key: "spend", label: "Spend", title: "Amount spent in the period (hover for impressions)", get: (a) => a.spend, fmt: fmtEur, kind: "spend",
    tip: (a) => `${fmtEur(a.spend)} · ${fmtNum(a.impressions)} impressions` },
  { key: "hookRate", label: "Hook", title: "3-second plays ÷ impressions (tinted vs period average)", get: (a) => a.hookRate, fmt: fmtPct, bench: "hook", higherBetter: true },
  { key: "holdRate", label: "Hold", title: "ThruPlays ÷ 3-second plays (tinted vs period average)", get: (a) => a.holdRate, fmt: fmtPct, bench: "hold", higherBetter: true },
  { key: "ctr", label: "CTR", title: "Link clicks ÷ impressions (tinted vs period average)", get: (a) => a.ctr, fmt: fmtPct, bench: "ctr", higherBetter: true },
  { key: "leads", label: "Leads", title: "Meta leads, with cost per lead below — sorts by CPL", get: (a) => a.leads, fmt: fmtNum, kind: "two", sortKey: (a) => a.cpl,
    cost: { get: (a) => a.cpl, fmt: fmtCost, bench: "cpl", higherBetter: false } },
  { key: "qualified", label: "Qualified", title: "Qualified-or-better leads, with spend ÷ qualified below — sorts by € per qualified", get: (a) => a.qualified, fmt: fmtNum, kind: "two", sortKey: (a) => a.costPerQualified,
    cost: { get: (a) => a.costPerQualified, fmt: fmtCost, bench: "costPerQualified", higherBetter: false }, all: (a) => a.qualifiedAll },
  { key: "aLeads", label: "A-leads", title: "A-grade (hot) leads, with € per A-lead below — sorts by € per A. Hover for A/B/C.", get: (a) => a.aLeads, fmt: fmtNum, kind: "two", sortKey: (a) => a.costPerA,
    cost: { get: (a) => a.costPerA, fmt: fmtCost, bench: "costPerA", higherBetter: false }, all: (a) => a.aLeadsAll, tip: (a, range) => abcTipBoth(a, range) },
  { key: "viewings", label: "Viewings", title: "Leads that reached a booked viewing or a close, in the period", get: (a) => a.viewings, fmt: fmtNum, kind: "two", all: (a) => a.viewingsAll },
];

const th = {
  fontSize: 10, fontWeight: 700, color: muted, textTransform: "uppercase",
  letterSpacing: "0.4px", padding: "10px 9px", whiteSpace: "nowrap", cursor: "pointer",
  userSelect: "none", position: "sticky", top: 0, background: "var(--surface-2, #FBFAF8)",
};
const td = { fontSize: 13, color: "var(--text, #222)", padding: "11px 9px", whiteSpace: "nowrap" };

function StatCard({ label, value, sub }) {
  return (
    <div style={{ ...card, padding: "18px 20px 14px" }}>
      <p style={{ fontSize: 11, color: "var(--text-muted, #999)", textTransform: "uppercase", letterSpacing: "0.5px", margin: "0 0 10px", fontWeight: 600 }}>{label}</p>
      <p style={{ fontSize: 30, fontWeight: 700, color: "var(--text, #111)", letterSpacing: "-1.5px", margin: "0 0 5px", lineHeight: 1 }}>{value}</p>
      <p style={{ fontSize: 11, color: "var(--text-faint, #BBB)", margin: 0 }}>{sub}</p>
    </div>
  );
}

// ── Top performers strip ("quadro de honra") ──
// One winning ad per category over the period. A null winner (no ad cleared the
// ≥1000-impression sample floor, or the category's extra floor) renders greyed.
// `metricLabel` + `bench` (how to find the account average) + `higherBetter` drive
// the "vs account average" delta shown in the modal. bestQuality has no benchmark.
const PERF_CARDS = [
  { key: "bestHook", icon: "🪝", label: "Best Hook", metricLabel: "Hook rate", fmt: fmtPct, bench: (b) => b?.hook, higherBetter: true },
  { key: "bestRetention", icon: "🎬", label: "Best Retention", metricLabel: "Hold rate", fmt: fmtPct, bench: (b) => b?.hold, higherBetter: true },
  { key: "bestCtr", icon: "🖱", label: "Best CTR", metricLabel: "CTR", fmt: fmtPct, bench: (b) => b?.ctr, higherBetter: true },
  { key: "cheapestQualified", icon: "💶", label: "Cheapest Qualified", metricLabel: "Cost per qualified", fmt: fmtCost, bench: (b, t) => t?.costPerQualified, higherBetter: false },
  { key: "cheapestALead", icon: "💎", label: "Cheapest A-Lead", metricLabel: "Cost per A-lead", fmt: fmtCost, bench: (b) => b?.costPerA, higherBetter: false },
  { key: "bestQuality", icon: "⭐", label: "Best Lead Quality", metricLabel: "A-lead share", fmt: (v) => `${fmtPct(v)} A`, bench: () => null, higherBetter: true },
];

function TopPerformers({ performers, onOpen }) {
  if (!performers) return null;
  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))", gap: 12, marginBottom: 18 }}>
      {PERF_CARDS.map((c) => {
        const w = performers[c.key];
        const base = { ...card, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 8, minHeight: 92 };
        if (!w) {
          return (
            <div key={c.key} style={{ ...base, opacity: 0.55 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: muted, textTransform: "uppercase", letterSpacing: "0.4px" }}>{c.icon} {c.label}</span>
              <span style={{ fontSize: 12, color: "var(--text-faint, #B4AE9F)", marginTop: "auto" }}>not enough data</span>
            </div>
          );
        }
        return (
          <button key={c.key} onClick={() => onOpen(c.key)} title={`${c.label}: ${w.adName}`} style={{ ...base, cursor: "pointer", textAlign: "left", font: "inherit" }}>
            <span style={{ fontSize: 11, fontWeight: 700, color: muted, textTransform: "uppercase", letterSpacing: "0.4px" }}>{c.icon} {c.label}</span>
            <div style={{ display: "flex", alignItems: "center", gap: 9, minWidth: 0 }}>
              <Thumb url={w.thumbnailUrl} name={w.adName} size={34} hasVideo={!!(w.videoUrl || w.previewUrl)} />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 16, fontWeight: 700, color: "var(--text, #111)", lineHeight: 1 }}>{c.fmt(w.value)}</div>
                <div style={{ fontSize: 11, color: muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 130 }}>{w.adName}</div>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

// "vs account average" delta pill. Green/red by direction; "—" when no benchmark.
function Delta({ value, benchmark, higherBetter }) {
  if (value == null || benchmark == null || !(benchmark > 0)) {
    return <span style={{ fontSize: 12, color: muted }}>vs average: —</span>;
  }
  const pct = (value / benchmark - 1) * 100;
  const good = higherBetter ? pct > 0 : pct < 0;
  const neutral = Math.abs(pct) < 0.5;
  const color = neutral ? muted : good ? "var(--ok, #15803D)" : "var(--danger, #B91C1C)";
  const bg = neutral ? "var(--surface-2, #F2EFE9)" : good ? "var(--ok-bg, #F0F8F1)" : "var(--danger-bg, #FDF3F2)";
  const arrow = neutral ? "·" : pct > 0 ? "▲" : "▼";
  return (
    <span style={{ fontSize: 12, fontWeight: 600, color, background: bg, borderRadius: 7, padding: "3px 9px" }}>
      {arrow} {Math.abs(pct).toFixed(0)}% vs account average
    </span>
  );
}

// ── Auto-insights box ("leituras automáticas") ──
// Rule-based diagnoses (Portuguese), already computed server-side per ad.
function InsightsBox({ insights }) {
  const list = insights || [];
  return (
    <div style={{ ...card, padding: "16px 18px" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, flexWrap: "wrap" }}>
        <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>💡 Automatic insights</p>
        <span style={{ fontSize: 11, color: muted }}>based on period averages</span>
      </div>
      {list.length ? (
        <ul style={{ margin: "12px 0 0", padding: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
          {list.map((d) => (
            <li key={d.code} style={{ display: "flex", gap: 8, fontSize: 13, color: "var(--text-muted, #333)", lineHeight: 1.5 }}>
              <span style={{ color: GOLD, flexShrink: 0 }}>›</span>
              <span>{d.text}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p style={{ fontSize: 12, color: muted, margin: "10px 0 0" }}>No unusual signals for this ad.</p>
      )}
    </div>
  );
}

// ── Top-performer modal ──
// Opened from a top-performer card. Large media, the winning metric with its
// "vs account average" delta, the full stat grid, retention curve and automatic
// insights — all reusing the detail-panel pieces. "Show in table" closes and
// selects/scrolls the row; Esc / click-outside close (via Modal).
function AdModal({ ad, perfCard, metricValue, benchmark, onClose, onShowInTable }) {
  return (
    <Modal onClose={onClose} maxWidth={620}>
      <div style={{ padding: 16 }}>
        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 10, marginBottom: 12 }}>
          <div style={{ minWidth: 0 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text, #111)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ad.adName}</h3>
            <div style={{ marginTop: 3 }}><FacebookLink ad={ad} /></div>
          </div>
          <button onClick={onClose} style={{ border: "none", background: "none", cursor: "pointer", color: muted, fontSize: 15, flexShrink: 0, lineHeight: 1 }} aria-label="Close">✕</button>
        </div>

        <AdMedia ad={ad} maxHeight={260} allowPreview />

        {/* Winning metric highlight */}
        <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", margin: "14px 0", padding: "12px 14px", background: "var(--accent-tint, #FBF8F1)", border: "1px solid var(--accent-tint-strong, #EADFC2)", borderRadius: 12 }}>
          <span style={{ fontSize: 11, fontWeight: 700, color: muted, textTransform: "uppercase", letterSpacing: "0.4px" }}>{perfCard.icon} {perfCard.metricLabel}</span>
          <span style={{ fontSize: 24, fontWeight: 700, color: "var(--text, #111)", letterSpacing: "-1px", lineHeight: 1 }}>{perfCard.fmt(metricValue)}</span>
          <Delta value={metricValue} benchmark={benchmark} higherBetter={perfCard.higherBetter} />
        </div>

        <div style={{ ...card, padding: "14px 16px", marginBottom: 12 }}><MiniStats ad={ad} wide /></div>
        <div style={{ marginBottom: 12 }}><InsightsBox insights={ad.insights} /></div>
        <Panel title="Video retention" sub="% of plays still watching">
          <RetentionChart ads={[{ adName: ad.adName, retention: ad.retention, color: GOLD }]} />
        </Panel>
      </div>

      {/* Footer */}
      <div style={{ borderTop: "1px solid var(--border-soft, #F0EEE8)", padding: "12px 16px", display: "flex", justifyContent: "flex-end" }}>
        <button onClick={() => onShowInTable(ad.adId)} style={{ border: "none", background: GOLD, color: "var(--text-strong, white)", cursor: "pointer", borderRadius: 10, padding: "9px 16px", fontSize: 13, fontWeight: 600 }}>
          Show in table
        </button>
      </div>
    </Modal>
  );
}

// ── Column legend modal ──
function LegendModal({ onClose }) {
  return (
    <Modal onClose={onClose} maxWidth={520}>
      <div style={{ padding: 18 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12 }}>
          <h3 style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>What the columns mean</h3>
          <button onClick={onClose} style={{ border: "none", background: "none", cursor: "pointer", color: muted, fontSize: 15, lineHeight: 1 }} aria-label="Close">✕</button>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {LEGEND.map((l) => (
            <div key={l.key} style={{ display: "flex", gap: 10 }}>
              <span style={{ flexShrink: 0, width: 72, fontSize: 12, fontWeight: 700, color: "var(--text, #111)" }}>{l.label}</span>
              <span style={{ fontSize: 12.5, color: "var(--text-muted, #444)", lineHeight: 1.5 }}>{l.text}</span>
            </div>
          ))}
        </div>
        <div style={{ marginTop: 14, padding: "11px 13px", background: "var(--accent-tint, #FBF8F1)", border: "1px solid var(--accent-tint-strong, #EADFC2)", borderRadius: 10, fontSize: 12, color: "var(--text-muted, #6B6555)", lineHeight: 1.55 }}>
          {GRADE_LAG_NOTE}
        </div>
      </div>
    </Modal>
  );
}

// ── Retention curve (0 → 25 → 50 → 75 → 95 → 100 %, as % of plays) ──
function retentionSeries(retention) {
  if (!retention) return [];
  const pts = [
    ["0%", retention.p0], ["25%", retention.p25], ["50%", retention.p50],
    ["75%", retention.p75], ["95%", retention.p95], ["100%", retention.p100],
  ];
  return pts.map(([mark, v]) => ({ mark, pct: v == null ? null : Math.round(v * 1000) / 10 }));
}

function RetentionChart({ ads }) {
  // ads: [{ adName, retention, color }]
  const data = useMemo(() => {
    const marks = ["0%", "25%", "50%", "75%", "95%", "100%"];
    return marks.map((mark, i) => {
      const row = { mark };
      ads.forEach((a, idx) => {
        const s = retentionSeries(a.retention)[i];
        row[`a${idx}`] = s ? s.pct : null;
      });
      return row;
    });
  }, [ads]);
  const hasAny = ads.some((a) => a.retention && a.retention.plays > 0);
  if (!hasAny) return <Empty note="No video retention data for this ad." />;
  // recharts colors are SVG props (not CSS) so var() won't work — branch concretely.
  const dark = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "brandon-dark";
  const grid = dark ? "rgba(255,255,255,0.08)" : "#F0F0F0";
  const tick = dark ? "#8C867C" : "#AAA";
  return (
    <ResponsiveContainer width="100%" height={200}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: -24, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={grid} vertical={false} />
        <XAxis dataKey="mark" tick={{ fontSize: 11, fill: tick }} tickLine={false} axisLine={false} />
        <YAxis tick={{ fontSize: 11, fill: tick }} tickLine={false} axisLine={false} unit="%" domain={[0, 100]} />
        <Tooltip formatter={(v) => (v == null ? "—" : `${v}%`)} />
        {ads.length > 1 && <Legend wrapperStyle={{ fontSize: 11 }} />}
        {ads.map((a, idx) => (
          <Line key={idx} type="monotone" dataKey={`a${idx}`} name={a.adName} stroke={a.color || GOLD}
            strokeWidth={2.5} dot={{ r: 3, fill: a.color || GOLD, strokeWidth: 0 }} connectNulls />
        ))}
      </LineChart>
    </ResponsiveContainer>
  );
}

function HourHistogram({ hours }) {
  const data = (hours || []).map((h) => ({ hour: `${String(h.hour).padStart(2, "0")}h`, impressions: h.impressions, leads: h.leads }));
  const hasAny = data.some((d) => d.impressions > 0 || d.leads > 0);
  if (!hasAny) return <Empty note="No hourly data." />;
  // recharts colors are SVG props (not CSS) so var() won't work — branch concretely.
  const dark = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "brandon-dark";
  const grid = dark ? "rgba(255,255,255,0.08)" : "#F0F0F0";
  const tick = dark ? "#8C867C" : "#AAA";
  const bar = dark ? "rgba(201,169,110,0.30)" : "#E7DFCB";
  return (
    <ResponsiveContainer width="100%" height={200}>
      <ComposedChart data={data} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={grid} vertical={false} />
        <XAxis dataKey="hour" tick={{ fontSize: 9, fill: tick }} tickLine={false} axisLine={false} interval={2} />
        <YAxis yAxisId="l" tick={{ fontSize: 11, fill: tick }} tickLine={false} axisLine={false} />
        <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11, fill: tick }} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip />
        <Bar yAxisId="l" dataKey="impressions" name="Impressions" fill={bar} radius={[3, 3, 0, 0]} />
        <Line yAxisId="r" type="monotone" dataKey="leads" name="Leads" stroke={GOLD} strokeWidth={2} dot={false} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function DailyChart({ daily }) {
  const data = (daily || []).map((d) => ({ date: d.date.slice(5), spend: d.spend, leads: d.leads }));
  if (!data.length) return <Empty note="No daily data." />;
  // recharts colors are SVG props (not CSS) so var() won't work — branch concretely.
  const dark = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "brandon-dark";
  const grid = dark ? "rgba(255,255,255,0.08)" : "#F0F0F0";
  const tick = dark ? "#8C867C" : "#AAA";
  const bar = dark ? "rgba(201,169,110,0.30)" : "#E7DFCB";
  return (
    <ResponsiveContainer width="100%" height={200}>
      <ComposedChart data={data} margin={{ top: 8, right: 4, left: -24, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={grid} vertical={false} />
        <XAxis dataKey="date" tick={{ fontSize: 10, fill: tick }} tickLine={false} axisLine={false} />
        <YAxis yAxisId="l" tick={{ fontSize: 11, fill: tick }} tickLine={false} axisLine={false} />
        <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11, fill: tick }} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip formatter={(v, n) => (n === "Spend" ? fmtEur(v) : v)} />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        <Bar yAxisId="l" dataKey="spend" name="Spend" fill={bar} radius={[3, 3, 0, 0]} />
        <Line yAxisId="r" type="monotone" dataKey="leads" name="Leads" stroke={GOLD} strokeWidth={2} dot={{ r: 3, fill: GOLD, strokeWidth: 0 }} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

function PlatformSplit({ platforms }) {
  const rows = useMemo(() => {
    // Collapse to publisher_platform · position, sort by spend desc.
    const m = new Map();
    for (const p of platforms || []) {
      const key = `${p.platform} · ${p.position}`;
      if (!m.has(key)) m.set(key, { key, spend: 0, impressions: 0, leads: 0 });
      const e = m.get(key);
      e.spend += p.spend; e.impressions += p.impressions; e.leads += p.leads;
    }
    return [...m.values()].sort((a, b) => b.spend - a.spend);
  }, [platforms]);
  if (!rows.length) return <Empty note="No placement data." />;
  const max = Math.max(...rows.map((r) => r.spend), 1);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {rows.map((r) => (
        <div key={r.key}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 3 }}>
            <span style={{ color: "var(--text-muted, #333)", textTransform: "capitalize" }}>{r.key}</span>
            <span style={{ color: muted }}>{fmtEur(r.spend)} · {fmtNum(r.leads)} leads</span>
          </div>
          <div style={{ height: 7, background: "var(--surface-inset, #F2EFE9)", borderRadius: 4, overflow: "hidden" }}>
            <div style={{ width: `${(r.spend / max) * 100}%`, maxWidth: "100%", height: "100%", background: GOLD, borderRadius: "inherit" }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function Empty({ note }) {
  return <div style={{ padding: "24px 0", textAlign: "center", color: "var(--text-faint, #BBB)", fontSize: 12 }}>{note}</div>;
}

function Panel({ title, sub, children, style }) {
  return (
    <div className="b-glass" style={{ ...card, padding: "16px 18px", ...style }}>
      <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{title}</p>
      {sub && <p style={{ fontSize: 11, color: muted, margin: "2px 0 0" }}>{sub}</p>}
      <div style={{ marginTop: 12 }}>{children}</div>
    </div>
  );
}

// ── Account-level analytics (aggregated from the per-ad series already in the
// payload — no new fetch). All readable in dark and light via chartInk(). ──

// Spend (gradient area, left axis) & leads (line, right axis) per day.
function AccountSpendLeads({ daily }) {
  const data = (daily || []).map((d) => ({ date: d.date.slice(5), spend: d.spend, leads: d.leads }));
  if (!data.length) return <Empty note="No daily data." />;
  const ink = chartInk();
  return (
    <ResponsiveContainer width="100%" height={210}>
      <ComposedChart data={data} margin={{ top: 8, right: 4, left: -22, bottom: 0 }}>
        <defs>
          <linearGradient id="acctSpend" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={GOLD} stopOpacity={0.35} />
            <stop offset="100%" stopColor={GOLD} stopOpacity={0} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke={ink.grid} vertical={false} />
        <XAxis dataKey="date" tick={{ fontSize: 10, fill: ink.tick }} tickLine={false} axisLine={false} />
        <YAxis yAxisId="l" tick={{ fontSize: 11, fill: ink.tick }} tickLine={false} axisLine={false} />
        <YAxis yAxisId="r" orientation="right" tick={{ fontSize: 11, fill: ink.tick }} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip formatter={(v, n) => (n === "Spend" ? fmtEur(v) : v)} />
        <Legend wrapperStyle={{ fontSize: 11 }} />
        <Area yAxisId="l" type="monotone" dataKey="spend" name="Spend" stroke={GOLD} strokeWidth={2} fill="url(#acctSpend)" />
        <Line yAxisId="r" type="monotone" dataKey="leads" name="Leads" stroke={ink.leads} strokeWidth={2.4} dot={{ r: 3, fill: ink.leads, strokeWidth: 0 }} />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// Daily cost-per-lead with the period-average reference line.
function CplTrend({ daily, avg }) {
  const data = (daily || []).filter((d) => d.cpl != null).map((d) => ({ date: d.date.slice(5), cpl: Math.round(d.cpl * 100) / 100 }));
  if (!data.length) return <Empty note="No cost-per-lead data." />;
  const ink = chartInk();
  return (
    <ResponsiveContainer width="100%" height={210}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: -22, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={ink.grid} vertical={false} />
        <XAxis dataKey="date" tick={{ fontSize: 10, fill: ink.tick }} tickLine={false} axisLine={false} />
        <YAxis tick={{ fontSize: 11, fill: ink.tick }} tickLine={false} axisLine={false} />
        <Tooltip formatter={(v) => fmtCost(v)} />
        {avg != null && avg > 0 && (
          <ReferenceLine y={Math.round(avg * 100) / 100} stroke={GOLD} strokeDasharray="4 4" strokeWidth={1.5}
            label={{ value: `avg ${fmtCost(avg)}`, position: "insideTopRight", fontSize: 10, fill: ink.tick }} />
        )}
        <Line type="monotone" dataKey="cpl" name="Cost / lead" stroke={ink.cpl} strokeWidth={2.4} dot={{ r: 3, fill: ink.cpl, strokeWidth: 0 }} />
      </LineChart>
    </ResponsiveContainer>
  );
}

// Spend share by platform — donut with rounded caps + a compact legend.
function PlatformDonut({ platforms }) {
  const ink = chartInk();
  const data = (platforms || []).filter((p) => p.spend > 0);
  if (!data.length) return <Empty note="No placement data." />;
  const colors = SLICE(ink.dark);
  const total = data.reduce((s, p) => s + p.spend, 0) || 1;
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
      <div style={{ width: 150, height: 150, flexShrink: 0 }}>
        <ResponsiveContainer width="100%" height="100%">
          <PieChart>
            <Pie data={data} dataKey="spend" nameKey="platform" cx="50%" cy="50%" innerRadius={42} outerRadius={64} paddingAngle={2} cornerRadius={5} stroke="none">
              {data.map((p, i) => <Cell key={p.platform} fill={colors[i % colors.length]} />)}
            </Pie>
            <Tooltip formatter={(v) => fmtEur(v)} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <div style={{ flex: 1, minWidth: 130, display: "flex", flexDirection: "column", gap: 6 }}>
        {data.map((p, i) => (
          <div key={p.platform} style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
            <span style={{ width: 9, height: 9, borderRadius: 3, flexShrink: 0, background: colors[i % colors.length] }} />
            <span style={{ flex: 1, minWidth: 0, textTransform: "capitalize", color: "var(--text-muted, #333)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.platform}</span>
            <span style={{ color: muted, flexShrink: 0, fontVariantNumeric: "tabular-nums" }}>{Math.round((p.spend / total) * 100)}%</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// Leads by hour — rounded bars, the peak highlighted with a value tag (ref style).
function HourBars({ hours }) {
  const data = (hours || []).map((h) => ({ hour: String(h.hour).padStart(2, "0"), leads: h.leads }));
  const hasAny = data.some((d) => d.leads > 0);
  if (!hasAny) return <Empty note="No hourly data." />;
  const ink = chartInk();
  const peak = data.reduce((bi, d, i, arr) => (d.leads > arr[bi].leads ? i : bi), 0);
  const Tag = (props) => {
    const { x, y, width, value, index } = props;
    if (index !== peak || !value) return null;
    const cx = x + width / 2;
    return (
      <g>
        <rect x={cx - 14} y={y - 20} width={28} height={16} rx={8} fill={GOLD} />
        <text x={cx} y={y - 8} textAnchor="middle" fontSize={10} fontWeight={700} fill={ink.tagText}>{value}</text>
      </g>
    );
  };
  return (
    <ResponsiveContainer width="100%" height={210}>
      <ComposedChart data={data} margin={{ top: 22, right: 4, left: -24, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke={ink.grid} vertical={false} />
        <XAxis dataKey="hour" tick={{ fontSize: 9, fill: ink.tick }} tickLine={false} axisLine={false} interval={2} />
        <YAxis tick={{ fontSize: 11, fill: ink.tick }} tickLine={false} axisLine={false} allowDecimals={false} />
        <Tooltip formatter={(v) => `${v} leads`} />
        <Bar dataKey="leads" name="Leads" radius={[6, 6, 0, 0]}>
          {data.map((d, i) => <Cell key={i} fill={i === peak ? GOLD : ink.muted} />)}
          <LabelList dataKey="leads" content={Tag} />
        </Bar>
      </ComposedChart>
    </ResponsiveContainer>
  );
}

// Account funnel: impressions → thruplays → clicks → leads → qualified → A.
function AccountFunnel({ steps }) {
  const ink = chartInk();
  const top = Math.max(steps[0]?.[1] || 0, 1);
  const colors = SLICE(ink.dark);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 9 }}>
      {steps.map(([label, v], i) => (
        <div key={label} style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ width: 92, flexShrink: 0, fontSize: 11.5, color: "var(--text-muted, #6B7280)", textAlign: "right" }}>{label}</span>
          <div style={{ flex: 1, height: 20, background: ink.track, borderRadius: 999, overflow: "hidden", position: "relative" }}>
            <div style={{ width: `${Math.max((v / top) * 100, v > 0 ? 3 : 0)}%`, maxWidth: "100%", height: "100%", background: colors[i % colors.length], borderRadius: "inherit", transition: "width .3s" }} />
          </div>
          <span style={{ width: 54, flexShrink: 0, fontSize: 12, fontWeight: 700, color: "var(--text, #111)", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{fmtNum(v)}</span>
        </div>
      ))}
    </div>
  );
}

// Compact funnel: impressions → 3s plays → thruplays → leads.
function Funnel({ ad }) {
  const steps = [
    ["Impressions", ad.impressions],
    ["3s plays", ad.threeSecPlays],
    ["ThruPlays", ad.thruPlays],
    ["Leads", ad.leads],
  ];
  const top = Math.max(ad.impressions, 1);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
      {steps.map(([label, v]) => (
        <div key={label}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 3 }}>
            <span style={{ color: "var(--text-muted, #333)" }}>{label}</span>
            <span style={{ color: muted }}>{fmtNum(v)}</span>
          </div>
          <div style={{ height: 7, background: "var(--surface-inset, #F2EFE9)", borderRadius: 4, overflow: "hidden" }}>
            <div style={{ width: `${Math.max((v / top) * 100, v > 0 ? 2 : 0)}%`, height: "100%", background: GOLD, borderRadius: 4 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

const COMPARE_COLORS = [GOLD, "#6366F1"];

export default function AdsTab() {
  const isMobile = useIsMobile();
  const [range, setRange] = useState("7d");
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const [sort, setSort] = useState({ key: "spend", dir: "desc" });
  const [selectedId, setSelectedId] = useState(null);
  const [compareMode, setCompareMode] = useState(false);
  const [compareIds, setCompareIds] = useState([]);
  const [perfModalKey, setPerfModalKey] = useState(null); // open top-performer modal (PERF_CARDS key)
  const [legendOpen, setLegendOpen] = useState(false);
  const [chartsOpen, setChartsOpen] = useState(true); // collapsible analytics board

  const load = useCallback((preset, { force = false } = {}) => {
    setState((s) => ({ ...s, loading: true, error: null }));
    getAdsInsights(preset, { force })
      .then((data) => {
        // Success only when the assembled payload is actually present (ok + totals).
        // Anything else — a handled {ok:false} error, or a non-JSON 200 that fell
        // back to {} (e.g. an SPA/CDN catch-all) — surfaces the error card, never a
        // blank screen.
        if (data && data.ok && data.totals) {
          setState({ loading: false, error: null, data });
        } else {
          setState({ loading: false, error: (data && data.error) || "Couldn't load ads — unexpected response.", data: null });
        }
      })
      .catch((e) => setState({ loading: false, error: e.message || "Couldn't load ads.", data: null }));
  }, []);

  useEffect(() => { load(range); }, [range, load]);

  // First successful load uses the FULL globe loader; later re-fetches (range change,
  // refresh) use the lighter MINI globe so the range tabs stay usable.
  const everLoaded = useRef(false);
  useEffect(() => { if (state.data) everLoaded.current = true; }, [state.data]);

  const ads = useMemo(() => state.data?.ads || [], [state.data]);
  const totals = state.data?.totals || null;
  const benchmarks = state.data?.benchmarks || null;

  // Account-level aggregates for the analytics board — built from each ad's own
  // daily / platform / hourly series + thruplays (no new fetch).
  const acct = useMemo(() => {
    const dayMap = new Map();
    const platMap = new Map();
    const hours = Array.from({ length: 24 }, (_, h) => ({ hour: h, impressions: 0, leads: 0 }));
    let thru = 0;
    for (const a of ads) {
      for (const d of a.daily || []) {
        const e = dayMap.get(d.date) || { date: d.date, spend: 0, leads: 0 };
        e.spend += d.spend || 0; e.leads += d.leads || 0; dayMap.set(d.date, e);
      }
      for (const p of a.platforms || []) {
        const e = platMap.get(p.platform) || { platform: p.platform, spend: 0, leads: 0 };
        e.spend += p.spend || 0; e.leads += p.leads || 0; platMap.set(p.platform, e);
      }
      for (const h of a.hours || []) {
        if (hours[h.hour]) { hours[h.hour].impressions += h.impressions || 0; hours[h.hour].leads += h.leads || 0; }
      }
      thru += a.thruPlays || 0;
    }
    const daily = [...dayMap.values()].sort((a, b) => a.date.localeCompare(b.date))
      .map((d) => ({ ...d, cpl: d.leads > 0 ? d.spend / d.leads : null }));
    const platforms = [...platMap.values()].sort((a, b) => b.spend - a.spend);
    return { daily, platforms, hours, thru };
  }, [ads]);

  const funnelSteps = useMemo(() => (totals ? [
    ["Impressions", totals.impressions],
    ["ThruPlays", acct.thru],
    ["Clicks", totals.clicks],
    ["Leads", totals.leads],
    ["Qualified", totals.qualified],
    ["A-leads", totals.aLeads],
  ] : []), [totals, acct.thru]);

  const sortedAds = useMemo(() => {
    const col = COLUMNS.find((c) => c.key === sort.key) || COLUMNS[1];
    const getter = col.sortKey || col.get;
    const dir = sort.dir === "desc" ? -1 : 1;
    const arr = [...ads].sort((a, b) => {
      const va = getter(a), vb = getter(b);
      if (col.text) return dir * String(va || "").localeCompare(String(vb || ""));
      // null (e.g. no A-lead → no € / A) always sorts LAST regardless of
      // direction — never treated as €0, which would fake a "cheapest" ad.
      if (va == null && vb == null) return 0;
      if (va == null) return 1;
      if (vb == null) return -1;
      return dir * (va - vb);
    });
    return arr;
  }, [ads, sort]);

  const selected = useMemo(() => ads.find((a) => a.adId === selectedId) || null, [ads, selectedId]);
  const compareAds = useMemo(() => compareIds.map((id) => ads.find((a) => a.adId === id)).filter(Boolean), [compareIds, ads]);

  const toggleSort = (key) => {
    setSort((s) => (s.key === key ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key, dir: key === "adName" ? "asc" : "desc" }));
  };

  const onRowClick = (ad) => {
    if (compareMode) {
      setCompareIds((ids) => {
        if (ids.includes(ad.adId)) return ids.filter((x) => x !== ad.adId);
        if (ids.length >= 2) return [ids[1], ad.adId]; // keep last two
        return [...ids, ad.adId];
      });
    } else {
      setSelectedId((id) => (id === ad.adId ? null : ad.adId));
    }
  };

  const exitCompare = () => { setCompareMode(false); setCompareIds([]); };

  // Top-performer modal: resolve the card config + winner + full ad + benchmark.
  const perfModal = useMemo(() => {
    if (!perfModalKey || !state.data) return null;
    const perfCard = PERF_CARDS.find((c) => c.key === perfModalKey);
    const winner = state.data.topPerformers?.[perfModalKey];
    if (!perfCard || !winner) return null;
    const ad = ads.find((a) => a.adId === winner.adId);
    if (!ad) return null;
    return { perfCard, ad, metricValue: winner.value, benchmark: perfCard.bench(benchmarks, totals) };
  }, [perfModalKey, state.data, ads, benchmarks, totals]);

  // "Show in table": close the modal, select the row, scroll it into view.
  const showInTable = (adId) => {
    setPerfModalKey(null);
    setSelectedId(adId);
    requestAnimationFrame(() => {
      const el = document.getElementById(`adrow-${adId}`);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  };

  return (
    <div>
      {/* Header: range selector + compare toggle + refresh */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between", marginBottom: 18 }}>
        <div style={{ display: "flex", gap: 6, background: "var(--surface-inset, #F2EFE9)", padding: 4, borderRadius: 12 }}>
          {RANGES.map(([key, label]) => (
            <button key={key} onClick={() => setRange(key)} style={{
              border: "none", cursor: "pointer", borderRadius: 9, padding: "7px 13px",
              fontSize: 13, fontWeight: 600,
              background: range === key ? "var(--surface-2, white)" : "transparent",
              color: range === key ? "var(--text, #111)" : muted,
              boxShadow: range === key ? "var(--shadow-card, 0 1px 3px rgba(0,0,0,0.08))" : "none",
            }}>{label}</button>
          ))}
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {state.data?.cachedAt && (
            <span style={{ fontSize: 11, color: "var(--text-faint, #BBB)" }}>
              Updated {new Date(state.data.cachedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}
            </span>
          )}
          <button onClick={() => { exitCompare(); setSelectedId(null); load(range, { force: true }); }} title="Refresh now (bypass 15-min cache)"
            style={{ border: "1px solid var(--border, #E5E0D6)", background: "var(--surface-2, white)", cursor: "pointer", borderRadius: 10, padding: "7px 12px", fontSize: 13, color: "var(--text-muted, #555)", fontWeight: 600 }}>
            ↻ Refresh
          </button>
          <button onClick={() => (compareMode ? exitCompare() : setCompareMode(true))} style={{
            border: "1px solid " + (compareMode ? GOLD : "var(--border, #E5E0D6)"), cursor: "pointer", borderRadius: 10,
            padding: "7px 13px", fontSize: 13, fontWeight: 600,
            background: compareMode ? GOLD : "var(--surface-2, white)", color: compareMode ? "var(--text-strong, white)" : "var(--text-muted, #555)",
          }}>{compareMode ? "Exit compare" : "Compare"}</button>
        </div>
      </div>

      {compareMode && (
        <div style={{ ...card, padding: "10px 14px", marginBottom: 14, fontSize: 12, color: muted, background: "var(--accent-tint, #FBF8F1)", borderColor: "var(--accent-tint-strong, #EADFC2)" }}>
          Pick up to 2 ads in the table to compare their funnels and retention curves side by side.
          {compareIds.length > 0 && <span style={{ marginLeft: 6, color: "var(--text, #111)", fontWeight: 600 }}>{compareIds.length} selected</span>}
        </div>
      )}

      {/* Error */}
      {!state.loading && state.error && (
        <div style={{ ...card, padding: "22px 24px", borderColor: "var(--danger-border, #F3D9D9)", background: "var(--danger-bg, #FEF6F6)" }}>
          <p style={{ margin: 0, fontSize: 14, fontWeight: 700, color: "var(--danger, #B91C1C)" }}>Couldn't load ads</p>
          <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--text-muted, #8A5656)" }}>{state.error}</p>
          <button onClick={() => load(range, { force: true })} style={{ marginTop: 12, border: "none", background: "#B91C1C", color: "var(--text-strong, white)", cursor: "pointer", borderRadius: 9, padding: "8px 14px", fontSize: 13, fontWeight: 600 }}>Try again</button>
        </div>
      )}

      {/* Slim bar loader → content (brandon-only tab). Centred on first load, small
          inline bar on re-fetch. The globe splash is reserved for the dashboard. */}
      {!state.error && (
        <LoadingBar loading={state.loading} variant={everLoaded.current ? "mini" : "full"} label="Loading ads…">
          {!state.loading && totals && (
        <>
          {/* Top cards */}
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))", gap: 12, marginBottom: 18 }}>
            <StatCard label="Spend" value={fmtEur(totals.spend)} sub={`${totals.ads} active ads`} />
            <StatCard label="Leads" value={fmtNum(totals.leads)} sub={`${fmtNum(totals.qualified)} qualified`} />
            <StatCard label="Cost / lead" value={fmtCost(totals.cpl)} sub={totals.costPerQualified != null ? `${fmtCost(totals.costPerQualified)} / qualified` : "—"} />
            <StatCard label="CTR" value={fmtPct(totals.ctr)} sub={`${fmtNum(totals.clicks)} link clicks`} />
          </div>

          {/* Top performers strip ("quadro de honra") — click a card to select */}
          {!compareMode && <TopPerformers performers={state.data?.topPerformers} onOpen={setPerfModalKey} />}

          {/* Compare view */}
          {compareMode && compareAds.length > 0 && (
            <div style={{ marginBottom: 18 }}>
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : `repeat(${compareAds.length}, 1fr)`, gap: 12, marginBottom: 12 }}>
                {compareAds.map((ad, i) => (
                  <div key={ad.adId} style={{ ...card, padding: "14px 16px", borderTop: `3px solid ${COMPARE_COLORS[i]}` }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 10, margin: "0 0 10px", minWidth: 0 }}>
                      <Thumb url={ad.thumbnailUrl} name={ad.adName} size={40} radius={9} hasVideo={hasPlayable(ad)} />
                      <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text, #111)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ad.adName}</p>
                    </div>
                    {ad.videoUrl && <div style={{ marginBottom: 10 }}><AdMedia ad={ad} maxHeight={150} /></div>}
                    <MiniStats ad={ad} />
                    <div style={{ marginTop: 12 }}><Funnel ad={ad} /></div>
                  </div>
                ))}
              </div>
              <Panel title="Retention curves" sub="% of video plays still watching at each mark">
                <RetentionChart ads={compareAds.map((a, i) => ({ adName: a.adName, retention: a.retention, color: COMPARE_COLORS[i] }))} />
              </Panel>
            </div>
          )}

          {/* Analytics board — account-level charts, collapsible. Hidden in compare. */}
          {!compareMode && (
            <div style={{ marginBottom: 18 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: chartsOpen ? 12 : 0 }}>
                <p style={{ fontSize: 13, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>Analytics</p>
                <button onClick={() => setChartsOpen((v) => !v)} style={{ border: "1px solid var(--border, #E5E0D6)", background: "var(--surface-2, white)", cursor: "pointer", borderRadius: 9, padding: "5px 11px", fontSize: 12, color: "var(--text-muted, #555)", fontWeight: 600 }}>
                  {chartsOpen ? "Charts ▾" : "Charts ▸"}
                </button>
              </div>
              {chartsOpen && (
                <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 12 }}>
                  <Panel title="Spend & leads per day" sub="spend (area) vs leads (line)"><AccountSpendLeads daily={acct.daily} /></Panel>
                  <Panel title="Cost per lead" sub="daily, vs period average"><CplTrend daily={acct.daily} avg={totals.cpl} /></Panel>
                  <Panel title="Spend by platform" sub="share of spend"><PlatformDonut platforms={acct.platforms} /></Panel>
                  <Panel title="Leads by hour" sub="advertiser time zone · peak highlighted"><HourBars hours={acct.hours} /></Panel>
                  <Panel title="Funnel" sub="impressions → thruplays → clicks → leads → qualified → A" style={{ gridColumn: isMobile ? "auto" : "1 / -1" }}><AccountFunnel steps={funnelSteps} /></Panel>
                </div>
              )}
            </div>
          )}

          {/* Main table */}
          <div style={{ ...card, marginBottom: 18, overflow: "hidden" }}>
            <div style={{ display: "flex", justifyContent: "flex-end", padding: "10px 14px 0" }}>
              <button onClick={() => setLegendOpen(true)} title="What the columns mean" style={{ border: "1px solid var(--border, #E5E0D6)", background: "var(--surface-2, white)", cursor: "pointer", borderRadius: 9, padding: "5px 11px", fontSize: 12, color: "var(--text-muted, #555)", fontWeight: 600 }}>
                ⓘ Legend
              </button>
            </div>
            <div style={{ overflowX: "auto" }}>
              <table style={{ borderCollapse: "collapse", width: "100%", minWidth: 680 }}>
                <thead>
                  <tr>
                    {COLUMNS.map((c) => (
                      <th key={c.key} title={LEGEND_TEXT[c.key] || c.title || ""} onClick={() => toggleSort(c.key)}
                        style={{ ...th, textAlign: c.align || "right" }}>
                        {c.label}{sort.key === c.key ? (sort.dir === "desc" ? " ▾" : " ▴") : ""}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {sortedAds.map((ad, i) => {
                    const isSel = compareMode ? compareIds.includes(ad.adId) : ad.adId === selectedId;
                    return (
                      <tr key={ad.adId} id={`adrow-${ad.adId}`} onClick={() => onRowClick(ad)} style={{
                        cursor: "pointer", borderTop: i === 0 ? "none" : "1px solid var(--border-soft, #F3F1EC)",
                        background: isSel ? "var(--accent-tint, #FBF6EA)" : "transparent",
                      }}
                        onMouseEnter={(e) => { if (!isSel) e.currentTarget.style.background = "var(--surface-hover, #FAFAFA)"; }}
                        onMouseLeave={(e) => { if (!isSel) e.currentTarget.style.background = "transparent"; }}>
                        {COLUMNS.map((c) => {
                          // Whole-cell tint for the plain rate columns (Hook/Hold/CTR),
                          // skipped on selected rows so the cream highlight stays legible.
                          // The merged two-line cells carry their tint on the cost sub-line.
                          const cellTint = (!isSel && c.bench && benchmarks) ? tintBg(c.get(ad), benchmarks[c.bench], c.higherBetter) : undefined;
                          const isAd = c.kind === "ad";
                          let content;
                          if (isAd) {
                            const leadSeries = (ad.daily || []).map((d) => d.leads || 0);
                            content = (
                              <span style={{ display: "inline-flex", alignItems: "center", gap: 9, maxWidth: "100%" }}>
                                <Thumb url={ad.thumbnailUrl} name={ad.adName} size={30} hasVideo={hasPlayable(ad)} />
                                <span style={{ display: "inline-flex", flexDirection: "column", minWidth: 0, gap: 2 }}>
                                  <span style={{ fontWeight: 600, color: "var(--text, #111)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={ad.adName}>{ad.adName || "—"}</span>
                                  {leadSeries.length > 1 && (
                                    <span aria-hidden title="Daily leads" style={{ width: 88, height: 15 }}>
                                      <Sparkline values={leadSeries} color={GOLD} width={88} height={15} strokeWidth={1.4} />
                                    </span>
                                  )}
                                </span>
                              </span>
                            );
                          } else if (c.kind === "two") {
                            const costTint = (c.cost && !isSel && benchmarks) ? tintBg(c.cost.get(ad), benchmarks[c.cost.bench], c.cost.higherBetter) : undefined;
                            // All-time secondary line: only when the window
                            // under-counts (not on "maximum", and all-time >
                            // period). Grades lag lead creation, so a 7d view
                            // reads 0 while the ad has graded leads all-time.
                            const periodVal = c.get(ad);
                            const allVal = c.all ? c.all(ad) : null;
                            const showAll = c.all && range !== "maximum" && allVal != null && allVal > (periodVal || 0);
                            content = (
                              <span style={{ display: "inline-flex", flexDirection: "column", alignItems: "flex-end", lineHeight: 1.2 }}>
                                <span style={{ fontWeight: 600, color: "var(--text, #111)" }}>{c.fmt(periodVal)}</span>
                                {c.cost && <span style={{ fontSize: 11, color: "var(--text-muted, #999)", marginTop: 1, padding: costTint ? "0 5px" : 0, borderRadius: 4, background: costTint }}>{c.cost.fmt(c.cost.get(ad))}</span>}
                                {showAll && <span style={{ fontSize: 10, color: "var(--text-faint, #B4AE9F)", marginTop: 1 }}>{fmtNum(allVal)} all-time</span>}
                              </span>
                            );
                          } else {
                            content = c.fmt(c.get(ad));
                          }
                          return (
                            <td key={c.key} title={c.tip ? c.tip(ad, range) : undefined}
                              style={{ ...td, textAlign: c.align || "right", background: c.kind === "two" ? undefined : cellTint,
                                maxWidth: isAd ? 260 : undefined, overflow: isAd ? "hidden" : undefined, textOverflow: isAd ? "ellipsis" : undefined }}>
                              {content}
                            </td>
                          );
                        })}
                      </tr>
                    );
                  })}
                  {!sortedAds.length && (
                    <tr><td colSpan={COLUMNS.length} style={{ ...td, textAlign: "center", color: "var(--text-faint, #BBB)", padding: 28 }}>No ads with spend in this period.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Detail panel for the selected ad (single-select mode) */}
          {!compareMode && selected && (
            <div style={{ marginBottom: 18 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 12, gap: 10 }}>
                <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                  <Thumb url={selected.thumbnailUrl} name={selected.adName} size={52} radius={10} hasVideo={hasPlayable(selected)} />
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text, #111)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{selected.adName}</h3>
                    <div style={{ marginTop: 3 }}><FacebookLink ad={selected} /></div>
                  </div>
                </div>
                <button onClick={() => setSelectedId(null)} style={{ border: "none", background: "none", cursor: "pointer", color: muted, fontSize: 13, flexShrink: 0 }}>Close ✕</button>
              </div>
              {/* Playable creative: raw <video> when Meta served the source, else
                  the rendered ad-preview iframe (allowPreview). */}
              {(selected.videoUrl || selected.previewUrl) && (
                <div style={{ ...card, padding: 10, marginBottom: 12, maxWidth: 440 }}><AdMedia ad={selected} maxHeight={240} allowPreview /></div>
              )}
              <div style={{ marginBottom: 12 }}>
                <div style={{ ...card, padding: "14px 16px" }}><MiniStats ad={selected} wide /></div>
              </div>
              {/* Automatic insights — the "why" layer */}
              <div style={{ marginBottom: 12 }}><InsightsBox insights={selected.insights} /></div>
              <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: 12 }}>
                <Panel title="Video retention" sub="% of plays still watching"><RetentionChart ads={[{ adName: selected.adName, retention: selected.retention, color: GOLD }]} /></Panel>
                <Panel title="Placements" sub="Spend & leads by platform · position"><PlatformSplit platforms={selected.platforms} /></Panel>
                <Panel title="Hour of day" sub="Impressions (bars) vs leads (line), advertiser time zone"><HourHistogram hours={selected.hours} /></Panel>
                <Panel title="Daily spend vs leads"><DailyChart daily={selected.daily} /></Panel>
              </div>
            </div>
          )}

          {/* Lead-only ads (produced leads but no spend in the period) */}
          {state.data?.unmatchedLeadAds?.length > 0 && (
            <div style={{ ...card, padding: "14px 18px", marginBottom: 18 }}>
              <p style={{ fontSize: 12, fontWeight: 700, color: "var(--text, #111)", margin: "0 0 4px" }}>Leads from ads with no spend in this period</p>
              <p style={{ fontSize: 11, color: muted, margin: "0 0 10px" }}>These ad names appear on our leads but have no active-spend row in the selected range (paused/older creatives).</p>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                {state.data.unmatchedLeadAds.slice(0, 20).map((u) => (
                  <span key={u.adName} style={{ fontSize: 12, color: "var(--text-muted, #555)", background: "var(--surface-2, #F6F4EF)", border: "1px solid var(--border, #ECE7DC)", borderRadius: 8, padding: "4px 9px" }}>
                    {u.adName} · <strong>{u.leads}</strong> leads{u.qualified ? ` · ${u.qualified} qual.` : ""}
                  </span>
                ))}
              </div>
            </div>
          )}
        </>
          )}
        </LoadingBar>
      )}

      {/* Overlays */}
      {perfModal && (
        <AdModal
          ad={perfModal.ad}
          perfCard={perfModal.perfCard}
          metricValue={perfModal.metricValue}
          benchmark={perfModal.benchmark}
          onClose={() => setPerfModalKey(null)}
          onShowInTable={showInTable}
        />
      )}
      {legendOpen && <LegendModal onClose={() => setLegendOpen(false)} />}
    </div>
  );
}

// Inline key metrics used in detail + compare cards.
function MiniStats({ ad, wide }) {
  const items = [
    ["Spend", fmtEur(ad.spend)],
    ["Hook", fmtPct(ad.hookRate)],
    ["Hold", fmtPct(ad.holdRate)],
    ["Avg watch", fmtSec(ad.avgWatchTime)],
    ["CTR", fmtPct(ad.ctr)],
    ["Leads", fmtNum(ad.leads)],
    ["CPL", fmtCost(ad.cpl)],
    ["Qualified", fmtNum(ad.qualified)],
    ["€ / qual.", fmtCost(ad.costPerQualified)],
    ["€ / A-lead", fmtCost(ad.costPerA)],
  ];
  return (
    <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fit, minmax(${wide ? 90 : 80}px, 1fr))`, gap: 10 }}>
      {items.map(([label, value]) => (
        <div key={label}>
          <p style={{ fontSize: 10, color: muted, textTransform: "uppercase", letterSpacing: "0.4px", margin: "0 0 3px", fontWeight: 600 }}>{label}</p>
          <p style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{value}</p>
        </div>
      ))}
    </div>
  );
}

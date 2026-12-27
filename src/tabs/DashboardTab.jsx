import { useState, useEffect } from "react";
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { GOLD, inContactStatuses, statusRoles } from "../constants";
import { NO_ANSWER_STATUS } from "../followups";
import { hasFeature } from "../config";
import { t } from "../labels";
import { buildChartData, leadTime, isRealLead } from "../utils";
import { getFollowUps } from "../api";
import Avatar from "../components/Avatar";
import StatusDropdown from "../components/StatusDropdown";
import QuickActions from "../components/QuickActions";
import CustomTooltip from "../components/CustomTooltip";
import CalendarView from "../components/CalendarView";
import LeadMeta from "../components/LeadMeta";
import ClassificationBadge from "../components/ClassificationBadge";
import LeadRowMobile from "../components/LeadRowMobile";
import DupBadge from "../components/DupBadge";
import NextActionCell from "../components/NextActionCell";
import DueTodayCard from "../components/DueTodayCard";
import TodaysCalls from "../components/TodaysCalls";
import Sparkline from "../components/Sparkline";
import DashboardCharts from "../components/DashboardCharts";
import useIsMobile from "../useIsMobile";

const DAY_MS = 86400000;

// NOTE: the separate ActionsCard was removed from the brandon dashboard in favor
// of the single "Today" panel (DueTodayCard). The component file is kept for any
// client that still wants it; swplaces never rendered it (actions flag off).
export default function DashboardTab({ leads: allLeads, onOpenLead, onStatusChange, onViewAllLeads, onOpenLeads, calRefreshKey, onCalendarChanged, actionsView, dueList, onLogNoAnswer, onLogNoAnswerEmail, onCompleteAction, calendarActionEvents, followupsView, onOpenAds }) {
  const isMobile = useIsMobile();
  const nextActionFor = (lead) => (actionsView ? (actionsView.get(String(lead.id))?.next || null) : null);
  // Hide contact-less "DM · ANA" entries (reel-flow / logged DMs) from the leads
  // views + stats until they have a phone/email — they live in Conversas.
  const leads = allLeads.filter(isRealLead);
  const chartData = buildChartData(leads);

  // Upcoming follow-ups (Google Calendar) — only for clients with the feature.
  // getFollowUps returns [] on any failure, so the card just stays hidden.
  const [followUps, setFollowUps] = useState([]);
  useEffect(() => {
    // Skip entirely when the cadence engine is on — its "Due today" panel replaces
    // this card, so there's no point fetching the calendar events.
    if (!hasFeature("followups") || hasFeature("followupCadence")) return;
    let active = true;
    getFollowUps().then((data) => { if (active) setFollowUps(Array.isArray(data) ? data : []); });
    return () => { active = false; };
  }, []);

  // Most recent first, by the normalised lead instant (same key the Leads tab
  // uses, so the two lists agree). Stable sort keeps source order on ties.
  const recentLeads = [...leads]
    .sort((a, b) => leadTime(b) - leadTime(a))
    .slice(0, 10);

  const stats = [
    { label: t("stat_total"), value: leads.length, color: "var(--text, #111)", sub: `+${leads.filter(l => { const d = new Date(l.date); const now = new Date(); return (now - d) < 7 * 86400000; }).length} ${t("week_suffix")}` },
    { label: t("stat_new"), value: leads.filter(l => l.status === statusRoles.new).length, color: "var(--info, #2563EB)", sub: t("stat_new_sub") },
    { label: t("stat_incontact"), value: leads.filter(l => inContactStatuses.includes(l.status)).length, color: "var(--warn, #D97706)", sub: t("stat_incontact_sub") },
    { label: t("stat_closed"), value: leads.filter(l => l.status === statusRoles.closed).length, color: "var(--ok, #16A34A)", sub: t("stat_closed_sub") },
  ];

  // Dark-theme flag for the recharts surfaces (their colors are SVG props, not CSS,
  // so they can't use var() — resolved to concrete values here). brandon only.
  const dark = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "brandon-dark";
  const chartGrid = dark ? "rgba(255,255,255,0.08)" : "#F0F0F0";
  const chartTick = dark ? "#8C867C" : "#AAA";

  // ── Blocks (defined once; the render order differs per client below) ──
  const dueBlock = hasFeature("followupCadence") ? (
    // Anchor for the KPI "Follow-ups due" tile to scroll to.
    <div id="due-today" style={{ scrollMarginTop: 72 }} key="due">
      <DueTodayCard items={dueList || []} onOpenLead={onOpenLead} onLogNoAnswer={onLogNoAnswer} onLogNoAnswerEmail={onLogNoAnswerEmail} onCompleteAction={onCompleteAction} />
    </div>
  ) : null;

  const statsBlock = (
    <div key="stats" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(140px, 1fr))", gap: 12, marginBottom: 20 }}>
      {stats.map(s => (
        <div key={s.label} style={{ background: "var(--surface, white)", borderRadius: "var(--radius-card, 16px)", padding: "20px 20px 16px", border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)" }}>
          <p style={{ fontSize: 11, color: "var(--text-faint, #999)", textTransform: "uppercase", letterSpacing: "0.5px", margin: "0 0 10px", fontWeight: 600 }}>{s.label}</p>
          <p style={{ fontSize: 36, fontWeight: 700, color: s.color, letterSpacing: "-2px", margin: "0 0 6px", lineHeight: 1 }}>{s.value}</p>
          <p style={{ fontSize: 11, color: "var(--text-ghost, #BBB)", margin: 0 }}>{s.sub}</p>
        </div>
      ))}
    </div>
  );

  const chartBlock = (
    <div key="chart" style={{ background: "var(--surface, white)", borderRadius: "var(--radius-card, 16px)", padding: "22px 24px", border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)", display: "flex", flexDirection: "column", height: 280, marginBottom: 20 }}>
      <div style={{ marginBottom: 20 }}>
        <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{t("chart_title")}</p>
        <p style={{ fontSize: 12, color: "var(--text-muted, #888)", margin: "3px 0 0" }}>{t("chart_sub")}</p>
      </div>
      <div style={{ flex: 1, minHeight: 0 }}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={chartData} margin={{ top: 4, right: 4, left: -20, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke={chartGrid} vertical={false} />
            <XAxis dataKey="day" tick={{ fontSize: 11, fill: chartTick }} tickLine={false} axisLine={false} interval={2} />
            <YAxis tick={{ fontSize: 11, fill: chartTick }} tickLine={false} axisLine={false} allowDecimals={false} />
            <Tooltip content={<CustomTooltip />} cursor={{ stroke: chartGrid, strokeWidth: 2 }} />
            <Line type="monotone" dataKey="leads" stroke={GOLD} strokeWidth={2.5} dot={{ fill: GOLD, r: 4, strokeWidth: 0 }} activeDot={{ r: 6, fill: GOLD, strokeWidth: 0 }} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </div>
  );

  const followUpsBlock = (hasFeature("followups") && !hasFeature("followupCadence") && followUps.length > 0) ? (
    <div key="followups" style={{ background: "var(--surface, white)", borderRadius: "var(--radius-card, 16px)", border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)", marginBottom: 20 }}>
      <div style={{ padding: "16px 20px 12px", borderBottom: "1px solid var(--border-soft, #F0F0F0)" }}>
        <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{t("fu_upcoming_title")}</p>
      </div>
      {followUps.map((f, i) => {
        const lead = f.leadId ? allLeads.find(l => String(l.id) === String(f.leadId)) : null;
        const when = new Date(f.start).toLocaleString(t("date_locale"), { timeZone: "Europe/Lisbon", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
        return (
          <div key={f.id || i} onClick={lead ? () => onOpenLead(lead) : undefined} style={{
            display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
            padding: "11px 20px", borderBottom: i < followUps.length - 1 ? "1px solid var(--border-soft, #F5F5F5)" : "none",
            cursor: lead ? "pointer" : "default",
          }}
            onMouseEnter={lead ? (e => e.currentTarget.style.background = "var(--surface-hover, #FAFAFA)") : undefined}
            onMouseLeave={lead ? (e => e.currentTarget.style.background = "transparent") : undefined}
          >
            <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text, #111)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.leadName || "—"}</span>
            <span style={{ fontSize: 12, color: "var(--text-muted, #888)", flexShrink: 0 }}>{when}</span>
          </div>
        );
      })}
    </div>
  ) : null;

  const calendarBlock = hasFeature("calendar") ? (
    <div key="calendar" style={{ marginBottom: 20 }}>
      <CalendarView refreshKey={calRefreshKey} onChanged={onCalendarChanged} extraEvents={calendarActionEvents} />
    </div>
  ) : null;

  // Recent leads. No overflow:hidden — it would clip the StatusDropdown menu on the
  // last rows. The card look is kept via border + borderRadius; edge rows round their
  // own corners.
  const recentBlock = (
    // marginBottom only in the brandon reorder (recent is followed by the secondary
    // panels there); in the default order recent is last, so omit it to stay identical.
    <div key="recent" style={{ background: "var(--surface, white)", borderRadius: "var(--radius-card, 16px)", border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)", marginBottom: hasFeature("followupCadence") ? 20 : undefined }}>
      <div style={{ padding: "16px 20px 12px", borderBottom: "1px solid var(--border-soft, #F0F0F0)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{t("recent_title")}</p>
        <button onClick={onViewAllLeads} style={{ fontSize: 12, color: GOLD, background: "none", border: "none", cursor: "pointer", fontWeight: 600 }}>{t("view_all")}</button>
      </div>
      {recentLeads.map((lead, i, arr) => (
        isMobile ? (
          <LeadRowMobile
            key={lead.id}
            lead={lead}
            onOpen={onOpenLead}
            onStatusChange={onStatusChange}
            nextAction={nextActionFor(lead)}
            style={{
              borderBottom: i < arr.length - 1 ? "1px solid var(--border-soft, #F5F5F5)" : "none",
              borderRadius: i === arr.length - 1 ? "0 0 var(--radius-card, 16px) var(--radius-card, 16px)" : 0,
            }}
          />
        ) : (
        <div key={lead.id} onClick={() => onOpenLead(lead)} style={{
          display: "flex", alignItems: "center", gap: 14, padding: "12px 20px",
          borderBottom: i < arr.length - 1 ? "1px solid var(--border-soft, #F5F5F5)" : "none", cursor: "pointer",
          borderRadius: i === arr.length - 1 ? "0 0 var(--radius-card, 16px) var(--radius-card, 16px)" : 0,
        }}
          onMouseEnter={e => e.currentTarget.style.background = "var(--surface-hover, #FAFAFA)"}
          onMouseLeave={e => e.currentTarget.style.background = "transparent"}
        >
          <Avatar name={lead.name} size={34} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6, minWidth: 0 }}>
              <span style={{ fontSize: 13, fontWeight: 600, color: "var(--text, #111)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{lead.name}</span>
              <ClassificationBadge value={lead.classification} />
              <DupBadge lead={lead} />
            </div>
            <LeadMeta lead={lead} />
          </div>
          {actionsView && (
            <div style={{ flexShrink: 0, width: 150 }}>
              <NextActionCell next={nextActionFor(lead)} maxWidth={150} />
            </div>
          )}
          <div onClick={e => e.stopPropagation()} style={{ flexShrink: 0 }}>
            <StatusDropdown status={lead.status} onChange={s => onStatusChange(lead, s)} />
          </div>
          <div onClick={e => e.stopPropagation()} style={{ flexShrink: 0 }}>
            <QuickActions lead={lead} />
          </div>
        </div>
        )
      ))}
    </div>
  );

  // ── brandon: KPI/action row first, then Today + lead list, secondary panels below.
  // Gated on followupCadence (brandon only) so swplaces renders the original order. ──
  if (hasFeature("followupCadence")) {
    const now = Date.now();
    const within = (l, days) => (now - new Date(l.date).getTime()) < days * 86400000;
    const isToday = (l) => { const d = new Date(l.date), n = new Date(); return d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate(); };
    const due = dueList || [];
    const overdue = due.filter(d => d.fu && d.fu.isOverdue);
    // 14-day series for each KPI's underlying lead-set (by creation day) — a real
    // trend from the loaded data, reusing the same DST-safe bucketer as the chart.
    const series = (subset) => buildChartData(subset).map((d) => d.leads);
    const newSet = leads.filter(l => l.status === statusRoles.new);
    const dueLeads = due.map(d => d.lead);
    const noAnsLeads = overdue.filter(d => d.lead && d.lead.status === NO_ANSWER_STATUS).map(d => d.lead);
    const aLeads = leads.filter(l => l.classification === "A");
    // Each tile deep-links the Leads tab to EXACTLY its segment (drill-down).
    const kpis = [
      { icon: "🧲", label: t("stat_new"), value: newSet.length, sub: `${leads.filter(isToday).length} ${t("today").toLowerCase()}`, tone: "default", data: series(newSet), query: { status: statusRoles.new } },
      { icon: "⏰", label: t("fu_due_today_title"), value: due.length, sub: `${overdue.length} ${t("fu_overdue_suffix")}`, tone: "accent", data: series(dueLeads), query: { cadence: "due" } },
      { icon: "📞", label: "No-answer", value: noAnsLeads.length, sub: t("fu_overdue_suffix"), tone: "danger", data: series(noAnsLeads), query: { cadence: "noanswer" } },
      { icon: "🔥", label: `${t("cls_A").split("—")[0].trim()} · ${t("week_suffix")}`, value: aLeads.filter(l => within(l, 7)).length, sub: t("stat_new_sub"), tone: "accent", data: series(aLeads), query: { classification: "A", period: "7d" } },
    ];
    const toneColor = (tone, v) => tone === "danger" ? (v > 0 ? "var(--danger, #DC2626)" : "var(--text-strong, #111)") : tone === "accent" ? "var(--accent, #111)" : "var(--text-strong, #111)";
    const sparkColor = (tone) => tone === "danger" ? (dark ? "#FF7382" : "#DC2626") : tone === "accent" ? GOLD : (dark ? "#8C867C" : "#9CA3AF");
    const openSeg = (q) => { if (onOpenLeads) onOpenLeads(q); };
    const kpiBlock = (
      <div key="kpi" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", gap: 12, marginBottom: 20 }}>
        {kpis.map((k) => {
          const clickable = !!onOpenLeads;
          const go = clickable ? () => openSeg(k.query) : undefined;
          return (
          <div key={k.label} className="b-glass" onClick={go} role={clickable ? "button" : undefined} tabIndex={clickable ? 0 : undefined}
            onKeyDown={clickable ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } } : undefined}
            style={{ background: "var(--surface, white)", borderRadius: "var(--radius-card, 16px)", padding: "16px 18px 15px", border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)", cursor: clickable ? "pointer" : "default", transition: "border-color .15s, background .15s" }}
            onMouseEnter={clickable ? (e) => { e.currentTarget.style.borderColor = "var(--border-strong, #DDD)"; e.currentTarget.style.background = "var(--surface-2, #FFF)"; } : undefined}
            onMouseLeave={clickable ? (e) => { e.currentTarget.style.borderColor = "var(--border, #EBEBEB)"; e.currentTarget.style.background = "var(--surface, white)"; } : undefined}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, margin: "0 0 12px" }}>
              <span aria-hidden style={{ width: 26, height: 26, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: 8, background: "var(--accent-tint, #F5F0E6)", fontSize: 13 }}>{k.icon}</span>
              <p style={{ fontSize: 10.5, color: "var(--text-muted, #999)", textTransform: "uppercase", letterSpacing: "0.5px", margin: 0, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{k.label}</p>
            </div>
            <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", gap: 10 }}>
              <div style={{ minWidth: 0 }}>
                <p style={{ fontSize: 34, fontWeight: 800, color: toneColor(k.tone, k.value), letterSpacing: "-1.5px", margin: "0 0 4px", lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{k.value}</p>
                <p style={{ fontSize: 11, color: "var(--text-faint, #BBB)", margin: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{k.sub}</p>
              </div>
              <div style={{ width: 84, height: 30, flexShrink: 0, opacity: 0.95 }} aria-hidden>
                <Sparkline values={k.data} color={sparkColor(k.tone)} width={84} height={30} />
              </div>
            </div>
          </div>
          );
        })}
      </div>
    );
    const chartsBlock = <DashboardCharts key="charts" leads={leads} chartData={chartData} />;

    // ── Home = work queue (agent mindset: act, not read) ──────────────────────
    const fuFor = (l) => (followupsView ? followupsView.get(String(l.id)) || null : null);
    const daysSince = (l, fu) => {
      const base = fu && fu.lastContacted != null ? fu.lastContacted : new Date(l.date).getTime();
      return base ? Math.floor((now - base) / DAY_MS) : null;
    };
    const isTerminal = (s) => s === statusRoles.closed || s === "Lost";

    // 1) Today's calls — one ordered queue: overdue follow-ups + due no-answer
    // retries (already in dueList, kept in its urgency order), then today/yesterday's
    // fresh new leads. Each row is reason-tagged.
    const inDue = new Set(due.map((d) => String(d.lead.id)));
    const queueRows = [];
    for (const d of due) {
      if (!d.lead) continue;
      const reason = d.lead.status === NO_ANSWER_STATUS ? "retry"
        : (d.fu && d.fu.reason === "classify") ? "classify"
        : (d.fu && d.fu.isOverdue) ? "overdue" : "due";
      queueRows.push({ lead: d.lead, reason, days: daysSince(d.lead, d.fu) });
    }
    newSet
      .filter((l) => !inDue.has(String(l.id)) && within(l, 2))
      .sort((a, b) => leadTime(b) - leadTime(a))
      .forEach((l) => queueRows.push({ lead: l, reason: "new", days: daysSince(l, fuFor(l)) }));

    // 2) Viewings this week — Viewing-booked leads with a next action dated this week.
    const weekEnd = now + 7 * DAY_MS;
    const viewings = leads
      .filter((l) => l.status === "Viewing booked")
      .map((l) => ({ lead: l, next: nextActionFor(l) }))
      .filter((x) => x.next && x.next.due_at && new Date(x.next.due_at).getTime() <= weekEnd)
      .sort((a, b) => new Date(a.next.due_at) - new Date(b.next.due_at));

    // 3) Stale hot leads — A/B with no contact in 7+ days (slim alert; top 3).
    const stale = leads
      .filter((l) => (l.classification === "A" || l.classification === "B") && !isTerminal(l.status))
      .map((l) => ({ lead: l, days: daysSince(l, fuFor(l)) }))
      .filter((x) => x.days != null && x.days > 7)
      .sort((a, b) => b.days - a.days);

    // 4) One-line ads summary (leads-only; links to the Ads report — no new fetch).
    const weekAgo = now - 7 * DAY_MS, twoWeeksAgo = now - 14 * DAY_MS;
    const leadsThisWeek = leads.filter((l) => { const tt = leadTime(l); return tt && tt >= weekAgo; }).length;
    const leadsPrevWeek = leads.filter((l) => { const tt = leadTime(l); return tt && tt < weekAgo && tt >= twoWeeksAgo; }).length;
    const wkDelta = leadsThisWeek - leadsPrevWeek;
    const deltaColor = wkDelta > 0 ? "var(--ok, #16A34A)" : wkDelta < 0 ? "var(--danger, #DC2626)" : "var(--text-muted, #888)";
    const adsStrip = (
      <div key="adsstrip" className="b-glass" onClick={onOpenAds} role={onOpenAds ? "button" : undefined} tabIndex={onOpenAds ? 0 : undefined}
        onKeyDown={onOpenAds ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onOpenAds(); } } : undefined}
        style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap", background: "var(--surface, white)", borderRadius: "var(--radius-card, 16px)", border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)", padding: "12px 16px", marginBottom: 20, cursor: onOpenAds ? "pointer" : "default" }}>
        <span aria-hidden style={{ width: 26, height: 26, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: 8, background: "var(--accent-tint, #F5F0E6)", fontSize: 13 }}>📊</span>
        <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text, #111)" }}>Ads</span>
        <span style={{ fontSize: 13, color: "var(--text-muted, #6B7280)" }}>
          <strong style={{ color: "var(--text, #111)", fontVariantNumeric: "tabular-nums" }}>{leadsThisWeek}</strong> leads this week
        </span>
        <span style={{ fontSize: 12, fontWeight: 600, color: deltaColor, fontVariantNumeric: "tabular-nums" }}>
          {wkDelta > 0 ? "▲" : wkDelta < 0 ? "▼" : "·"} {Math.abs(wkDelta)} vs last week ({leadsPrevWeek})
        </span>
        <span style={{ flex: 1 }} />
        {onOpenAds && <span style={{ fontSize: 12, fontWeight: 600, color: "var(--accent, #8A6D2F)", flexShrink: 0 }}>View report →</span>}
      </div>
    );

    const panelCard = { background: "var(--surface, white)", borderRadius: "var(--radius-card, 16px)", border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)", minWidth: 0 };
    const fmtViewing = (iso) => new Date(iso).toLocaleString(t("date_locale"), { timeZone: "Europe/Lisbon", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

    const staleAlert = stale.length > 0 ? (
      <div key="stale" className="b-glass" style={{ background: "var(--warn-bg, #FFFBEB)", border: "1px solid var(--warn-border, #FDE68A)", borderRadius: "var(--radius-card, 16px)", padding: "13px 15px" }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: stale.length ? 8 : 0 }}>
          <p style={{ fontSize: 13, fontWeight: 700, color: "var(--warn, #92400E)", margin: 0 }}>⚠️ {stale.length} hot lead{stale.length > 1 ? "s" : ""} gone cold</p>
          <span style={{ fontSize: 11, color: "var(--warn, #B45309)", opacity: 0.85, flexShrink: 0 }}>no contact 7+ days</span>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
          {stale.slice(0, 3).map(({ lead, days }) => (
            <div key={lead.id} onClick={() => onOpenLead(lead, stale.map((s) => s.lead))} style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", padding: "5px 6px", borderRadius: 7 }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-hover, rgba(255,255,255,0.4))")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}>
              <ClassificationBadge value={lead.classification} />
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13, fontWeight: 600, color: "var(--text, #111)" }}>{lead.name || "—"}</span>
              <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 600, color: "var(--danger, #B91C1C)", fontVariantNumeric: "tabular-nums" }}>{days}d</span>
            </div>
          ))}
        </div>
        {stale.length > 3 && (
          <button onClick={() => onOpenLeads && onOpenLeads({ classification: "A" })} style={{ marginTop: 6, marginLeft: 6, background: "none", border: "none", padding: "2px 0", cursor: "pointer", fontSize: 12, fontWeight: 600, color: "var(--warn, #8A6D2F)" }}>
            +{stale.length - 3} more →
          </button>
        )}
      </div>
    ) : null;

    const viewingsCard = (
      <div key="viewings" className="b-glass" style={panelCard}>
        <div style={{ padding: "15px 16px 8px", display: "flex", alignItems: "center", gap: 9 }}>
          <span aria-hidden style={{ width: 26, height: 26, flexShrink: 0, display: "inline-flex", alignItems: "center", justifyContent: "center", borderRadius: 8, background: "var(--violet-bg, #F5F3FF)", fontSize: 13 }}>🏠</span>
          <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>Viewings this week</p>
        </div>
        <div style={{ padding: "0 12px 12px" }}>
          {viewings.length === 0 ? (
            <div style={{ padding: "14px 6px", color: "var(--text-faint, #9CA3AF)", fontSize: 13 }}>No viewings booked this week.</div>
          ) : viewings.map(({ lead, next }) => (
            <div key={lead.id} onClick={() => onOpenLead(lead, viewings.map((v) => v.lead))} style={{ display: "flex", alignItems: "center", gap: 9, cursor: "pointer", padding: "9px 6px", borderRadius: 8 }}
              onMouseEnter={(e) => (e.currentTarget.style.background = "var(--surface-hover, #FAFAFA)")}
              onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}>
              <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 13, fontWeight: 600, color: "var(--text, #111)" }}>{lead.name || "—"}</span>
              <ClassificationBadge value={lead.classification} />
              <span style={{ flexShrink: 0, fontSize: 12, fontWeight: 600, color: "var(--violet, #6D28D9)" }}>{fmtViewing(next.due_at)}</span>
            </div>
          ))}
        </div>
      </div>
    );

    return (
      <>
        {kpiBlock}
        {adsStrip}
        <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "minmax(0, 1.7fr) minmax(0, 1fr)", gap: 16, marginBottom: 20, alignItems: "start" }}>
          <TodaysCalls rows={queueRows} onOpenLead={onOpenLead} onShowAll={() => onOpenLeads && onOpenLeads({ cadence: "due" })} />
          <div style={{ display: "flex", flexDirection: "column", gap: 16, minWidth: 0 }}>
            {staleAlert}
            {viewingsCard}
          </div>
        </div>
        {chartsBlock}
        {recentBlock}
        {calendarBlock}
      </>
    );
  }

  // ── Default (swplaces and any non-cadence client): original order, unchanged. ──
  return (
    <>
      {dueBlock}
      {statsBlock}
      {chartBlock}
      {followUpsBlock}
      {calendarBlock}
      {recentBlock}
    </>
  );
}

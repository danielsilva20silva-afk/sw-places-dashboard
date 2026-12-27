import { AreaChart, Area, PieChart, Pie, Cell, BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from "recharts";
import { GOLD, STATUS_CONFIG, CLASSIFICATION_CONFIG } from "../constants";
import CustomTooltip from "./CustomTooltip";

// Brandon-only charts row (rendered only under the followupCadence branch, so the
// English labels here never reach swplaces). Everything is derived from the leads
// already loaded — no new fetch. Three glass cards: leads/day area, A/B/C donut,
// status funnel (horizontal bars).

const CARD = {
  background: "var(--surface, white)", borderRadius: "var(--radius-card, 16px)",
  border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)",
  padding: "18px 20px 14px", display: "flex", flexDirection: "column", minWidth: 0,
};
const TITLE = { fontSize: 13, fontWeight: 700, color: "var(--text, #111)", margin: 0 };
const SUB = { fontSize: 11, color: "var(--text-muted, #888)", margin: "2px 0 0", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 600 };

// Funnel stages (current-status counts). Lost is a drop-off, not a stage → omitted.
const FUNNEL = [
  { label: "New", statuses: ["New"] },
  { label: "Contacted", statuses: ["Contacted — no answer", "Contacted — answered"] },
  { label: "Qualifying", statuses: ["Contacted — qualifying"] },
  { label: "Viewing", statuses: ["Viewing booked"] },
  { label: "Closed", statuses: ["Closed"] },
];

export default function DashboardCharts({ leads = [], chartData = [] }) {
  const dark = typeof document !== "undefined" && document.documentElement.getAttribute("data-theme") === "brandon-dark";
  const gridC = dark ? "rgba(255,255,255,0.08)" : "#F0F0F0";
  const tickC = dark ? "#8C867C" : "#AAA";
  const trackC = dark ? "rgba(255,255,255,0.06)" : "#F3F3F1";

  // A/B/C donut (+ unclassified).
  const clsCounts = { A: 0, B: 0, C: 0, "—": 0 };
  for (const l of leads) {
    const c = (l.classification || "").toUpperCase();
    if (c === "A" || c === "B" || c === "C") clsCounts[c]++; else clsCounts["—"]++;
  }
  const donut = [
    { key: "A", label: "A · Hot", value: clsCounts.A, color: CLASSIFICATION_CONFIG.A.dot },
    { key: "B", label: "B · Warm", value: clsCounts.B, color: CLASSIFICATION_CONFIG.B.dot },
    { key: "C", label: "C · Cold", value: clsCounts.C, color: CLASSIFICATION_CONFIG.C.dot },
    { key: "—", label: "Unclassified", value: clsCounts["—"], color: dark ? "#4A4740" : "#D4D0C8" },
  ].filter((d) => d.value > 0);
  const donutTotal = leads.length;

  // Status funnel.
  const funnel = FUNNEL.map((f) => ({
    label: f.label,
    value: leads.filter((l) => f.statuses.includes(l.status)).length,
    color: (STATUS_CONFIG[f.statuses[0]] || {}).dot || GOLD,
  }));
  const funnelMax = Math.max(...funnel.map((f) => f.value), 1);
  // The busiest stage is highlighted (full-strength bar + a value tag); the rest
  // sit back a touch so the eye lands on where the pipeline is thickest.
  const funnelTop = funnel.reduce((best, f, i, arr) => (f.value > arr[best].value ? i : best), 0);

  return (
    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(270px, 1fr))", gap: 12, marginBottom: 20 }}>
      {/* Leads per day */}
      <div className="b-glass" style={{ ...CARD, height: 240 }}>
        <p style={TITLE}>Leads per day</p>
        <p style={SUB}>Last 14 days</p>
        <div style={{ flex: 1, minHeight: 0, marginTop: 10 }}>
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={chartData} margin={{ top: 4, right: 4, left: -22, bottom: 0 }}>
              <defs>
                <linearGradient id="dcLeads" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={GOLD} stopOpacity={0.35} />
                  <stop offset="100%" stopColor={GOLD} stopOpacity={0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke={gridC} vertical={false} />
              <XAxis dataKey="day" tick={{ fontSize: 10, fill: tickC }} tickLine={false} axisLine={false} interval={2} />
              <YAxis tick={{ fontSize: 10, fill: tickC }} tickLine={false} axisLine={false} allowDecimals={false} width={28} />
              <Tooltip content={<CustomTooltip />} cursor={{ stroke: gridC, strokeWidth: 2 }} />
              <Area type="monotone" dataKey="leads" stroke={GOLD} strokeWidth={2.5} fill="url(#dcLeads)" dot={false} activeDot={{ r: 5, fill: GOLD, strokeWidth: 0 }} />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Classification donut */}
      <div className="b-glass" style={{ ...CARD, height: 240 }}>
        <p style={TITLE}>By classification</p>
        <p style={SUB}>A / B / C mix</p>
        <div style={{ flex: 1, minHeight: 0, display: "flex", alignItems: "center", gap: 8, marginTop: 6 }}>
          <div style={{ position: "relative", width: 120, height: 120, flexShrink: 0 }}>
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie data={donut} dataKey="value" nameKey="label" cx="50%" cy="50%" innerRadius={38} outerRadius={56} paddingAngle={2} cornerRadius={5} stroke="none">
                  {donut.map((d) => <Cell key={d.key} fill={d.color} />)}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
            <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", pointerEvents: "none" }}>
              <span style={{ fontSize: 22, fontWeight: 800, color: "var(--text-strong, #111)", lineHeight: 1, fontVariantNumeric: "tabular-nums" }}>{donutTotal}</span>
              <span style={{ fontSize: 9, color: "var(--text-faint, #AAA)", textTransform: "uppercase", letterSpacing: "0.5px" }}>leads</span>
            </div>
          </div>
          <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 6 }}>
            {donut.map((d) => (
              <div key={d.key} style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12 }}>
                <span style={{ width: 9, height: 9, borderRadius: 3, background: d.color, flexShrink: 0 }} />
                <span style={{ color: "var(--text-muted, #666)", flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{d.label}</span>
                <span style={{ color: "var(--text, #111)", fontWeight: 700, fontVariantNumeric: "tabular-nums" }}>{d.value}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Status funnel */}
      <div className="b-glass" style={{ ...CARD, height: 240 }}>
        <p style={TITLE}>Pipeline</p>
        <p style={SUB}>Leads by stage</p>
        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", justifyContent: "center", gap: 10, marginTop: 6 }}>
          {funnel.map((f, i) => {
            const top = i === funnelTop && f.value > 0;
            return (
            <div key={f.label} style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ width: 66, flexShrink: 0, fontSize: 11, color: top ? "var(--text, #111)" : "var(--text-muted, #888)", fontWeight: top ? 700 : 400, textAlign: "right", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{f.label}</span>
              <div style={{ flex: 1, height: 18, background: trackC, borderRadius: 999, overflow: "hidden", position: "relative" }}>
                <div style={{ width: `${Math.max((f.value / funnelMax) * 100, f.value > 0 ? 6 : 0)}%`, height: "100%", background: f.color, borderRadius: 999, opacity: top ? 1 : 0.78, transition: "width .3s" }} />
              </div>
              {top ? (
                <span style={{ flexShrink: 0, fontSize: 11, fontWeight: 800, color: "var(--text-strong, #111)", background: "var(--surface-3, #ECECEC)", borderRadius: 999, padding: "1px 8px", fontVariantNumeric: "tabular-nums" }}>{f.value}</span>
              ) : (
                <span style={{ width: 22, flexShrink: 0, fontSize: 12, fontWeight: 700, color: "var(--text, #111)", textAlign: "right", fontVariantNumeric: "tabular-nums" }}>{f.value}</span>
              )}
            </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// Tiny dependency-free SVG sparkline (area + line) for the KPI tiles. Pure
// presentational; `values` is a short numeric series (e.g. the last 14 days).
// Colors are passed in (the KPI tile picks tone), so no theme coupling here.
export default function Sparkline({ values = [], color = "#C9A96E", width = 150, height = 30, strokeWidth = 1.75 }) {
  const n = values.length;
  if (!n) return null;
  const max = Math.max(...values, 1);
  const min = Math.min(...values, 0);
  const span = max - min || 1;
  const pad = strokeWidth; // keep the stroke inside the box
  const innerH = height - pad * 2;
  const x = (i) => (n === 1 ? width / 2 : (i / (n - 1)) * width);
  const y = (v) => pad + innerH - ((v - min) / span) * innerH;
  const line = values.map((v, i) => `${i === 0 ? "M" : "L"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const area = `${line} L${width},${height} L0,${height} Z`;
  const gid = `spark-${Math.round(x(0))}-${color.replace(/[^a-z0-9]/gi, "")}`;
  const lastX = x(n - 1), lastY = y(values[n - 1]);
  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden style={{ display: "block", width: "100%", height, overflow: "visible" }}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity="0.28" />
          <stop offset="100%" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill={`url(#${gid})`} stroke="none" />
      <path d={line} fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={lastX} cy={lastY} r={strokeWidth + 0.6} fill={color} />
    </svg>
  );
}

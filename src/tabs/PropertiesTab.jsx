import { useState, useEffect, useMemo, useCallback } from "react";
import * as api from "../api";
import { AREA_BANDS, BUDGET_BANDS } from "../../api/_adapters/emailSegments";
import { formatEuro } from "../../api/_adapters/listings";
import { selectChevron } from "../selectStyle";
import LoadingBar from "../components/LoadingBar";

// Brandon-only "Properties" page: live Blue Sky Villas listings from the external
// read-only Neon DB (api/brandon-store.js?resource=properties). Grid of listing
// cards with search + area/price/visibility filters. Glass style, theme-aware via
// theme.css tokens. Never rendered for swplaces (propertiesEnabled absent).

const card = {
  background: "var(--surface-2, #fff)",
  border: "1px solid var(--border, #E8E4DC)",
  borderRadius: 16,
  boxShadow: "var(--shadow-card, 0 1px 3px rgba(0,0,0,0.05))",
};
const muted = "var(--text-muted, #6B6B6B)";
const faint = "var(--text-faint, #AEAEAE)";
const inputStyle = {
  boxSizing: "border-box", border: "1px solid var(--border, #E0DCD2)", borderRadius: 10,
  padding: "9px 12px", fontSize: 13, outline: "none", color: "var(--text, #111)",
  background: "var(--surface-2, #fff)", fontFamily: "inherit",
};

const BANDS = BUDGET_BANDS.filter((b) => b.key !== "unknown");

function priceLabel(l) {
  if (l.priceOnRequest) return "Price on request";
  if (l.price == null) return "—";
  return formatEuro(l.price);
}

function StatusBadge({ l }) {
  // Private (on the site but off the public index) gets the clearest badge; exclusive and
  // under-offer are secondary context badges. Every card has a live page now.
  const badges = [];
  if (!l.isPublic) badges.push({ label: "Private", bg: "var(--surface-inset, #EEE)", fg: muted, bd: "var(--border, #E0DCD2)" });
  else if (l.status === "under_offer") badges.push({ label: "Under offer", bg: "#FFFBEB", fg: "#92400E", bd: "#FDE68A" });
  if (l.exclusive) badges.push({ label: "Exclusive", bg: "var(--accent-tint, #F3EEE2)", fg: "var(--accent, #8A6D2F)", bd: "var(--accent-tint-strong, #EADFC2)" });
  if (!badges.length) return null;
  return (
    <div style={{ position: "absolute", top: 10, left: 10, display: "flex", gap: 6, flexWrap: "wrap" }}>
      {badges.map((b) => (
        <span key={b.label} style={{ fontSize: 10.5, fontWeight: 700, color: b.fg, background: b.bg, border: `1px solid ${b.bd}`, borderRadius: 20, padding: "3px 9px", backdropFilter: "blur(4px)" }}>{b.label}</span>
      ))}
    </div>
  );
}

function PropertyCard({ l }) {
  const specs = [l.type, l.bedrooms != null ? `${l.bedrooms} bed` : null, l.bathrooms != null ? `${l.bathrooms} bath` : null].filter(Boolean).join(" · ");
  return (
    <div style={{ ...card, overflow: "hidden", display: "flex", flexDirection: "column" }}>
      <div style={{ position: "relative", aspectRatio: "4 / 3", overflow: "hidden", background: "linear-gradient(135deg, var(--surface-inset, #EFEBE3), var(--surface-3, #E4DECF))" }}>
        {/* Placeholder base — always present, so a missing/404 cover photo never
            changes the card height (the image sits on top and hides itself on error). */}
        <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", textAlign: "center", color: faint }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, letterSpacing: "0.5px", color: "var(--accent, #8A6D2F)" }}>{l.code || "BSV"}</div>
            <div style={{ fontSize: 10.5, marginTop: 2 }}>no photo yet</div>
          </div>
        </div>
        {l.coverPhoto && (
          <img src={l.coverPhoto} alt={l.title} loading="lazy"
            onError={(e) => { e.currentTarget.style.display = "none"; }}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
        )}
        <StatusBadge l={l} />
      </div>
      <div style={{ padding: "13px 15px", display: "flex", flexDirection: "column", gap: 4, flex: 1 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", gap: 8 }}>
          <span style={{ fontSize: 14, fontWeight: 650, color: "var(--text, #111)", minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.title}</span>
        </div>
        <div style={{ fontSize: 14, fontWeight: 700, color: "var(--accent, #8A6D2F)" }}>{priceLabel(l)}</div>
        <div style={{ fontSize: 12, color: muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.zona || "Area unknown"}</div>
        {specs && <div style={{ fontSize: 11.5, color: faint }}>{specs}</div>}
        {l.siteUrl ? (
          <a href={l.siteUrl} target="_blank" rel="noopener noreferrer" style={{ marginTop: "auto", paddingTop: 8, fontSize: 12, fontWeight: 600, color: "var(--accent, #8A6D2F)", textDecoration: "none" }}>View on site →</a>
        ) : (
          <span style={{ marginTop: "auto", paddingTop: 8, fontSize: 11.5, color: faint, fontStyle: "italic" }}>Not on site yet</span>
        )}
      </div>
    </div>
  );
}

export default function PropertiesTab() {
  const [data, setData] = useState([]);
  const [loading, setLoading] = useState(true);
  const [everLoaded, setEverLoaded] = useState(false); // full loader on first load, mini on refetch
  const [unavailable, setUnavailable] = useState(false);
  const [search, setSearch] = useState("");
  const [area, setArea] = useState("all");
  const [band, setBand] = useState("all");
  const [visibility, setVisibility] = useState("all"); // all | public | private

  const load = useCallback(async () => {
    setLoading(true);
    const res = await api.getProperties();
    setData(res.properties || []);
    setUnavailable(!!res.unavailable);
    setLoading(false);
    setEverLoaded(true);
  }, []);
  useEffect(() => { load(); }, [load]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.filter((l) => {
      if (area !== "all" && l.area !== area) return false;
      if (band !== "all" && l.budgetBand !== band) return false;
      if (visibility === "public" && !l.isPublic) return false;
      if (visibility === "private" && l.isPublic) return false;
      if (q) {
        const hay = `${l.title} ${l.code || ""} ${l.zona || ""} ${l.type || ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, search, area, band, visibility]);

  const publicCount = useMemo(() => data.filter((l) => l.isPublic).length, [data]);
  const privateCount = data.length - publicCount;

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 12, alignItems: "center", justifyContent: "space-between", marginBottom: 18 }}>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>Properties</h1>
          <p style={{ fontSize: 13, color: muted, margin: "3px 0 0" }}>{data.length ? `${data.length} on the website · ${publicCount} public · ${privateCount} private` : "Live listings from Blue Sky Villas."}</p>
        </div>
      </div>

      {unavailable && (
        <div style={{ ...card, padding: "12px 16px", marginBottom: 16, fontSize: 13, color: muted }}>
          Couldn't reach the listings database. Properties will appear here once the connection is restored.
        </div>
      )}

      {/* Search + filters */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 18 }}>
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, code, area…" style={{ ...inputStyle, flex: "1 1 220px", minWidth: 0 }} />
        <select value={area} onChange={(e) => setArea(e.target.value)} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
          <option value="all">All areas</option>
          {AREA_BANDS.map((a) => <option key={a.key} value={a.key}>{a.label}</option>)}
        </select>
        <select value={band} onChange={(e) => setBand(e.target.value)} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
          <option value="all">Any price</option>
          {BANDS.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
        </select>
        <select value={visibility} onChange={(e) => setVisibility(e.target.value)} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
          <option value="all">All</option>
          <option value="public">Public</option>
          <option value="private">Private</option>
        </select>
      </div>

      <LoadingBar loading={loading} variant={everLoaded ? "mini" : "full"} label="Loading properties…">
        {!loading && (filtered.length === 0 ? (
          <div style={{ ...card, padding: "40px 24px", textAlign: "center", color: muted, fontSize: 14 }}>
            {data.length === 0 ? "No listings available." : "No properties match these filters."}
          </div>
        ) : (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(220px, 1fr))", gap: 14 }}>
            {filtered.map((l) => <PropertyCard key={l.id} l={l} />)}
          </div>
        ))}
      </LoadingBar>
    </div>
  );
}

import { useState, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import { GOLD } from "../constants";
import * as api from "../api";
import { selectChevron } from "../selectStyle";
import { newsletterFooter } from "../../api/_adapters/newsletterList";
import { estimateDripDays } from "../../api/_adapters/emailBudget";

// Website-newsletter language options (All + the four the BSV list uses).
const LANG_OPTIONS = [["", "All languages"], ["en", "EN"], ["pt", "PT"], ["fr", "FR"], ["de", "DE"]];

// Map a backend failure reason → a short English message for the composer.
function newsletterErrorMessage(reason) {
  switch (reason) {
    case "not-configured": return "The newsletter list isn't configured yet.";
    case "nao-autorizado": return "Not authorized to read the newsletter list.";
    case "sem-base": return "The newsletter database is unavailable.";
    case "base-indisponivel": return "The newsletter service is temporarily unavailable.";
    case "network": return "Couldn't reach the newsletter list.";
    default: return "The newsletter list is unavailable right now.";
  }
}

// New-campaign flow for the brandon Emails tab: pick a segment (live recipient
// count), compose (subject + intro + 3–5 property cards), preview the real email
// HTML, then Send test or Send to segment (with a confirm step). Glass style,
// theme-aware. The actual send is a user action (button) — never automatic.

const muted = "var(--text-muted, #6B6B6B)";
const faint = "var(--text-faint, #AEAEAE)";
const inputStyle = {
  width: "100%", boxSizing: "border-box", border: "1px solid var(--border, #E0DCD2)",
  borderRadius: 10, padding: "9px 12px", fontSize: 13, outline: "none",
  color: "var(--text, #111)", background: "var(--surface-2, #fff)", fontFamily: "inherit",
};
const labelStyle = { fontSize: 10.5, fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.5px", color: faint, margin: "0 0 6px", display: "block" };

const emptyProp = () => ({ photo: "", title: "", price: "", location: "", link: "" });

export default function CampaignModal({
  leads, suppressed, initialSegmentKey, segments, customSegments = [],
  listings = [], autoMatchListings, listingToCampaignProperty, dailyBudget = 80,
  onClose, onSent, recipientsForSegment, renderCampaignEmail,
}) {
  const [segmentKey, setSegmentKey] = useState(initialSegmentKey || "list:all");
  const [audience, setAudience] = useState("segment"); // "segment" | "newsletter"
  const [lang, setLang] = useState(""); // newsletter language filter; "" = all
  // Newsletter audience count — fetched live when the source is picked, never cached.
  const [newsletter, setNewsletter] = useState({ loaded: false, loading: false, total: 0, byLanguage: { en: 0, pt: 0, fr: 0, de: 0 }, unavailable: false, reason: null });
  const [subject, setSubject] = useState("");
  const [intro, setIntro] = useState("");
  const [properties, setProperties] = useState([emptyProp(), emptyProp(), emptyProp()]);
  const [showPreview, setShowPreview] = useState(false);
  const [testEmail, setTestEmail] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null); // { kind:'ok'|'err', text }
  const [picker, setPicker] = useState(false); // "Add from listings" panel open
  const [pickerQ, setPickerQ] = useState("");
  const [pickNote, setPickNote] = useState(null); // small inline note for the picker area
  const [includeUnderOffer, setIncludeUnderOffer] = useState(false); // per-campaign; auto-match opt-in for under-offer public listings

  const isNewsletter = audience === "newsletter";

  // Fetch the newsletter count live the first time the source is picked (and on retry,
  // which resets `loaded`). Nothing is cached across composer sessions.
  useEffect(() => {
    if (!isNewsletter || newsletter.loaded || newsletter.loading) return;
    let alive = true;
    setNewsletter((n) => ({ ...n, loading: true }));
    api.getNewsletterAudience().then((data) => {
      if (!alive) return;
      setNewsletter({ loaded: true, loading: false, total: data.total, byLanguage: data.byLanguage, unavailable: data.unavailable, reason: data.reason });
    });
    return () => { alive = false; };
  }, [isNewsletter, newsletter.loaded, newsletter.loading]);
  const retryNewsletter = () => setNewsletter((n) => ({ ...n, loaded: false, unavailable: false, reason: null }));

  const segmentCount = useMemo(
    () => recipientsForSegment(leads, suppressed, segmentKey, customSegments).length,
    [leads, suppressed, segmentKey, recipientsForSegment, customSegments]
  );
  const segName = segments.find((s) => s.key === segmentKey)?.name || segmentKey;
  // Newsletter recipient count: the chosen language's bucket, or the total for "all".
  const newsletterCount = lang ? (newsletter.byLanguage[lang] || 0) : newsletter.total;

  // The active audience's count + name, used everywhere below (count pill, Send, confirm).
  const recipientCount = isNewsletter ? newsletterCount : segmentCount;
  const audienceName = isNewsletter
    ? `Website newsletter (BSV)${lang ? ` · ${lang.toUpperCase()}` : " · all languages"}`
    : segName;
  // Newsletter is sendable only once we have a live, non-error count with recipients.
  const newsletterReady = isNewsletter && newsletter.loaded && !newsletter.loading && !newsletter.unavailable;

  // The segment object used for auto-matching: newsletter has no segment, so pass a
  // neutral key (matches newest public listings, exactly like a broad segment). For a
  // custom segment pass its full object (conditions) so the matcher reads its band/area.
  const segmentObj = useMemo(
    () => {
      if (isNewsletter) return { key: "newsletter" };
      return (segmentKey.startsWith("custom:") ? customSegments.find((s) => s.key === segmentKey) : null) || { key: segmentKey };
    },
    [isNewsletter, segmentKey, customSegments]
  );
  const listingsOn = typeof autoMatchListings === "function" && typeof listingToCampaignProperty === "function";
  const pickerList = useMemo(() => {
    const q = pickerQ.trim().toLowerCase();
    if (!q) return listings;
    return listings.filter((l) => `${l.title} ${l.code || ""} ${l.zona || ""}`.toLowerCase().includes(q));
  }, [listings, pickerQ]);

  // Drop the leading blank property cards once real content arrives from listings.
  const withoutBlanks = (ps) => ps.filter((p) => p.title || p.photo || p.price || p.link || p.location);
  const addListing = (l) => {
    setPickNote(null);
    setProperties((ps) => {
      const base = withoutBlanks(ps);
      if (base.length >= 5) { setPickNote("Up to 5 properties per campaign."); return ps; }
      return [...base, listingToCampaignProperty(l)];
    });
  };
  const autoMatch = () => {
    const matched = autoMatchListings(listings, segmentObj, { limit: 5, includeUnderOffer });
    if (!matched.length) { setPickNote(`No public listings match “${audienceName}”. Add some manually below.`); setPicker(true); return; }
    setProperties(matched.map(listingToCampaignProperty));
    setPickNote(`Added ${matched.length} listing${matched.length === 1 ? "" : "s"} matching “${audienceName}”. Remove or reorder below.`);
  };

  const cleanProps = properties.filter((p) => p.title || p.photo || p.price || p.link);
  // Preview reflects the real footer: newsletter → localized by the chosen language
  // ("all" falls back to EN); lead segment → the template's default wording.
  const previewHtml = useMemo(
    () => renderCampaignEmail({ subject, intro, properties: cleanProps, unsubscribeUrl: "#preview", ...(isNewsletter ? newsletterFooter(lang) : {}) }).html,
    [subject, intro, cleanProps, renderCampaignEmail, isNewsletter, lang]
  );

  const setProp = (i, key, val) => setProperties((ps) => ps.map((p, j) => (j === i ? { ...p, [key]: val } : p)));
  const addProp = () => setProperties((ps) => (ps.length >= 5 ? ps : [...ps, emptyProp()]));
  const removeProp = (i) => setProperties((ps) => ps.filter((_, j) => j !== i));
  const moveProp = (i, dir) => setProperties((ps) => {
    const j = i + dir;
    if (j < 0 || j >= ps.length) return ps;
    const next = ps.slice();
    [next[i], next[j]] = [next[j], next[i]];
    return next;
  });

  const canSend = subject.trim().length > 0;
  // Send to the audience is blocked with no subject, while busy, with no recipients, or —
  // for the newsletter — until we have a live, non-error count.
  const sendDisabled = !canSend || busy || recipientCount === 0 || (isNewsletter && !newsletterReady);

  const doSend = async ({ test }) => {
    setBusy(true);
    setNote(null);
    try {
      const res = await api.sendEmailCampaign({
        test, testEmail: test ? testEmail.trim() : undefined,
        // Audience: newsletter (BSV website list + language filter) or a lead segment.
        ...(isNewsletter ? { audience: "newsletter", lang } : { segmentKey }),
        subject: subject.trim(), intro, properties: cleanProps,
      });
      if (test) {
        setNote({ kind: "ok", text: res.simulated ? `Test prepared (no email key configured — logged on the server).` : `Test sent (${res.sent}).` });
      } else if (res.queued != null) {
        // Lead-segment campaigns are queued and drip-fed (not blasted).
        setNote({ kind: "ok", text: `Queued ${res.queued} — sending ~${res.perDay}/day.` });
        setConfirm(false);
        setTimeout(() => onSent?.(res), 900);
      } else {
        // Newsletter sends go out immediately.
        setNote({ kind: "ok", text: res.simulated ? `Prepared ${res.recipientCount} email(s) — simulated (no email key configured).` : `Sent to ${res.sent} of ${res.recipientCount}.` });
        setConfirm(false);
        setTimeout(() => onSent?.(res), 900);
      }
    } catch (e) {
      setNote({ kind: "err", text: e.message || "Send failed." });
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div onClick={onClose} style={overlay}>
      <div onClick={(e) => e.stopPropagation()} style={sheet}>
        {/* Header */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "18px 22px", borderBottom: "1px solid var(--border-soft, #EFEBE3)" }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>New campaign</h2>
          <button onClick={onClose} aria-label="Close" style={{ border: "none", background: "transparent", cursor: "pointer", fontSize: 20, color: muted, lineHeight: 1 }}>×</button>
        </div>

        <div style={{ display: "flex", minHeight: 0, flex: 1 }}>
          {/* Compose */}
          <div style={{ flex: "1 1 50%", overflowY: "auto", padding: "20px 22px", display: "flex", flexDirection: "column", gap: 18 }}>
            <div>
              <label style={labelStyle}>Audience</label>
              {/* Source switch: lead segments vs the BSV website newsletter list. */}
              <div style={{ display: "flex", gap: 6, background: "var(--surface-inset, #F2EFE9)", padding: 4, borderRadius: 10, marginBottom: 10 }}>
                {[["segment", "Lead segment"], ["newsletter", "Website newsletter (BSV)"]].map(([key, label]) => (
                  <button key={key} onClick={() => setAudience(key)} style={{
                    flex: 1, border: "none", cursor: "pointer", borderRadius: 7, padding: "7px 10px", fontSize: 12, fontWeight: 600,
                    background: audience === key ? "var(--surface-2, #fff)" : "transparent",
                    color: audience === key ? "var(--text, #111)" : muted,
                    boxShadow: audience === key ? "var(--shadow-card, 0 1px 3px rgba(0,0,0,0.08))" : "none",
                  }}>{label}</button>
                ))}
              </div>

              {!isNewsletter ? (
                <>
                  <select value={segmentKey} onChange={(e) => setSegmentKey(e.target.value)} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
                    {segments.map((s) => <option key={s.key} value={s.key}>{s.name} ({s.emailable})</option>)}
                  </select>
                  <p style={{ fontSize: 12, color: muted, margin: "7px 0 0" }}>
                    <strong style={{ color: "var(--text, #111)" }}>{recipientCount}</strong> emailable recipient{recipientCount === 1 ? "" : "s"} in “{segName}”.
                  </p>
                </>
              ) : (
                <>
                  <select value={lang} onChange={(e) => setLang(e.target.value)} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
                    {LANG_OPTIONS.map(([val, label]) => <option key={val || "all"} value={val}>{label}</option>)}
                  </select>
                  <div style={{ fontSize: 12, color: muted, margin: "7px 0 0" }}>
                    {newsletter.loading ? (
                      <span>Checking the newsletter list…</span>
                    ) : newsletter.unavailable ? (
                      <span style={{ color: "var(--danger, #B91C1C)" }}>
                        {newsletterErrorMessage(newsletter.reason)}{" "}
                        <button onClick={retryNewsletter} style={{ border: "none", background: "transparent", color: "var(--accent, #8A6D2F)", cursor: "pointer", fontSize: 12, fontWeight: 600, padding: 0 }}>Retry</button>
                      </span>
                    ) : (
                      <span><strong style={{ color: "var(--text, #111)" }}>{recipientCount}</strong> subscriber{recipientCount === 1 ? "" : "s"} {lang ? `in ${lang.toUpperCase()}` : "across all languages"}. Each keeps their website unsubscribe link.</span>
                    )}
                  </div>
                </>
              )}
            </div>

            <div>
              <label style={labelStyle}>Subject</label>
              <input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="e.g. Three new Quinta do Lago villas this week" style={inputStyle} />
            </div>

            <div>
              <label style={labelStyle}>Intro note from Brandon</label>
              <textarea value={intro} onChange={(e) => setIntro(e.target.value)} rows={4} placeholder="A short personal note to open the email…" style={{ ...inputStyle, resize: "vertical", lineHeight: 1.6 }} />
            </div>

            <div>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6, gap: 8, flexWrap: "wrap" }}>
                <label style={{ ...labelStyle, margin: 0 }}>Properties ({cleanProps.length})</label>
                <div style={{ display: "flex", gap: 12, alignItems: "center", flexWrap: "wrap" }}>
                  {listingsOn && <button onClick={autoMatch} style={{ border: "none", background: "transparent", color: "var(--accent, #8A6D2F)", cursor: "pointer", fontSize: 12, fontWeight: 600, padding: 0 }}>{isNewsletter ? "Auto-match listings" : "Auto-match for segment"}</button>}
                  {listingsOn && (
                    <label title="Let auto-match also pick public listings that are under offer" style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11.5, fontWeight: 600, color: "var(--text-muted, #6B6B6B)", cursor: "pointer", userSelect: "none" }}>
                      <input type="checkbox" checked={includeUnderOffer} onChange={(e) => setIncludeUnderOffer(e.target.checked)} style={{ cursor: "pointer", accentColor: "var(--accent, #8A6D2F)", margin: 0 }} />
                      Include under-offer listings
                    </label>
                  )}
                  {listingsOn && <button onClick={() => { setPicker((v) => !v); setPickNote(null); }} style={{ border: "none", background: "transparent", color: "var(--accent, #8A6D2F)", cursor: "pointer", fontSize: 12, fontWeight: 600, padding: 0 }}>{picker ? "Close listings" : "Add from listings"}</button>}
                  <button onClick={addProp} disabled={properties.length >= 5} style={{ border: "none", background: "transparent", color: properties.length >= 5 ? faint : "var(--text-muted, #6B6B6B)", cursor: properties.length >= 5 ? "default" : "pointer", fontSize: 12, fontWeight: 600, padding: 0 }}>+ Manual</button>
                </div>
              </div>

              {pickNote && <div style={{ fontSize: 12, color: muted, margin: "0 0 8px" }}>{pickNote}</div>}

              {/* Add-from-listings picker (DB-sourced) */}
              {picker && listingsOn && (
                <div style={{ border: "1px solid var(--border, #E0DCD2)", borderRadius: 12, marginBottom: 12, overflow: "hidden", background: "var(--surface-2, #fff)" }}>
                  <div style={{ padding: 10, borderBottom: "1px solid var(--border-soft, #ECE8E0)" }}>
                    <input value={pickerQ} onChange={(e) => setPickerQ(e.target.value)} placeholder="Search listings — name, code, area…" style={{ ...inputStyle, width: "100%" }} />
                  </div>
                  <div style={{ maxHeight: 260, overflowY: "auto" }}>
                    {pickerList.length === 0 ? (
                      <div style={{ padding: 16, fontSize: 12.5, color: muted, textAlign: "center" }}>{listings.length === 0 ? "No listings available." : "No listings match your search."}</div>
                    ) : pickerList.map((l) => (
                      <button key={l.id} onClick={() => addListing(l)} style={{ width: "100%", display: "flex", gap: 10, alignItems: "center", textAlign: "left", padding: "9px 11px", border: "none", borderTop: "1px solid var(--border-soft, #F0ECE4)", background: "transparent", cursor: "pointer" }}>
                        <div style={{ width: 46, height: 36, borderRadius: 7, flexShrink: 0, overflow: "hidden", background: "linear-gradient(135deg, var(--surface-inset, #EFEBE3), var(--surface-3, #E4DECF))", display: "flex", alignItems: "center", justifyContent: "center" }}>
                          {l.photo ? <img src={l.photo} alt="" loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : <span style={{ fontSize: 9, fontWeight: 700, color: "var(--accent, #8A6D2F)" }}>{l.code || "BSV"}</span>}
                        </div>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ fontSize: 12.5, fontWeight: 600, color: "var(--text, #111)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.title}
                            {!l.isPublic && <span style={{ fontSize: 10, fontWeight: 600, color: muted, marginLeft: 6 }}>· private</span>}
                            {l.isPublic && l.status === "under_offer" && <span style={{ fontSize: 10, fontWeight: 600, color: "#92400E", marginLeft: 6 }}>· under offer</span>}
                          </div>
                          <div style={{ fontSize: 11, color: muted, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{l.priceOnRequest ? "Price on request" : (l.price != null ? ("€" + l.price.toLocaleString("en-GB")) : "—")} · {l.zona || "—"}</div>
                        </div>
                        <span style={{ fontSize: 16, color: "var(--accent, #8A6D2F)", flexShrink: 0 }}>+</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                {properties.map((p, i) => (
                  <div key={i} style={{ border: "1px solid var(--border-soft, #ECE8E0)", borderRadius: 12, padding: 12, display: "flex", flexDirection: "column", gap: 8, background: "var(--surface-inset, #FAF8F4)" }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                      <span style={{ fontSize: 11, fontWeight: 600, color: faint }}>Property {i + 1}</span>
                      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                        <button onClick={() => moveProp(i, -1)} disabled={i === 0} aria-label="Move up" style={{ border: "none", background: "transparent", color: i === 0 ? "var(--border, #E0DCD2)" : faint, cursor: i === 0 ? "default" : "pointer", fontSize: 13, padding: 0, lineHeight: 1 }}>↑</button>
                        <button onClick={() => moveProp(i, 1)} disabled={i === properties.length - 1} aria-label="Move down" style={{ border: "none", background: "transparent", color: i === properties.length - 1 ? "var(--border, #E0DCD2)" : faint, cursor: i === properties.length - 1 ? "default" : "pointer", fontSize: 13, padding: 0, lineHeight: 1 }}>↓</button>
                        {properties.length > 1 && <button onClick={() => removeProp(i)} style={{ border: "none", background: "transparent", color: faint, cursor: "pointer", fontSize: 11, padding: 0 }}>Remove</button>}
                      </div>
                    </div>
                    <input value={p.title} onChange={(e) => setProp(i, "title", e.target.value)} placeholder="Title — e.g. Contemporary 5-bed villa" style={inputStyle} />
                    <div style={{ display: "flex", gap: 8 }}>
                      <input value={p.price} onChange={(e) => setProp(i, "price", e.target.value)} placeholder="Price — €3,250,000" style={inputStyle} />
                      <input value={p.location} onChange={(e) => setProp(i, "location", e.target.value)} placeholder="Location" style={inputStyle} />
                    </div>
                    <input value={p.photo} onChange={(e) => setProp(i, "photo", e.target.value)} placeholder="Photo URL (https://…)" style={inputStyle} />
                    <input value={p.link} onChange={(e) => setProp(i, "link", e.target.value)} placeholder="Listing link (https://…)" style={inputStyle} />
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Preview */}
          <div style={{ flex: "1 1 50%", borderLeft: "1px solid var(--border-soft, #EFEBE3)", display: "flex", flexDirection: "column", minWidth: 0, background: "var(--surface-inset, #F4F1EB)" }}>
            <div style={{ padding: "12px 18px", borderBottom: "1px solid var(--border-soft, #EFEBE3)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <span style={{ fontSize: 11, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.5px", color: faint }}>Email preview</span>
              <button onClick={() => setShowPreview((v) => !v)} style={{ border: "none", background: "transparent", color: "var(--accent, #8A6D2F)", cursor: "pointer", fontSize: 12, fontWeight: 600, padding: 0 }}>{showPreview ? "Hide" : "Show"}</button>
            </div>
            {showPreview ? (
              <iframe title="Email preview" srcDoc={previewHtml} style={{ flex: 1, width: "100%", border: "none", background: "#F0EEEA" }} />
            ) : (
              <div style={{ flex: 1, display: "flex", alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center", color: muted, fontSize: 13 }}>
                Press “Show” to render the exact email the recipients will get, including the unsubscribe footer.
              </div>
            )}
          </div>
        </div>

        {/* Footer actions */}
        <div style={{ borderTop: "1px solid var(--border-soft, #EFEBE3)", padding: "14px 22px", display: "flex", flexDirection: "column", gap: 10 }}>
          {note && (
            <div style={{ fontSize: 12.5, fontWeight: 500, color: note.kind === "ok" ? "#15803D" : "var(--danger, #B91C1C)", background: note.kind === "ok" ? "#F0FDF4" : "var(--danger-bg, #FEF6F6)", border: `1px solid ${note.kind === "ok" ? "#BBF7D0" : "var(--danger-border, #F3D9D9)"}`, borderRadius: 10, padding: "8px 12px" }}>{note.text}</div>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", justifyContent: "space-between" }}>
            <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
              <input value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="you@example.com" style={{ ...inputStyle, width: 190 }} />
              <button onClick={() => doSend({ test: true })} disabled={!canSend || busy} style={btn(false, !canSend || busy)}>Send test</button>
            </div>
            <button onClick={() => setConfirm(true)} disabled={sendDisabled} style={btn(true, sendDisabled)}>
              {isNewsletter ? "Send to" : "Queue"} {recipientCount} recipient{recipientCount === 1 ? "" : "s"}
            </button>
          </div>
        </div>

        {/* Confirm send-to-segment */}
        {confirm && (
          <div style={overlay} onClick={() => !busy && setConfirm(false)}>
            <div onClick={(e) => e.stopPropagation()} style={{ ...sheet, maxWidth: 400, height: "auto" }}>
              <div style={{ padding: 24 }}>
                <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text, #111)", margin: "0 0 8px" }}>{isNewsletter ? "Send this campaign?" : "Queue this campaign?"}</h3>
                {isNewsletter ? (
                  <p style={{ fontSize: 13.5, color: muted, lineHeight: 1.6, margin: "0 0 18px" }}>
                    “{subject.trim() || "(no subject)"}” will be emailed to <strong style={{ color: "var(--text, #111)" }}>{recipientCount}</strong> recipient{recipientCount === 1 ? "" : "s"} in “{audienceName}”. Each email includes an unsubscribe link. This can't be undone.
                  </p>
                ) : (
                  <p style={{ fontSize: 13.5, color: muted, lineHeight: 1.6, margin: "0 0 18px" }}>
                    “{subject.trim() || "(no subject)"}” will be queued to <strong style={{ color: "var(--text, #111)" }}>{recipientCount}</strong> recipient{recipientCount === 1 ? "" : "s"} in “{audienceName}” and sent gradually — <strong style={{ color: "var(--text, #111)" }}>about {dailyBudget}/day over ~{estimateDripDays(recipientCount, dailyBudget)} day{estimateDripDays(recipientCount, dailyBudget) === 1 ? "" : "s"}</strong> — to protect deliverability. Each email includes an unsubscribe link.
                  </p>
                )}
                <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
                  <button onClick={() => setConfirm(false)} disabled={busy} style={btn(false, busy)}>Cancel</button>
                  <button onClick={() => doSend({ test: false })} disabled={busy} style={btn(true, busy)}>{busy ? (isNewsletter ? "Sending…" : "Queuing…") : (isNewsletter ? "Send now" : "Queue campaign")}</button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}

// Scrim + surface reuse the same tokens as the LeadDrawer modal so the foreground
// separates cleanly: --overlay dims the page (theme-aware), a firm blur drops it to
// texture, and the sheet sits on the solid --pop-bg (NOT the translucent --surface
// that cards use) with a clear border + --shadow-pop elevation.
const overlay = {
  position: "fixed", inset: 0, zIndex: 300, background: "var(--overlay, rgba(10,8,6,0.55))",
  backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)",
  display: "flex", alignItems: "center", justifyContent: "center", padding: 16,
};
const sheet = {
  background: "var(--pop-bg, #fff)", border: "1px solid var(--border, #E6E2DA)", borderRadius: 18,
  boxShadow: "var(--shadow-pop, 0 24px 80px rgba(0,0,0,0.28))",
  width: "min(920px, 100%)", height: "min(720px, 92vh)", display: "flex", flexDirection: "column", overflow: "hidden",
};
function btn(primary, disabled) {
  return {
    border: primary ? "none" : "1px solid var(--border, #E0DCD2)",
    background: primary ? (disabled ? "var(--surface-inset, #E7E3DB)" : GOLD) : "var(--surface-2, #fff)",
    color: primary ? (disabled ? faint : "#1a1505") : "var(--text-muted, #555)",
    cursor: disabled ? "not-allowed" : "pointer", borderRadius: 10, padding: "9px 16px",
    fontSize: 13, fontWeight: 650, whiteSpace: "nowrap",
  };
}

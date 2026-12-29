import { useState, useEffect, useMemo } from "react";
import { GOLD } from "../constants";
import { t } from "../labels";
import { cleanField, sourceCampaignLabel } from "../utils";
import * as api from "../api";
import { renderTemplate, keyMatchesAny, keyMatchesCampaign, AUDIENCE_ORDER } from "../templatesUtils";
import LoadingBar from "../components/LoadingBar";

// WhatsApp message template manager. Groups templates by campaign match_key
// (buyers reel is split by audience), with per-template editing, active toggle,
// delete, ordering, add-variant / add-group, campaign-awareness indicators, a
// placeholder-filled live preview, and a "campaigns using default" list.
// Feature-flagged ("templates"); brandon only.

const card = { background: "var(--surface, white)", borderRadius: 16, border: "1px solid var(--border, #EBEBEB)", boxShadow: "var(--shadow-card, none)" };
const heading = { fontSize: 10, color: "var(--text-muted, #888)", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 600 };
const areaStyle = {
  width: "100%", boxSizing: "border-box", background: "var(--surface-2, white)", border: "1px solid var(--border, #E5E5E5)", borderRadius: 10,
  padding: "10px 12px", fontSize: 13, color: "var(--text, #111)", resize: "vertical", outline: "none",
  lineHeight: 1.6, fontFamily: "inherit", minHeight: 78,
};
const btnPrimary = (disabled) => ({
  background: "var(--btn-primary-bg, #111)", color: "var(--btn-primary-text, white)", border: "none", borderRadius: 9, padding: "8px 16px",
  fontSize: 13, fontWeight: 600, cursor: disabled ? "not-allowed" : "pointer", opacity: disabled ? 0.5 : 1,
});
const btnGhost = { background: "var(--surface-2, white)", color: "var(--text-muted, #555)", border: "1px solid var(--border, #E5E5E5)", borderRadius: 9, padding: "8px 14px", fontSize: 13, fontWeight: 600, cursor: "pointer" };
// Campaign selector pill (on = currently shown group).
const pill = (on) => ({
  display: "inline-flex", alignItems: "center", gap: 6,
  padding: "7px 14px", borderRadius: 20, fontSize: 13, fontWeight: 600,
  border: `1.5px solid ${on ? "var(--btn-primary-bg, #111)" : "var(--border, #E5E5E5)"}`,
  background: on ? "var(--btn-primary-bg, #111)" : "var(--surface-2, white)", color: on ? "var(--btn-primary-text, white)" : "var(--text-muted, #555)",
  cursor: "pointer", whiteSpace: "nowrap",
});

// Unique client-side id for an unsaved draft row (replaced by the server uuid on
// save). No ref needed — a timestamp + random suffix is unique enough.
const newDraftId = () => "new-" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function audienceLabel(aud) {
  if (aud === "specific_area") return t("tpl_audience_specific_area");
  if (aud === "open") return t("tpl_audience_open");
  return "";
}

// One editable template. Holds local draft state; persists via the parent's
// callbacks (create for drafts, patch for saved rows).
function TemplateCard({ row, sampleCampaign, onSave, onToggle, onDelete }) {
  const isDraft = String(row.id).startsWith("new-");
  const [body, setBody] = useState(row.body || "");
  const [sort, setSort] = useState(Number.isFinite(+row.sort) ? String(row.sort) : "0");
  const [state, setState] = useState("idle"); // idle | saving | saved | error
  const [errMsg, setErrMsg] = useState("");
  // No prop→state resync needed: the card is keyed by row.id, so a draft becoming
  // a saved row (id change) remounts it and re-reads body/sort from the new row.

  const emptyBody = !body.trim();
  const warnArea = row.audience === "specific_area" && !body.includes("{area}");
  const dirty = isDraft || body !== (row.body || "") || String(sort) !== String(row.sort ?? "0");

  const save = async () => {
    if (emptyBody || state === "saving") return;
    setState("saving"); setErrMsg("");
    const r = await onSave(row, { body, sort: parseInt(sort, 10) || 0 });
    if (r?.ok) { setState("saved"); setTimeout(() => setState("idle"), 1600); }
    else { setState("error"); setErrMsg(r?.error || t("tpl_save_failed")); }
  };

  const preview = renderTemplate(body, {
    greeting: t("tpl_sample_greeting"), name: t("tpl_sample_name"),
    area: t("tpl_sample_area"), campaign: sampleCampaign || "",
  });

  return (
    <div style={{ border: "1px solid var(--border, #EEE)", borderRadius: 12, padding: 14, background: row.active ? "var(--surface-2, white)" : "var(--surface-hover, #FAFAFA)", opacity: row.active ? 1 : 0.85 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 8, flexWrap: "wrap" }}>
        <label style={{ display: "flex", alignItems: "center", gap: 7, cursor: "pointer", fontSize: 12, fontWeight: 600, color: row.active ? "var(--ok, #15803D)" : "var(--text-muted, #999)" }}>
          <input type="checkbox" checked={!!row.active} onChange={() => onToggle(row)} style={{ accentColor: GOLD, width: 15, height: 15 }} />
          {row.active ? t("tpl_active") : t("tpl_inactive")}
        </label>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: "var(--text-muted, #888)" }}>
            {t("tpl_sort")}
            <input type="number" value={sort} onChange={(e) => setSort(e.target.value)} style={{ width: 52, background: "var(--surface-2, white)", border: "1px solid var(--border, #E5E5E5)", borderRadius: 8, padding: "4px 6px", fontSize: 12, color: "var(--text, #111)", outline: "none" }} />
          </label>
          <button type="button" onClick={() => onDelete(row)} title={t("tpl_delete")} aria-label={t("tpl_delete")} style={{ background: "none", border: "none", cursor: "pointer", fontSize: 13, color: "var(--danger, #DC2626)" }}>🗑</button>
        </div>
      </div>

      <textarea value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("tpl_body_label")} style={areaStyle} />

      {warnArea && <p style={{ fontSize: 11, color: "var(--warn, #B45309)", margin: "6px 0 0" }}>⚠️ {t("tpl_warn_area")}</p>}
      {emptyBody && <p style={{ fontSize: 11, color: "var(--danger, #BE123C)", margin: "6px 0 0" }}>{t("tpl_empty_body")}</p>}

      {/* Live preview */}
      {body.trim() && (
        <div style={{ marginTop: 8 }}>
          <p style={{ ...heading, margin: "0 0 4px" }}>{t("tpl_preview")}</p>
          <div style={{ background: "var(--ok-bg, #F0FBF3)", border: "1px solid var(--ok-border, #CDECD6)", borderRadius: 10, padding: "10px 12px", fontSize: 13, color: "var(--ok, #14532D)", lineHeight: 1.6, whiteSpace: "pre-wrap" }}>{preview}</div>
        </div>
      )}

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 10 }}>
        <button type="button" onClick={save} disabled={emptyBody || state === "saving" || (!dirty && state !== "error")} style={btnPrimary(emptyBody || state === "saving" || (!dirty && state !== "error"))}>
          {state === "saving" ? t("tpl_saving") : t("tpl_save")}
        </button>
        {state === "saved" && <span style={{ fontSize: 12, color: "var(--ok, #15803D)" }}>{t("tpl_saved")}</span>}
        {state === "error" && <span style={{ fontSize: 12, color: "var(--danger, #BE123C)" }}>{errMsg}</span>}
      </div>
    </div>
  );
}

function PlaceholderHelp() {
  const rows = ["tpl_ph_greeting", "tpl_ph_name", "tpl_ph_area", "tpl_ph_campaign"];
  return (
    <div style={{ ...card, padding: "14px 18px", marginBottom: 16 }}>
      <p style={{ ...heading, margin: "0 0 8px" }}>{t("tpl_placeholders_title")}</p>
      <div style={{ display: "flex", flexWrap: "wrap", gap: "6px 18px" }}>
        {rows.map((k) => <span key={k} style={{ fontSize: 12, color: "var(--text-muted, #666)" }}>{t(k)}</span>)}
      </div>
    </div>
  );
}

// Collapsed-by-default editor for the {greeting} rotation list. Collapsed shows
// the current values inline with an Edit affordance; expanded is the full editor
// (edit in place, add, remove with min 1 enforced, Save/Cancel). Server cleans +
// de-dupes and returns the canonical list, which we adopt.
function GreetingsEditor({ initial, onSave }) {
  const [list, setList] = useState(initial);
  const [savedList, setSavedList] = useState(initial);
  const [newG, setNewG] = useState("");
  const [open, setOpen] = useState(false);
  const [state, setState] = useState("idle"); // idle | saving | error
  const [err, setErr] = useState("");

  const canRemove = list.length > 1;
  const cleaned = list.map((g) => g.trim()).filter(Boolean);
  const dirty = JSON.stringify(list) !== JSON.stringify(savedList);

  const editAt = (i, v) => setList((l) => l.map((g, idx) => (idx === i ? v : g)));
  const removeAt = (i) => { if (list.length <= 1) return; setList((l) => l.filter((_, idx) => idx !== i)); };
  const add = () => { const v = newG.trim(); if (!v) return; setList((l) => [...l, v]); setNewG(""); };

  const openEditor = () => { setList(savedList); setNewG(""); setErr(""); setState("idle"); setOpen(true); };
  const cancel = () => { setList(savedList); setNewG(""); setErr(""); setState("idle"); setOpen(false); };

  const save = async () => {
    if (state === "saving") return;
    if (!cleaned.length) { setState("error"); setErr(t("tpl_greeting_min")); return; }
    setState("saving"); setErr("");
    const r = await onSave(cleaned);
    if (r?.ok) { setList(r.greetings); setSavedList(r.greetings); setState("idle"); setOpen(false); }
    else { setState("error"); setErr(r?.error || t("tpl_save_failed")); }
  };

  const rowInput = { flex: 1, minWidth: 0, background: "var(--surface-2, white)", border: "1px solid var(--border, #E5E5E5)", borderRadius: 8, padding: "7px 10px", fontSize: 13, color: "var(--text, #111)", outline: "none", boxSizing: "border-box" };

  // Collapsed: one compact line — "GREETINGS: Hey · Hi · Hello [Edit]".
  if (!open) {
    return (
      <div style={{ ...card, padding: "12px 18px", marginBottom: 16 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
          <p style={{ ...heading, margin: 0, flexShrink: 0 }}>{t("tpl_greetings_title")}</p>
          <span style={{ fontSize: 13, color: "var(--text-muted, #555)", flex: 1, minWidth: 120 }}>{savedList.join("  ·  ")}</span>
          <button type="button" onClick={openEditor} style={{ ...btnGhost, padding: "5px 12px", flexShrink: 0 }}>{t("tpl_greeting_edit")}</button>
        </div>
      </div>
    );
  }

  return (
    <div style={{ ...card, padding: "14px 18px", marginBottom: 16 }}>
      <p style={{ ...heading, margin: "0 0 2px" }}>{t("tpl_greetings_title")}</p>
      <p style={{ fontSize: 11, color: "var(--text-muted, #888)", margin: "0 0 10px" }}>{t("tpl_greetings_hint")}</p>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {list.map((g, i) => (
          <div key={i} style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <input value={g} onChange={(e) => editAt(i, e.target.value)} style={rowInput} />
            <button type="button" onClick={() => removeAt(i)} disabled={!canRemove} title={t("tpl_delete")} aria-label={t("tpl_delete")}
              style={{ background: "none", border: "none", cursor: canRemove ? "pointer" : "not-allowed", fontSize: 13, color: canRemove ? "var(--danger, #DC2626)" : "var(--text-ghost, #DDD)", flexShrink: 0 }}>🗑</button>
          </div>
        ))}
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 10 }}>
        <input value={newG} onChange={(e) => setNewG(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") add(); }} placeholder={t("tpl_greeting_add_ph")} style={rowInput} />
        <button type="button" onClick={add} disabled={!newG.trim()} style={{ ...btnGhost, flexShrink: 0, opacity: newG.trim() ? 1 : 0.5, cursor: newG.trim() ? "pointer" : "not-allowed" }}>{t("tpl_greeting_add")}</button>
      </div>

      <div style={{ display: "flex", alignItems: "center", gap: 12, marginTop: 12 }}>
        <button type="button" onClick={save} disabled={state === "saving" || !dirty} style={btnPrimary(state === "saving" || !dirty)}>
          {state === "saving" ? t("tpl_saving") : t("tpl_save")}
        </button>
        <button type="button" onClick={cancel} style={btnGhost}>{t("tpl_greeting_cancel")}</button>
        {state === "error" && <span style={{ fontSize: 12, color: "var(--danger, #BE123C)" }}>{err}</span>}
      </div>
    </div>
  );
}

export default function TemplatesTab({ leads = [] }) {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [newGroupOpen, setNewGroupOpen] = useState(false);
  const [newGroupKey, setNewGroupKey] = useState("");
  const [selectedKey, setSelectedKey] = useState(null); // which campaign group is shown
  const [greetings, setGreetings] = useState(null); // null = loading; array once loaded

  useEffect(() => {
    let active = true;
    api.getWaTemplates()
      .then((data) => { if (active) setRows(data); })
      .catch((e) => { if (active) setLoadError(e?.message || t("tpl_load_failed")); })
      .finally(() => { if (active) setLoading(false); });
    // Greetings load independently — a failure just falls back to the defaults so
    // the editor still renders (never blocks the tab).
    api.getGreetings()
      .then((g) => { if (active) setGreetings(g.length ? g : ["Hey", "Hi", "Hello"]); })
      .catch(() => { if (active) setGreetings(["Hey", "Hi", "Hello"]); });
    return () => { active = false; };
  }, []);

  const persistGreetings = async (list) => {
    try {
      const saved = await api.saveGreetings(list);
      setGreetings(saved);
      return { ok: true, greetings: saved };
    } catch (e) {
      return { ok: false, error: e?.message || t("tpl_save_failed") };
    }
  };

  // Known campaigns = the distinct short campaign labels present in the leads
  // (same source as the Leads source filter).
  const knownCampaigns = useMemo(
    () => Array.from(new Set(leads.map((l) => sourceCampaignLabel(cleanField(l.source))).filter(Boolean))).sort(),
    [leads]
  );

  // Group rows by match_key → then by audience. "default" group sorts last.
  const groups = useMemo(() => {
    const byKey = new Map();
    for (const r of rows) {
      const key = r.match_key || "default";
      if (!byKey.has(key)) byKey.set(key, []);
      byKey.get(key).push(r);
    }
    const keys = Array.from(byKey.keys()).sort((a, b) => {
      if (a === "default") return 1;
      if (b === "default") return -1;
      return a.localeCompare(b);
    });
    return keys.map((key) => {
      const items = byKey.get(key);
      const auds = Array.from(new Set(items.map((i) => i.audience || "any")))
        .sort((a, b) => AUDIENCE_ORDER.indexOf(a) - AUDIENCE_ORDER.indexOf(b));
      return { key, auds, items };
    });
  }, [rows]);

  // Campaigns not matched by ANY non-default group → they fall back to default.
  const definedKeys = useMemo(
    () => Array.from(new Set(rows.map((r) => r.match_key).filter((k) => k && k !== "default"))),
    [rows]
  );
  const unmatchedCampaigns = useMemo(
    () => knownCampaigns.filter((c) => !definedKeys.some((k) => keyMatchesCampaign(k, c))),
    [knownCampaigns, definedKeys]
  );

  const addVariant = (matchKey, audience) => {
    const id = newDraftId();
    const maxSort = rows.filter((r) => r.match_key === matchKey && (r.audience || "any") === audience)
      .reduce((m, r) => Math.max(m, +r.sort || 0), -1);
    setRows((rs) => [...rs, { id, match_key: matchKey, audience, body: "", active: true, sort: maxSort + 1 }]);
  };

  const addGroup = (key) => {
    const k = String(key || "").trim().toLowerCase();
    if (!k) return;
    const id = newDraftId();
    setRows((rs) => [...rs, { id, match_key: k, audience: "any", body: "", active: true, sort: 0 }]);
    setSelectedKey(k); // jump to the group we just created
    setNewGroupOpen(false);
    setNewGroupKey("");
  };

  const saveRow = async (row, { body, sort }) => {
    try {
      if (String(row.id).startsWith("new-")) {
        const created = await api.createWaTemplate({ match_key: row.match_key, audience: row.audience, body, active: row.active, sort });
        setRows((rs) => rs.map((r) => (r.id === row.id ? created : r)));
      } else {
        const updated = await api.updateWaTemplate(row.id, { body, sort });
        setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, ...updated } : r)));
      }
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e?.message || t("tpl_save_failed") };
    }
  };

  const toggleActive = async (row) => {
    if (String(row.id).startsWith("new-")) {
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, active: !r.active } : r)));
      return;
    }
    const next = !row.active;
    setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, active: next } : r))); // optimistic
    try {
      const updated = await api.updateWaTemplate(row.id, { active: next });
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, ...updated } : r)));
    } catch {
      setRows((rs) => rs.map((r) => (r.id === row.id ? { ...r, active: !next } : r))); // revert
    }
  };

  const deleteRow = async (row) => {
    if (String(row.id).startsWith("new-")) {
      setRows((rs) => rs.filter((r) => r.id !== row.id));
      return;
    }
    if (!window.confirm(t("tpl_delete_confirm"))) return;
    try {
      await api.deleteWaTemplate(row.id);
      setRows((rs) => rs.filter((r) => r.id !== row.id));
    } catch {
      alert(t("tpl_delete_failed"));
    }
  };

  if (loadError) return <div style={{ padding: "60px 0", textAlign: "center", color: "var(--danger, #BE123C)", fontSize: 14 }}>{t("tpl_load_failed")}</div>;

  // Selected group, defaulting to the first when the stored selection is gone
  // (e.g. its last variant was deleted). Derived — no effect needed.
  const groupKeys = groups.map((g) => g.key);
  const effectiveKey = groupKeys.includes(selectedKey) ? selectedKey : (groupKeys[0] || null);
  const activeGroup = groups.find((g) => g.key === effectiveKey) || null;

  return (
    <>
      <div style={{ marginBottom: 16 }}>
        <p style={{ fontSize: 20, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{t("tpl_title")}</p>
        <p style={{ fontSize: 13, color: "var(--text-muted, #888)", margin: "4px 0 0" }}>{t("tpl_subtitle")}</p>
      </div>

      <LoadingBar loading={loading} variant="full" label={t("tpl_loading")}>
      {!loading && (
      <>
      <PlaceholderHelp />

      {greetings && <GreetingsEditor initial={greetings} onSave={persistGreetings} />}

      {/* Campaign selector: one pill per group (name · ✓/— · active count) + add-group */}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: newGroupOpen ? 12 : 16 }}>
        {groups.map((g) => {
          const isDefault = g.key === "default";
          const matched = !isDefault && keyMatchesAny(g.key, knownCampaigns);
          const activeCount = g.items.filter((i) => i.active).length;
          const on = g.key === effectiveKey;
          return (
            <button key={g.key} type="button" onClick={() => setSelectedKey(g.key)} style={pill(on)}>
              <span>{isDefault ? t("tpl_default_group") : g.key}</span>
              {!isDefault && (
                <span title={matched ? t("tpl_matches") : t("tpl_no_match")} style={{ fontWeight: 700, color: on ? (matched ? "var(--ok, #4ADE80)" : "rgba(255,255,255,0.55)") : (matched ? "var(--ok, #15803D)" : "var(--text-faint, #BBB)") }}>
                  {matched ? "✓" : "—"}
                </span>
              )}
              <span style={{ color: on ? "rgba(255,255,255,0.6)" : "var(--text-faint, #AAA)" }}>· {activeCount}</span>
            </button>
          );
        })}
        <button type="button" onClick={() => setNewGroupOpen((o) => !o)} style={pill(newGroupOpen)}>{t("tpl_add_group")}</button>
      </div>

      {/* Add campaign group input (opened from the pill) */}
      {newGroupOpen && (
        <div style={{ ...card, padding: "16px 18px", marginBottom: 16 }}>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <input
              value={newGroupKey}
              onChange={(e) => setNewGroupKey(e.target.value)}
              placeholder={t("tpl_new_group_key_ph")}
              autoFocus
              style={{ width: "100%", boxSizing: "border-box", background: "var(--surface-2, white)", border: "1px solid var(--border, #E5E5E5)", borderRadius: 10, padding: "9px 12px", fontSize: 13, color: "var(--text, #111)", outline: "none" }}
            />
            <p style={{ fontSize: 11, color: "var(--text-muted, #888)", margin: 0 }}>{t("tpl_new_group_help")}</p>
            <div style={{ display: "flex", gap: 10 }}>
              <button type="button" onClick={() => addGroup(newGroupKey)} disabled={!newGroupKey.trim()} style={btnPrimary(!newGroupKey.trim())}>{t("tpl_new_group_create")}</button>
              <button type="button" onClick={() => { setNewGroupOpen(false); setNewGroupKey(""); }} style={btnGhost}>{t("tpl_new_group_cancel")}</button>
            </div>
          </div>
        </div>
      )}

      {groups.length === 0 && !newGroupOpen && (
        <div style={{ ...card, padding: "40px", textAlign: "center", color: "var(--text-ghost, #CCC)", fontSize: 14, marginBottom: 16 }}>{t("tpl_empty")}</div>
      )}

      {/* Selected group only */}
      {activeGroup && (() => {
        const g = activeGroup;
        const isDefault = g.key === "default";
        const matched = !isDefault && keyMatchesAny(g.key, knownCampaigns);
        const sampleCampaign = knownCampaigns.find((c) => keyMatchesCampaign(g.key, c)) || g.key;
        return (
          <div style={{ ...card, padding: "16px 18px", marginBottom: 16 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <span style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)" }}>
                  {isDefault ? t("tpl_default_group") : g.key}
                </span>
                {!isDefault && (
                  <span title={matched ? t("tpl_matches") : t("tpl_no_match")} style={{ fontSize: 12, fontWeight: 700, color: matched ? "var(--ok, #15803D)" : "var(--text-faint, #BBB)" }}>
                    {matched ? "✓" : "—"}
                  </span>
                )}
              </div>
            </div>
            {isDefault && <p style={{ fontSize: 12, color: "var(--text-muted, #888)", margin: "-6px 0 12px" }}>{t("tpl_default_hint")}</p>}

            {g.auds.map((aud) => {
              const items = g.items
                .filter((i) => (i.audience || "any") === aud)
                .sort((a, b) => (+a.sort || 0) - (+b.sort || 0));
              const audLabel = audienceLabel(aud);
              return (
                <div key={aud} style={{ marginBottom: 12 }}>
                  {audLabel && <p style={{ ...heading, margin: "0 0 8px", color: "var(--accent, #8A6D2F)" }}>{audLabel}</p>}
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {items.map((row) => (
                      <TemplateCard key={row.id} row={row} sampleCampaign={sampleCampaign} onSave={saveRow} onToggle={toggleActive} onDelete={deleteRow} />
                    ))}
                  </div>
                  <button type="button" onClick={() => addVariant(g.key, aud)} style={{ ...btnGhost, marginTop: 10 }}>{t("tpl_add_variant")}</button>
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* Campaigns using the default templates */}
      {unmatchedCampaigns.length > 0 && (
        <div style={{ ...card, padding: "16px 18px" }}>
          <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{t("tpl_unmatched_title")}</p>
          <p style={{ fontSize: 12, color: "var(--text-muted, #888)", margin: "3px 0 12px" }}>{t("tpl_unmatched_hint")}</p>
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {unmatchedCampaigns.map((c) => (
              <div key={c} style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10, padding: "8px 0", borderBottom: "1px solid var(--border-soft, #F5F5F5)" }}>
                <span style={{ fontSize: 13, color: "var(--text, #111)" }}>{c}</span>
                <button type="button" onClick={() => addGroup(c)} style={btnGhost}>{t("tpl_create_group_for")}</button>
              </div>
            ))}
          </div>
        </div>
      )}
      </>
      )}
      </LoadingBar>
    </>
  );
}

import { useState, useEffect, useMemo, useCallback } from "react";
import { GOLD, STATUSES } from "../constants";
import * as api from "../api";
import { CONDITION_FIELDS, OPERATOR_LABELS, fieldDef } from "../../api/_adapters/emailSegments";
import { describeAutomation } from "../../api/_adapters/automations";
import { selectChevron } from "../selectStyle";

// Brandon-only "Automations" view inside the Emails tab: a visual, Klaviyo-style
// email-flow builder (vertical, top-to-bottom with yes/no branches) + the pending-
// approvals strip. Matches the approved automation-builder mock, in the dashboard's
// theme-token style. Never rendered for swplaces (the whole Emails tab is brandon-only).
//
// v1 deviation from the mock: conditions are on LEAD FIELDS only (no "opened the
// email?" — we have no open tracking). Everything else follows the mock's layout,
// labels and feel.

const card = {
  background: "var(--surface-2, #fff)",
  border: "1px solid var(--border, #E8E4DC)",
  borderRadius: 16,
  boxShadow: "var(--shadow-card, 0 1px 3px rgba(0,0,0,0.05))",
};
const muted = "var(--text-muted, #6B6B6B)";
const faint = "var(--text-faint, #AEAEAE)";
const inputStyle = {
  width: "100%", boxSizing: "border-box", border: "1px solid var(--border, #E0DCD2)",
  borderRadius: 10, padding: "9px 12px", fontSize: 13, outline: "none",
  color: "var(--text, #111)", background: "var(--surface-2, #fff)", fontFamily: "inherit",
};
const labelStyle = { fontSize: 10.5, fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.6px", color: faint, margin: "0 0 6px", display: "block" };

// Block kind → emoji + accent token, mirroring the mock.
const KIND = {
  trigger: { ic: "🔁", label: "TRIGGER", accent: "var(--violet, #7c3aed)" },
  wait: { ic: "⏳", label: "WAIT", accent: "var(--amber, #d97706)" },
  cond: { ic: "⑂", label: "CONDITION", accent: "var(--accent, #8A6D2F)" },
  email: { ic: "✉️", label: "EMAIL", accent: "var(--green, #059669)" },
  action: { ic: "⚡", label: "ACTION", accent: "var(--rose, #e11d48)" },
};

const TRIGGER_LABELS = [
  ["recurring", "Recurring (every N days)"],
  ["lead_created", "Lead created"],
  ["enters_segment", "Lead enters a segment"],
  ["status_changes", "Lead status changes"],
  ["no_contact", "X days without contact"],
];

const STATUS_CHIP = {
  active: { bg: "var(--green-soft, #ECFDF5)", fg: "var(--green, #059669)", label: "ACTIVE" },
  paused: { bg: "var(--surface-inset, #F0F0F0)", fg: muted, label: "PAUSED" },
  draft: { bg: "var(--amber-soft, #FEF3C7)", fg: "var(--amber, #92400E)", label: "DRAFT" },
};

let _uid = 0;
const uid = () => `n${Date.now().toString(36)}${(_uid++).toString(36)}`;

const DEFAULT_NODE = {
  wait: () => ({ id: uid(), kind: "wait", unit: "days", value: 3 }),
  cond: () => ({ id: uid(), kind: "cond", field: "budget", op: "is", value: "", yes: [], no: [] }),
  email: () => ({ id: uid(), kind: "email", template: "", subject: "", intro: "", properties: [] }),
  action: () => ({ id: uid(), kind: "action", actionType: "tag", value: "" }),
};

const newAutomation = () => ({
  name: "", emoji: "🔁", status: "draft", approve_before_send: true,
  definition: { trigger: { type: "recurring", everyDays: 90, segmentKey: "list:all" }, steps: [] },
});

// ── immutable tree edits by a frame path (array of { idx, branch }) to a container ──
function updateContainer(steps, framePath, fn) {
  if (!framePath.length) return fn(steps);
  const [head, ...rest] = framePath;
  return steps.map((node, i) => {
    if (i !== head.idx) return node;
    return { ...node, [head.branch]: updateContainer(node[head.branch] || [], rest, fn) };
  });
}
const insertInto = (steps, framePath, index, node) =>
  updateContainer(steps, framePath, (list) => [...list.slice(0, index), node, ...list.slice(index)]);
const removeFrom = (steps, framePath, index) =>
  updateContainer(steps, framePath, (list) => list.filter((_, i) => i !== index));
const patchNode = (steps, framePath, index, patch) =>
  updateContainer(steps, framePath, (list) => list.map((n, i) => (i === index ? { ...n, ...patch } : n)));

export default function AutomationsView({ segments = [], listings = [], autoMatchListings, listingToCampaignProperty }) {
  const [automations, setAutomations] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [setupNeeded, setSetupNeeded] = useState(false);
  const [unavailable, setUnavailable] = useState(false);
  const [editing, setEditing] = useState(null); // the automation being built, or null (list view)
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [note, setNote] = useState(null); // { kind, text }

  const segName = useMemo(() => {
    const m = new Map(segments.map((s) => [s.key, s.name]));
    return (key) => m.get(key) || key;
  }, [segments]);

  const refresh = useCallback(async () => {
    setLoading(true);
    const [a, ap] = await Promise.all([api.getAutomations(), api.getAutomationApprovals()]);
    setAutomations(a.automations || []);
    setSetupNeeded(!!a.setupNeeded);
    setUnavailable(!!a.unavailable);
    setApprovals(Array.isArray(ap) ? ap : []);
    setLoading(false);
  }, []);
  useEffect(() => { refresh(); }, [refresh]);

  const flash = (kind, text) => { setNote({ kind, text }); setTimeout(() => setNote(null), 2600); };

  const toggleStatus = async (a) => {
    // Draft → Active; Active ↔ Paused. Pausing stops sends/advancement immediately
    // (the engine only ticks ACTIVE automations).
    const next = a.status === "active" ? "paused" : "active";
    setAutomations((list) => list.map((x) => (x.id === a.id ? { ...x, status: next } : x)));
    try { await api.updateAutomation(a.id, { status: next }); } catch (e) { flash("err", e.message || "Couldn't update."); refresh(); }
  };

  const onSaved = () => { setEditing(null); refresh(); };
  const confirmDelete = async () => {
    const t = deleteTarget; setDeleteTarget(null);
    if (!t) return;
    try { await api.deleteAutomation(t.id); flash("ok", "Automation deleted."); } catch (e) { flash("err", e.message || "Couldn't delete."); }
    refresh();
  };

  const resolveApproval = async (id, action) => {
    try {
      const res = await api.resolveAutomationApproval(id, action);
      if (res.held) flash("err", res.message || "Held.");
      else flash("ok", action === "approve" ? "Approved and sent." : "Rejected.");
    } catch (e) { flash("err", e.message || "Couldn't update the approval."); }
    refresh();
  };

  if (editing) {
    return (
      <AutomationBuilder
        initial={editing} segments={segments} segName={segName}
        listings={listings} autoMatchListings={autoMatchListings} listingToCampaignProperty={listingToCampaignProperty}
        onBack={() => setEditing(null)} onSaved={onSaved}
      />
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
      {note && <Toast note={note} />}

      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap" }}>
        <p style={{ fontSize: 12, fontWeight: 650, color: muted, margin: 0 }}>Email flows that run on their own over your leads</p>
        <button onClick={() => setEditing(newAutomation())} style={{ border: "none", background: GOLD, color: "#1a1505", cursor: "pointer", borderRadius: 10, padding: "8px 15px", fontSize: 13, fontWeight: 700 }}>+ New automation</button>
      </div>

      {unavailable && (
        <div style={{ ...card, padding: "12px 16px", fontSize: 13, color: muted }}>Couldn't reach the automations service — try again shortly.</div>
      )}
      {setupNeeded && !unavailable && (
        <div style={{ ...card, padding: "12px 16px", fontSize: 13, color: muted, borderColor: "var(--accent-tint-strong, #EADFC2)", background: "var(--accent-tint, #FBF8F1)" }}>
          <strong style={{ color: "var(--text, #111)" }}>One-time setup:</strong> the automation tables aren't created yet. Run the setup SQL (<code>api/_emails.sql</code>) to create and run automations.
        </div>
      )}

      {/* Pending approvals strip */}
      {approvals.length > 0 && (
        <div style={{ ...card, overflow: "hidden", borderColor: "var(--accent-tint-strong, #EADFC2)" }}>
          <div style={{ padding: "12px 16px 8px", display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text, #111)" }}>Pending approvals</span>
            <span style={{ fontSize: 11, fontWeight: 700, color: "var(--amber, #92400E)", background: "var(--amber-soft, #FEF3C7)", borderRadius: 999, padding: "2px 9px" }}>{approvals.length}</span>
          </div>
          {approvals.map((ap) => (
            <div key={ap.id} style={{ display: "flex", alignItems: "center", gap: 12, padding: "11px 16px", borderTop: "1px solid var(--border-soft, #EFEBE3)" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: "var(--text, #111)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{ap.subject || "(no subject)"}</div>
                <div style={{ fontSize: 12, color: muted, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>to {ap.email || ap.lead_id}</div>
              </div>
              <button onClick={() => resolveApproval(ap.id, "reject")} style={{ border: "1px solid var(--border, #E0DCD2)", background: "var(--surface-2, #fff)", color: muted, cursor: "pointer", borderRadius: 9, padding: "7px 13px", fontSize: 12.5, fontWeight: 650 }}>Reject</button>
              <button onClick={() => resolveApproval(ap.id, "approve")} style={{ border: "none", background: GOLD, color: "#1a1505", cursor: "pointer", borderRadius: 9, padding: "7px 13px", fontSize: 12.5, fontWeight: 700 }}>Approve</button>
            </div>
          ))}
        </div>
      )}

      {/* The automations list */}
      {loading ? (
        <div style={{ ...card, padding: "40px 24px", textAlign: "center", color: muted, fontSize: 14 }}>Loading automations…</div>
      ) : automations.length === 0 ? (
        <div style={{ ...card, padding: "40px 24px", textAlign: "center" }}>
          <p style={{ fontSize: 15, fontWeight: 600, color: "var(--text, #111)", margin: 0 }}>No automations yet</p>
          <p style={{ fontSize: 13, color: muted, margin: "6px 0 16px" }}>Build a flow that emails your leads on its own — a trigger, waits, conditions and emails.</p>
          <button onClick={() => setEditing(newAutomation())} style={{ border: "none", background: GOLD, color: "#1a1505", cursor: "pointer", borderRadius: 10, padding: "9px 18px", fontSize: 13, fontWeight: 700 }}>+ New automation</button>
        </div>
      ) : (
        <div style={{ ...card, overflow: "hidden" }}>
          {automations.map((a, i) => {
            const chip = STATUS_CHIP[a.status] || STATUS_CHIP.draft;
            return (
              <div key={a.id} onClick={() => setEditing(a)} style={{ display: "flex", alignItems: "center", gap: 16, padding: "16px 18px", cursor: "pointer", borderTop: i === 0 ? "none" : "1px solid var(--border-soft, #EFEBE3)" }}>
                <div style={{ width: 42, height: 42, borderRadius: 13, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 19, flexShrink: 0, background: "var(--surface-inset, #F3F1EC)" }}>{a.emoji || "🔁"}</div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <span style={{ fontSize: 14.5, fontWeight: 650, color: "var(--text, #111)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{a.name || "Untitled automation"}</span>
                    <span style={{ fontSize: 10.5, fontWeight: 700, letterSpacing: "0.4px", color: chip.fg, background: chip.bg, borderRadius: 999, padding: "3px 9px", flexShrink: 0 }}>{chip.label}</span>
                  </div>
                  <div style={{ fontSize: 12.5, color: muted, marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{describeAutomation(a, segName((a.definition || {}).trigger?.segmentKey))}</div>
                </div>
                <div style={{ display: "flex", gap: 22, textAlign: "right", flexShrink: 0 }} className="auto-stats">
                  <Stat value={a.enrolled_count ?? 0} label="enrolled" />
                  <Stat value={a.sent_count ?? 0} label="emails sent" />
                </div>
                <label onClick={(e) => { e.stopPropagation(); toggleStatus(a); }} title={a.status === "active" ? "Active — click to pause" : "Click to activate"} style={{ position: "relative", width: 40, height: 22, flexShrink: 0, cursor: "pointer" }}>
                  <span style={{ position: "absolute", inset: 0, borderRadius: 999, transition: ".2s", background: a.status === "active" ? "var(--green, #059669)" : "var(--border, #D8D4CC)" }}>
                    <span style={{ position: "absolute", top: 3, left: a.status === "active" ? 21 : 3, width: 16, height: 16, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 4px rgba(0,0,0,.25)", transition: ".2s" }} />
                  </span>
                </label>
                <button onClick={(e) => { e.stopPropagation(); setDeleteTarget(a); }} style={{ border: "none", background: "transparent", color: faint, cursor: "pointer", fontSize: 12, fontWeight: 600, flexShrink: 0 }}>Delete</button>
              </div>
            );
          })}
        </div>
      )}

      {deleteTarget && (
        <div onClick={() => setDeleteTarget(null)} style={confirmOverlay}>
          <div onClick={(e) => e.stopPropagation()} style={confirmSheet}>
            <h3 style={{ fontSize: 16, fontWeight: 700, color: "var(--text, #111)", margin: "0 0 8px" }}>Delete automation?</h3>
            <p style={{ fontSize: 13.5, color: muted, lineHeight: 1.6, margin: "0 0 18px" }}>
              “{deleteTarget.name || "Untitled automation"}” will be removed and its active enrollments cancelled. This can't be undone.
            </p>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button onClick={() => setDeleteTarget(null)} style={{ border: "1px solid var(--border, #E0DCD2)", background: "var(--surface-2, #fff)", color: muted, cursor: "pointer", borderRadius: 10, padding: "9px 16px", fontSize: 13, fontWeight: 650 }}>Cancel</button>
              <button onClick={confirmDelete} style={{ border: "none", background: "var(--danger, #B91C1C)", color: "#fff", cursor: "pointer", borderRadius: 10, padding: "9px 16px", fontSize: 13, fontWeight: 650 }}>Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function Stat({ value, label }) {
  return (
    <div style={{ minWidth: 60 }}>
      <div style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)", lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 11, color: faint }}>{label}</div>
    </div>
  );
}

function Toast({ note }) {
  return (
    <div style={{ position: "fixed", bottom: 26, left: "50%", transform: "translateX(-50%)", zIndex: 400, background: note.kind === "ok" ? "var(--text, #111)" : "var(--danger, #B91C1C)", color: "#fff", padding: "10px 20px", borderRadius: 999, fontSize: 13, fontWeight: 600, boxShadow: "0 8px 32px rgba(0,0,0,0.25)" }}>{note.text}</div>
  );
}

// ═══════════════════════════ builder ═══════════════════════════
function AutomationBuilder({ initial, segments, segName, listings, autoMatchListings, listingToCampaignProperty, onBack, onSaved }) {
  const [name, setName] = useState(initial.name || "");
  const [approve, setApprove] = useState(initial.approve_before_send !== false);
  // Emoji + status aren't edited in the builder — status is toggled from the list
  // (Active/Paused), a new automation starts as a draft. Carried through on save.
  const emoji = initial.emoji || "🔁";
  const status = initial.status || "draft";
  const [trigger, setTrigger] = useState(() => ({ type: "recurring", everyDays: 90, segmentKey: "list:all", ...(initial.definition?.trigger || {}) }));
  const [steps, setSteps] = useState(() => (Array.isArray(initial.definition?.steps) ? initial.definition.steps : []));
  const [sel, setSel] = useState(null); // { kind:"trigger" } | { framePath, index } (a node)
  const [picker, setPicker] = useState(null); // { framePath, index } insertion target
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState(null);

  const isNew = !initial.id;
  const flash = (kind, text) => { setNote({ kind, text }); setTimeout(() => setNote(null), 2600); };

  const addBlock = (kind) => {
    if (!picker) return;
    const node = DEFAULT_NODE[kind]();
    setSteps((st) => insertInto(st, picker.framePath, picker.index, node));
    setPicker(null);
    setSel({ framePath: picker.framePath, index: picker.index }); // open its config immediately
  };
  const removeNode = (framePath, index) => { setSteps((st) => removeFrom(st, framePath, index)); setSel(null); };
  const patchSelected = (patch) => {
    if (!sel || sel.kind === "trigger") return;
    setSteps((st) => patchNode(st, sel.framePath, sel.index, patch));
  };

  const selectedNode = useMemo(() => {
    if (!sel || sel.kind === "trigger") return null;
    let list = steps;
    for (const f of sel.framePath) { const n = list[f.idx]; list = (n && n[f.branch]) || []; }
    return list[sel.index] || null;
  }, [sel, steps]);

  const save = async () => {
    if (!name.trim()) { flash("err", "Give the automation a name."); return; }
    setBusy(true);
    const payload = { name: name.trim(), emoji, approve_before_send: approve, status, definition: { trigger, steps } };
    try {
      if (isNew) await api.createAutomation(payload);
      else await api.updateAutomation(initial.id, payload);
      onSaved();
    } catch (e) { flash("err", e.message || "Couldn't save."); setBusy(false); }
  };

  return (
    <div>
      {note && <Toast note={note} />}
      {/* Sticky builder header */}
      <div style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 18px", borderRadius: 16, ...card, position: "sticky", top: 8, zIndex: 40, marginBottom: 8, flexWrap: "wrap" }}>
        <button onClick={onBack} aria-label="Back" style={{ width: 36, height: 36, borderRadius: 11, border: "1px solid var(--border, #E0DCD2)", background: "transparent", color: "var(--text, #111)", cursor: "pointer", fontSize: 16, flexShrink: 0 }}>←</button>
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Automation name" style={{ ...inputStyle, flex: 1, minWidth: 160, fontWeight: 650, fontSize: 15 }} />
        <label title="Queue emails for your approval before they send" style={{ display: "flex", alignItems: "center", gap: 7, fontSize: 12.5, color: muted, fontWeight: 600, cursor: "pointer", userSelect: "none" }}>
          <Switch on={approve} onClick={() => setApprove((v) => !v)} />
          Approve before sending
        </label>
        <button onClick={save} disabled={busy} style={{ border: "none", background: busy ? "var(--surface-inset, #E7E3DB)" : GOLD, color: busy ? faint : "#1a1505", cursor: busy ? "default" : "pointer", borderRadius: 10, padding: "9px 18px", fontSize: 13, fontWeight: 700, flexShrink: 0 }}>{busy ? "Saving…" : "Save"}</button>
      </div>

      {/* Canvas */}
      <div style={{ padding: "34px 0 12px", display: "flex", flexDirection: "column", alignItems: "center" }}>
        {/* Trigger node */}
        <FlowCard node={{ kind: "trigger", title: triggerTitle(trigger), sub: triggerSub(trigger, segName) }} selected={sel?.kind === "trigger"} onClick={() => setSel({ kind: "trigger" })} />
        <FlowList steps={steps} framePath={[]} sel={sel} onSelect={(framePath, index) => setSel({ framePath, index })} onInsert={(framePath, index) => setPicker({ framePath, index })} onDelete={removeNode} segName={segName} />
        {/* Trailing insert point for the main line (also the only "+" when the flow is empty). */}
        <Inserter onClick={() => setPicker({ framePath: [], index: steps.length })} />
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12, fontWeight: 700, color: faint, letterSpacing: 1, marginTop: 4, padding: "8px 18px", borderRadius: 999, border: "1px dashed var(--line, #D8D4CC)" }}>● END OF FLOW</div>
      </div>

      {picker && <BlockPicker onPick={addBlock} onClose={() => setPicker(null)} />}
      {sel && (
        <ConfigDrawer
          sel={sel} node={selectedNode} trigger={trigger} setTrigger={setTrigger}
          segments={segments} listings={listings} autoMatchListings={autoMatchListings} listingToCampaignProperty={listingToCampaignProperty}
          onPatch={patchSelected} onClose={() => setSel(null)}
        />
      )}
    </div>
  );
}

// Recursive flow renderer. Each node gets a "+" insert point before it; a cond node
// renders its yes/no branches (each its own nested list), then rejoins the main line.
function FlowList({ steps, framePath, sel, onSelect, onInsert, onDelete, segName }) {
  return (
    <>
      {steps.map((node, i) => (
        <div key={node.id || i} style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
          <Inserter onClick={() => onInsert(framePath, i)} />
          <FlowCard
            node={{ ...node, title: nodeTitle(node), sub: nodeSub(node) }}
            selected={!!sel && sel.kind !== "trigger" && sameFrame(sel.framePath, framePath) && sel.index === i}
            onClick={() => onSelect(framePath, i)}
            onDelete={() => onDelete(framePath, i)}
          />
          {node.kind === "cond" && (
            <>
              <Line />
              <div style={{ display: "flex", gap: 30, alignItems: "flex-start", justifyContent: "center", flexWrap: "wrap" }}>
                {[["yes", "YES ✓", "var(--green, #059669)", "var(--green-soft, #ECFDF5)"], ["no", "NO ✕", "var(--rose, #e11d48)", "var(--rose-soft, #FEECEF)"]].map(([branch, lbl, fg, bg]) => (
                  <div key={branch} style={{ display: "flex", flexDirection: "column", alignItems: "center", minWidth: 180 }}>
                    <span style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: 1, padding: "4px 12px", borderRadius: 999, color: fg, background: bg }}>{lbl}</span>
                    <FlowList steps={node[branch] || []} framePath={[...framePath, { idx: i, branch }]} sel={sel} onSelect={onSelect} onInsert={onInsert} onDelete={onDelete} segName={segName} />
                    <Inserter onClick={() => onInsert([...framePath, { idx: i, branch }], (node[branch] || []).length)} />
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      ))}
    </>
  );
}

const sameFrame = (a, b) => a.length === b.length && a.every((f, i) => f.idx === b[i].idx && f.branch === b[i].branch);

function Line() { return <div style={{ width: 2, height: 16, background: "var(--line, #D8D4CC)" }} />; }

function Inserter({ onClick }) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
      <Line />
      <button onClick={onClick} title="Add block" style={{ width: 26, height: 26, borderRadius: "50%", border: "1.5px dashed var(--line, #C9C4BA)", background: "var(--surface-2, #fff)", color: muted, fontSize: 14, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>＋</button>
      <Line />
    </div>
  );
}

function FlowCard({ node, selected, onClick, onDelete }) {
  const k = KIND[node.kind] || KIND.action;
  return (
    <div onClick={onClick} style={{
      position: "relative", width: node.kind === "trigger" ? 340 : 300, maxWidth: "92vw",
      ...card, padding: "13px 15px", display: "flex", gap: 12, alignItems: "center", cursor: "pointer",
      borderColor: selected ? "var(--accent, #8A6D2F)" : "var(--border, #E8E4DC)",
      boxShadow: selected ? "0 0 0 3px var(--accent-tint, #F3EEE2)" : "var(--shadow-card, 0 1px 3px rgba(0,0,0,0.05))",
    }}>
      <div style={{ width: 38, height: 38, borderRadius: 11, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17, flexShrink: 0, background: "var(--surface-inset, #F3F1EC)" }}>{k.ic}</div>
      <div style={{ minWidth: 0, flex: 1 }}>
        <div style={{ fontSize: 10, fontWeight: 800, letterSpacing: 1.2, textTransform: "uppercase", color: k.accent }}>{k.label}</div>
        <div style={{ fontSize: 13.5, fontWeight: 650, color: "var(--text, #111)", marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{node.title}</div>
        {node.sub ? <div style={{ fontSize: 11.5, color: muted, marginTop: 2, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{node.sub}</div> : null}
      </div>
      {onDelete && (
        <button onClick={(e) => { e.stopPropagation(); onDelete(); }} aria-label="Remove block" style={{ position: "absolute", top: -8, right: -8, width: 22, height: 22, borderRadius: "50%", background: "var(--rose, #e11d48)", color: "#fff", border: "none", fontSize: 11, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1 }}>✕</button>
      )}
    </div>
  );
}

function Switch({ on, onClick }) {
  return (
    <span onClick={(e) => { e.preventDefault(); onClick(); }} style={{ position: "relative", width: 38, height: 21, flexShrink: 0, cursor: "pointer", display: "inline-block" }}>
      <span style={{ position: "absolute", inset: 0, borderRadius: 999, background: on ? "var(--green, #059669)" : "var(--border, #D8D4CC)", transition: ".2s" }}>
        <span style={{ position: "absolute", top: 3, left: on ? 20 : 3, width: 15, height: 15, borderRadius: "50%", background: "#fff", boxShadow: "0 1px 4px rgba(0,0,0,.25)", transition: ".2s" }} />
      </span>
    </span>
  );
}

function BlockPicker({ onPick, onClose }) {
  const items = [
    ["wait", "⏳", "Wait", "Pause for X hours or days"],
    ["cond", "⑂", "Condition", "Yes / no branch on a lead field"],
    ["email", "✉️", "Email", "Template or property digest"],
    ["action", "⚡", "Action", "Tag, status or task for Brandon"],
  ];
  return (
    <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 95 }}>
      <div onClick={(e) => e.stopPropagation()} style={{ position: "fixed", top: "50%", left: "50%", transform: "translate(-50%,-50%)", width: 260, zIndex: 96, ...card, padding: 8, boxShadow: "var(--shadow-pop, 0 24px 80px rgba(0,0,0,0.28))" }}>
        {items.map(([kind, ic, t, d]) => (
          <button key={kind} onClick={() => onPick(kind)} style={{ width: "100%", display: "flex", gap: 11, alignItems: "center", padding: "10px 11px", borderRadius: 11, cursor: "pointer", border: "none", background: "transparent", textAlign: "left" }}
            onMouseEnter={(e) => (e.currentTarget.style.background = "var(--accent-tint, #F3EEE2)")} onMouseLeave={(e) => (e.currentTarget.style.background = "transparent")}>
            <span style={{ width: 32, height: 32, borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 15, background: "var(--surface-inset, #F3F1EC)" }}>{ic}</span>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: "block", fontSize: 13, fontWeight: 650, color: "var(--text, #111)" }}>{t}</span>
              <span style={{ display: "block", fontSize: 11, color: muted }}>{d}</span>
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

// ── config drawer (right side) ──
function ConfigDrawer({ sel, node, trigger, setTrigger, segments, listings, autoMatchListings, listingToCampaignProperty, onPatch, onClose }) {
  const isTrigger = sel.kind === "trigger";
  const k = isTrigger ? KIND.trigger : (KIND[node?.kind] || KIND.action);
  return (
    <>
      <div onClick={onClose} style={{ position: "fixed", inset: 0, zIndex: 98 }} />
      <div style={{ position: "fixed", top: 0, right: 0, width: 400, maxWidth: "94vw", height: "100vh", zIndex: 99, background: "var(--pop-bg, #fff)", borderLeft: "1px solid var(--border, #E6E2DA)", boxShadow: "-20px 0 60px rgba(0,0,0,0.18)", display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "20px 22px", borderBottom: "1px solid var(--border-soft, #EFEBE3)" }}>
          <div style={{ width: 40, height: 40, borderRadius: 12, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18, background: "var(--surface-inset, #F3F1EC)" }}>{k.ic}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <h3 style={{ fontSize: 15, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{isTrigger ? "Trigger" : k.label[0] + k.label.slice(1).toLowerCase()}</h3>
            <p style={{ fontSize: 11.5, color: muted, margin: "2px 0 0" }}>Settings</p>
          </div>
          <button onClick={onClose} aria-label="Close" style={{ border: "none", background: "transparent", color: muted, fontSize: 22, cursor: "pointer", lineHeight: 1 }}>×</button>
        </div>
        <div style={{ flex: 1, overflowY: "auto", padding: "20px 22px", display: "flex", flexDirection: "column", gap: 16 }}>
          {isTrigger ? <TriggerForm trigger={trigger} setTrigger={setTrigger} segments={segments} />
            : node?.kind === "wait" ? <WaitForm node={node} onPatch={onPatch} />
            : node?.kind === "cond" ? <CondForm node={node} onPatch={onPatch} />
            : node?.kind === "email" ? <EmailForm node={node} onPatch={onPatch} listings={listings} autoMatchListings={autoMatchListings} listingToCampaignProperty={listingToCampaignProperty} />
            : node?.kind === "action" ? <ActionForm node={node} onPatch={onPatch} />
            : <p style={{ fontSize: 13, color: muted }}>Select a block.</p>}
        </div>
        <div style={{ padding: "16px 22px", borderTop: "1px solid var(--border-soft, #EFEBE3)" }}>
          <button onClick={onClose} style={{ width: "100%", border: "none", background: GOLD, color: "#1a1505", cursor: "pointer", borderRadius: 10, padding: "10px", fontSize: 13, fontWeight: 700 }}>Done</button>
        </div>
      </div>
    </>
  );
}

function Field({ label, children }) {
  return <div><label style={labelStyle}>{label}</label>{children}</div>;
}

function TriggerForm({ trigger, setTrigger, segments }) {
  const set = (patch) => setTrigger((t) => ({ ...t, ...patch }));
  const segOptions = segments.filter((s) => s.key); // built-in + custom
  return (
    <>
      <Field label="Trigger type">
        <select value={trigger.type} onChange={(e) => set({ type: e.target.value })} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
          {TRIGGER_LABELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
      {trigger.type === "recurring" && (
        <Field label="Every (days)"><input type="number" min={1} value={trigger.everyDays ?? 90} onChange={(e) => set({ everyDays: Number(e.target.value) })} style={inputStyle} /></Field>
      )}
      {(trigger.type === "recurring" || trigger.type === "enters_segment") && (
        <Field label="Segment">
          <select value={trigger.segmentKey || "list:all"} onChange={(e) => set({ segmentKey: e.target.value })} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
            {segOptions.map((s) => <option key={s.key} value={s.key}>{s.name}</option>)}
          </select>
        </Field>
      )}
      {trigger.type === "status_changes" && (
        <Field label="When status becomes">
          <select value={trigger.status || ""} onChange={(e) => set({ status: e.target.value })} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
            <option value="">Pick a status…</option>
            {STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
          </select>
        </Field>
      )}
      {trigger.type === "no_contact" && (
        <Field label="Days without contact"><input type="number" min={1} value={trigger.days ?? 60} onChange={(e) => set({ days: Number(e.target.value) })} style={inputStyle} /></Field>
      )}
      <div style={hint}>💡 A leads are never bulk-mailed — they're hand-managed by Brandon. Automation emails reach only emailable, non-suppressed B/C leads.</div>
    </>
  );
}

function WaitForm({ node, onPatch }) {
  return (
    <>
      <Field label="Wait"><input type="number" min={1} value={node.value ?? 1} onChange={(e) => onPatch({ value: Number(e.target.value) })} style={inputStyle} /></Field>
      <Field label="Unit">
        <select value={node.unit || "days"} onChange={(e) => onPatch({ unit: e.target.value })} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
          <option value="days">days</option><option value="hours">hours</option>
        </select>
      </Field>
    </>
  );
}

function CondForm({ node, onPatch }) {
  const def = fieldDef(node.field) || CONDITION_FIELDS[0];
  const ops = def.ops || ["is"];
  const options = node.field === "status" ? STATUSES.map((v) => ({ value: v, label: v })) : (def.options || []);
  return (
    <>
      <Field label="Lead field">
        <select value={node.field} onChange={(e) => { const f = fieldDef(e.target.value); onPatch({ field: e.target.value, op: (f?.ops || ["is"])[0], value: "" }); }} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
          {CONDITION_FIELDS.map((f) => <option key={f.field} value={f.field}>{f.label}</option>)}
        </select>
      </Field>
      <Field label="Operator">
        <select value={node.op} onChange={(e) => onPatch({ op: e.target.value })} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
          {ops.map((o) => <option key={o} value={o}>{OPERATOR_LABELS[o] || o}</option>)}
        </select>
      </Field>
      <Field label="Value">
        {options.length ? (
          <select value={String(node.value)} onChange={(e) => onPatch({ value: e.target.value })} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
            <option value="">Pick…</option>
            {options.map((o) => <option key={String(o.value)} value={String(o.value)}>{o.label}</option>)}
          </select>
        ) : (
          <input value={node.value ?? ""} onChange={(e) => onPatch({ value: e.target.value })} placeholder={def.type === "number" ? "e.g. 60" : "value"} style={inputStyle} />
        )}
      </Field>
      <div style={hint}>⑂ Leads that match follow the <b>Yes</b> branch; the rest follow <b>No</b>.</div>
    </>
  );
}

const TEMPLATES = [
  ["", "— pick a template —"],
  ["digest", "Property digest (auto-match)"],
  ["welcome", "Welcome · Brandon intro"],
  ["market", "Market update"],
  ["viewing", "Viewing invite"],
];

function EmailForm({ node, onPatch, listings, autoMatchListings, listingToCampaignProperty }) {
  const listingsOn = typeof autoMatchListings === "function" && typeof listingToCampaignProperty === "function";
  const props = Array.isArray(node.properties) ? node.properties : [];
  const setProps = (fn) => onPatch({ properties: fn(props) });
  const autoMatch = () => {
    if (!listingsOn) return;
    const matched = autoMatchListings(listings, { key: "newsletter" }, { limit: 5 }).map(listingToCampaignProperty);
    onPatch({ properties: matched });
  };
  const setProp = (i, key, val) => setProps((ps) => ps.map((p, j) => (j === i ? { ...p, [key]: val } : p)));
  return (
    <>
      <Field label="Template">
        <select value={node.template || ""} onChange={(e) => onPatch({ template: e.target.value })} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
          {TEMPLATES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
      </Field>
      <Field label="Subject"><input value={node.subject || ""} onChange={(e) => onPatch({ subject: e.target.value })} placeholder="e.g. New homes in Quinta do Lago you'll want to see" style={inputStyle} /></Field>
      <Field label="Intro note from Brandon"><textarea value={node.intro || ""} onChange={(e) => onPatch({ intro: e.target.value })} rows={4} placeholder="A short personal note to open the email…" style={{ ...inputStyle, resize: "vertical", lineHeight: 1.6 }} /></Field>
      <div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8, marginBottom: 6 }}>
          <label style={{ ...labelStyle, margin: 0 }}>Properties ({props.length})</label>
          <div style={{ display: "flex", gap: 12 }}>
            {listingsOn && <button onClick={autoMatch} style={linkBtn}>Auto-match</button>}
            <button onClick={() => setProps((ps) => (ps.length >= 5 ? ps : [...ps, { title: "", price: "", location: "", photo: "", link: "" }]))} style={linkBtn} disabled={props.length >= 5}>+ Manual</button>
          </div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {props.map((p, i) => (
            <div key={i} style={{ border: "1px solid var(--border-soft, #ECE8E0)", borderRadius: 10, padding: 10, display: "flex", flexDirection: "column", gap: 7, background: "var(--surface-inset, #FAF8F4)" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: faint }}>Property {i + 1}</span>
                <button onClick={() => setProps((ps) => ps.filter((_, j) => j !== i))} style={{ ...linkBtn, color: faint }}>Remove</button>
              </div>
              <input value={p.title || ""} onChange={(e) => setProp(i, "title", e.target.value)} placeholder="Title" style={inputStyle} />
              <div style={{ display: "flex", gap: 7 }}>
                <input value={p.price || ""} onChange={(e) => setProp(i, "price", e.target.value)} placeholder="Price" style={inputStyle} />
                <input value={p.location || ""} onChange={(e) => setProp(i, "location", e.target.value)} placeholder="Location" style={inputStyle} />
              </div>
              <input value={p.link || ""} onChange={(e) => setProp(i, "link", e.target.value)} placeholder="Listing link (https://…)" style={inputStyle} />
              <input value={p.photo || ""} onChange={(e) => setProp(i, "photo", e.target.value)} placeholder="Photo URL (https://…)" style={inputStyle} />
            </div>
          ))}
        </div>
      </div>
      <div style={hint}>✉️ With “Approve before sending” on, this email waits for your approval in the Automations view before it goes out. Each email carries Brandon's unsubscribe footer.</div>
    </>
  );
}

function ActionForm({ node, onPatch }) {
  return (
    <>
      <Field label="Action type">
        <select value={node.actionType || "tag"} onChange={(e) => onPatch({ actionType: e.target.value })} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
          <option value="tag">Add tag to lead</option>
          <option value="status">Change lead status</option>
          <option value="task">Create task for Brandon</option>
        </select>
      </Field>
      <Field label="Value">
        {node.actionType === "status" ? (
          <select value={node.value || ""} onChange={(e) => onPatch({ value: e.target.value })} style={{ ...inputStyle, cursor: "pointer", ...selectChevron }}>
            <option value="">Pick a status…</option>
            {STATUSES.map((st) => <option key={st} value={st}>{st}</option>)}
          </select>
        ) : (
          <input value={node.value || ""} onChange={(e) => onPatch({ value: e.target.value })} placeholder={node.actionType === "task" ? "e.g. Call this lead about the digest" : "e.g. digest-sent"} style={inputStyle} />
        )}
      </Field>
    </>
  );
}

// ── summaries shown on the flow cards ──
function triggerTitle(t) {
  switch (t.type) {
    case "recurring": return `Every ${t.everyDays || 90} days`;
    case "lead_created": return "Lead created";
    case "enters_segment": return "Lead enters a segment";
    case "status_changes": return "Lead status changes";
    case "no_contact": return `${t.days || 60} days without contact`;
    default: return "Trigger";
  }
}
function triggerSub(t, segName) {
  if (t.type === "recurring" || t.type === "enters_segment") return `Segment: ${segName(t.segmentKey || "list:all")}`;
  if (t.type === "status_changes") return t.status ? `→ ${t.status}` : "Pick a status";
  return "";
}
function nodeTitle(node) {
  switch (node.kind) {
    case "wait": return `Wait ${node.value || 1} ${node.unit || "days"}`;
    case "cond": { const f = fieldDef(node.field); return `${f?.label || node.field || "Condition"} ${OPERATOR_LABELS[node.op] || node.op || ""} ${condValueLabel(node)}`.trim(); }
    case "email": return node.subject || "Email — no subject yet";
    case "action": return node.actionType === "task" ? "Create task for Brandon" : node.actionType === "status" ? "Change lead status" : "Add tag";
    default: return "Block";
  }
}
function nodeSub(node) {
  switch (node.kind) {
    case "email": { const n = (node.properties || []).length; return node.intro ? "Intro + " + (n ? `${n} propert${n === 1 ? "y" : "ies"}` : "no properties") : (n ? `${n} propert${n === 1 ? "y" : "ies"}` : "click to configure"); }
    case "action": return node.value || "click to set a value";
    case "cond": return "click to configure";
    default: return "";
  }
}
function condValueLabel(node) {
  if (node.field === "status") return node.value || "";
  const def = fieldDef(node.field);
  const opt = (def?.options || []).find((o) => String(o.value) === String(node.value));
  return opt ? opt.label : (node.value ?? "");
}

const hint = { fontSize: 11.5, color: muted, lineHeight: 1.5, background: "var(--accent-tint, #F3EEE2)", padding: "11px 13px", borderRadius: 12 };
const linkBtn = { border: "none", background: "transparent", color: "var(--accent, #8A6D2F)", cursor: "pointer", fontSize: 12, fontWeight: 600, padding: 0 };
const confirmOverlay = { position: "fixed", inset: 0, zIndex: 320, background: "var(--overlay, rgba(10,8,6,0.55))", backdropFilter: "blur(6px)", WebkitBackdropFilter: "blur(6px)", display: "flex", alignItems: "center", justifyContent: "center", padding: 16 };
const confirmSheet = { background: "var(--pop-bg, #fff)", border: "1px solid var(--border, #E6E2DA)", borderRadius: 18, boxShadow: "var(--shadow-pop, 0 24px 80px rgba(0,0,0,0.28))", width: "min(400px, 100%)", padding: 24 };

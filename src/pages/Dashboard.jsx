import { useState, useRef, useEffect, useMemo } from "react";
import { GOLD, calendarTriggerStatus, statusRoles } from "../constants";
import { branding, hasFeature } from "../config";
import { t } from "../labels";
import { eventTitle } from "../calendarUtils";
import { relDate, buildMeetingPrefill } from "../utils";
import { computeDedupe } from "../dedupe";
import { computeFollowup, attemptStats, downgradeTarget, downgradeThreshold, ATTEMPT_TITLE, ATTEMPT_TITLE_EMAIL, isAttemptTitle, DOWNGRADE_TITLE, STATUS_CHANGE_TITLE, PREFILLED_NO_ANSWER_NOTE, PREFILLED_NO_ANSWER_NOTE_EMAIL, NO_ANSWER_STATUS, isTerminalStatus, isContactAnchorStatus, statusChangeActionTitle, noAnswerStatusTransition } from "../followups";
import { compareActions } from "../actions";
import { appendNote } from "../notesFormat";
import * as api from "../api";
import Avatar from "../components/Avatar";
import ThemeToggle from "../components/ThemeToggle";
import Sidebar, { SIDEBAR_W, SIDEBAR_W_COLLAPSED } from "../components/Sidebar";
import LoadingTransition from "../components/LoadingTransition";
import { useThemeMode, isBrandonTheme } from "../useTheme";
import LeadDrawer from "../components/LeadDrawer";
import EventModal from "../components/EventModal";
import DashboardTab from "../tabs/DashboardTab";
import LeadsTab from "../tabs/LeadsTab";
import AdsTab from "../tabs/AdsTab";
import TemplatesTab from "../tabs/TemplatesTab";
import EmailsTab from "../tabs/EmailsTab";
import PropertiesTab from "../tabs/PropertiesTab";
import ContentTab from "../tabs/ContentTab";
import NewsletterTab from "../tabs/NewsletterTab";
import AnaTab from "../tabs/AnaTab";
import ConversasTab from "../tabs/ConversasTab";
import RecuperarTab from "../tabs/RecuperarTab";

// Tracks whether the viewport is mobile-width (header switches to a hamburger menu)
function useIsMobile(breakpoint = 640) {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== "undefined" && window.matchMedia(`(max-width: ${breakpoint}px)`).matches
  );
  useEffect(() => {
    const mq = window.matchMedia(`(max-width: ${breakpoint}px)`);
    const handler = (e) => setIsMobile(e.matches);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [breakpoint]);
  return isMobile;
}

export default function Dashboard({ onLogout }) {
  // Subscribe to the theme so a toggle re-renders this whole subtree — the chips
  // and recharts surfaces compute colours in JS from data-theme and must follow
  // the switch. `themed` is true only for brandon (gates the toggle button).
  useThemeMode(); // subscribe: re-render this subtree when the theme is toggled
  const themed = isBrandonTheme();
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(true);
  const [drawerLead, setDrawerLead] = useState(null);
  // Ordered id list behind the open lead (the currently filtered list / pipeline
  // order) so the brandon modal can step prev/next without closing. null = opened
  // without a list (notifications, etc.) → no arrows.
  const [drawerList, setDrawerList] = useState(null);
  // Open a lead, optionally recording the list it came from for modal prev/next.
  const openLead = (lead, list) => {
    setDrawerList(Array.isArray(list) && list.length ? list.map((l) => String(l.id)) : null);
    setDrawerLead(lead);
  };
  const [activeTab, setActiveTab] = useState("dashboard");
  // Deep-link context: a KPI tile on the dashboard opens the Leads tab pre-filtered
  // to its exact segment (brandon drill-down). null = normal (unfiltered) Leads
  // view. Cleared whenever the Leads tab is opened any other way (nav/view-all), so
  // a stale segment never sticks. swplaces never sets one (no KPI tiles).
  const [leadsQuery, setLeadsQuery] = useState(null);
  const [seenLeadIds, setSeenLeadIds] = useState([]);
  const [upcomingEvents, setUpcomingEvents] = useState([]);
  const [calReload, setCalReload] = useState(0);
  const [meetingFlow, setMeetingFlow] = useState(null); // { leadId, prefill } | null
  const [links, setLinks] = useState([]); // lead-merge links (dedupe feature)
  const [actions, setActions] = useState([]); // per-lead next-action tasks
  const [archivedIds, setArchivedIds] = useState(() => new Set()); // hidden lead ids (archive feature)
  const [emailSuppressedIds, setEmailSuppressedIds] = useState(() => new Set()); // unsubscribed lead ids (emails feature)
  const [downgradeToast, setDowngradeToast] = useState(null); // { id, from, to, attempts, prevNotes } | null
  const downgradeToastTimer = useRef(null);
  useEffect(() => () => clearTimeout(downgradeToastTimer.current), []);
  const calendarOn = hasFeature("calendar"); // false clients skip the whole calendar flow
  const dedupeOn = hasFeature("dedupe"); // false clients: zero dedupe UI / no link fetch
  const actionsOn = hasFeature("actions"); // false clients: no fetch, no actions UI
  const archiveOn = hasFeature("archive"); // false clients: no fetch, nothing archived
  const followupCadenceOn = hasFeature("followupCadence"); // false clients: no Due-today panel / drawer fields
  const emailsOn = hasFeature("emailsEnabled"); // false clients: no Emails tab, no suppression fetch, no unsubscribed badge

  const [notifOpen, setNotifOpen] = useState(false);
  const notifRef = useRef(null);
  useEffect(() => {
    const h = e => { if (notifRef.current && !notifRef.current.contains(e.target)) setNotifOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  const isMobile = useIsMobile();
  // brandon swaps the top nav for a fixed left sidebar on wide viewports (≥768px);
  // below that it falls back to the existing top-bar + hamburger. swplaces always
  // uses the top nav (showSidebar stays false → byte-identical). `headerMobile`
  // lets the shared header show its hamburger for brandon up to 768px while
  // swplaces keeps its own 640px switch.
  const isNarrow = useIsMobile(768);
  const showSidebar = themed && !isNarrow;
  const headerMobile = themed ? isNarrow : isMobile;
  const [collapsed, setCollapsed] = useState(() => {
    try { return localStorage.getItem("brandon.sidebarCollapsed") === "1"; } catch { return false; }
  });
  const toggleCollapsed = () => setCollapsed((c) => {
    const n = !c;
    try { localStorage.setItem("brandon.sidebarCollapsed", n ? "1" : "0"); } catch { /* ignore */ }
    return n;
  });
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);
  useEffect(() => {
    const h = e => { if (menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);

  // Load leads from Google Sheets on mount
  useEffect(() => {
    let active = true;
    api.getLeads()
      .then(data => { if (active) setLeads(data); })
      .catch(() => { if (active) setLeads([]); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  // Lead-merge links (dedupe feature). Fetched once; refreshed optimistically on
  // merge/unmerge. Off clients never fetch → no links → computeDedupe is a no-op.
  useEffect(() => {
    if (!dedupeOn) return;
    let active = true;
    api.getLeadLinks().then((data) => { if (active) setLinks(Array.isArray(data) ? data : []); });
    return () => { active = false; };
  }, [dedupeOn]);

  // Per-lead actions (next-action tracking). Off clients never fetch.
  useEffect(() => {
    if (!actionsOn) return;
    let active = true;
    api.getActions().then((d) => { if (active) setActions(Array.isArray(d) ? d : []); }).catch(() => { if (active) setActions([]); });
    return () => { active = false; };
  }, [actionsOn]);

  // Archived lead ids (hide-without-delete). Off clients never fetch → empty set
  // → every lead stays visible (byte-identical to no archive feature).
  useEffect(() => {
    if (!archiveOn) return;
    let active = true;
    api.getArchived().then((ids) => { if (active) setArchivedIds(new Set((ids || []).map(String))); }).catch(() => {});
    return () => { active = false; };
  }, [archiveOn]);

  // Unsubscribed (email-suppressed) lead ids — powers the "unsubscribed" badge on
  // leads. Off clients never fetch → empty set → no badge (byte-identical).
  useEffect(() => {
    if (!emailsOn) return;
    let active = true;
    api.getEmailSuppression().then((ids) => { if (active) setEmailSuppressedIds(new Set((ids || []).map(String))); }).catch(() => {});
    return () => { active = false; };
  }, [emailsOn]);

  // Apply links at read time: fold secondaries into their primary, flag detected
  // duplicates. When the feature is off this is a pass-through (byte-identical).
  const { displayLeads, enrichedById, candidatesByLead } = useMemo(() => {
    if (!dedupeOn) return { displayLeads: leads, enrichedById: null, candidatesByLead: null };
    // Archived leads are kept in displayLeads (enriched) but dropped from the
    // dedupe candidate surface; the partition below splits active vs archived.
    return computeDedupe(leads, links, archiveOn ? archivedIds : undefined);
  }, [dedupeOn, leads, links, archiveOn, archivedIds]);

  // Split the display list into what's shown (active) and what's hidden
  // (archived). Everything downstream — lists, stats, actions, dedupe — reads the
  // ACTIVE list, so archiving a lead removes it everywhere at once. When the
  // feature is off (or nothing is archived) active === displayLeads (no-op).
  const { activeLeads, archivedLeads } = useMemo(() => {
    if (!archiveOn || archivedIds.size === 0) return { activeLeads: displayLeads, archivedLeads: [] };
    const active = [], archived = [];
    for (const l of displayLeads) (archivedIds.has(String(l.id)) ? archived : active).push(l);
    return { activeLeads: active, archivedLeads: archived };
  }, [archiveOn, archivedIds, displayLeads]);

  // Actions joined to the DISPLAY leads: a Map (display lead id → { pending, next })
  // for the row column / drawer, and a flat [{ action, lead }] for the dashboard
  // card. A merged lead aggregates its secondaries' actions under the primary.
  // actionItems is still returned (kept for any other consumer) but the dashboard
  // now surfaces actions through the single Today panel, so only actionsView is read.
  const { actionsView } = useMemo(() => {
    if (!actionsOn) return { actionsView: null, actionItems: [] };
    const pendingByRawId = new Map();
    // Completed status-change markers (brandon followup cadence) → the per-lead
    // "contact log" shown in the drawer. Deleting one reverts its cadence anchor.
    const logByRawId = new Map();
    for (const a of actions) {
      if (!a.done) {
        const arr = pendingByRawId.get(String(a.lead_id)) || [];
        arr.push(a); pendingByRawId.set(String(a.lead_id), arr);
      } else if (followupCadenceOn && String(a.title || "").startsWith(STATUS_CHANGE_TITLE)) {
        const arr = logByRawId.get(String(a.lead_id)) || [];
        arr.push(a); logByRawId.set(String(a.lead_id), arr);
      }
    }
    const byDue = (x, y) => compareActions(x, y); // shared order: due_at, then created_at, id
    // Newest-first for the contact log (by done_at, then created_at).
    const logMs = (a) => new Date(a.done_at || a.created_at || 0).getTime() || 0;
    const byRecent = (x, y) => logMs(y) - logMs(x);
    const view = new Map();
    const leadByAnyId = new Map();
    // Built over ACTIVE leads only, so an archived lead's pending actions vanish
    // from the row column, the drawer and the dashboard card (never deleted —
    // they reappear on unarchive when the lead returns to the active list).
    for (const lead of activeLeads) {
      leadByAnyId.set(String(lead.id), lead);
      const secIds = (lead.mergedSecondaries || []).map((s) => String(s.lead.id));
      for (const sid of secIds) leadByAnyId.set(sid, lead);
      const allIds = [String(lead.id), ...secIds];
      const pending = allIds.flatMap((id) => pendingByRawId.get(id) || []).sort(byDue);
      const contactLog = followupCadenceOn ? allIds.flatMap((id) => logByRawId.get(id) || []).sort(byRecent) : [];
      view.set(String(lead.id), { pending, next: pending[0] || null, contactLog });
    }
    const items = [];
    for (const a of actions) {
      if (a.done) continue;
      const lead = leadByAnyId.get(String(a.lead_id));
      if (lead) items.push({ action: a, lead });
    }
    return { actionsView: view, actionItems: items };
  }, [actionsOn, followupCadenceOn, actions, activeLeads]);

  // Derived follow-up cadence (brandon only). For each active lead compute its
  // follow-up state from notes/actions/creation/classification (nothing stored,
  // no new fetch — reuses the actions already loaded). `followupsView` (id → state)
  // feeds the drawer; `dueList` ([{lead, fu}], sorted) feeds the Due-today panel.
  // Off clients: null/[] → zero new UI, no computation.
  const { followupsView, dueList } = useMemo(() => {
    if (!followupCadenceOn) return { followupsView: null, dueList: [] };
    const actionsByRawId = new Map();
    for (const a of actions) {
      const arr = actionsByRawId.get(String(a.lead_id)) || [];
      arr.push(a); actionsByRawId.set(String(a.lead_id), arr);
    }
    const view = new Map();
    const due = [];
    for (const lead of activeLeads) {
      const ids = [String(lead.id), ...(lead.mergedSecondaries || []).map((s) => String(s.lead.id))];
      const acts = ids.flatMap((id) => actionsByRawId.get(id) || []);
      const fu = computeFollowup(lead, acts);
      view.set(String(lead.id), fu);
      if (fu.isOverdue || fu.isDueToday) due.push({ lead, fu });
    }
    // Ordering: overdue before today; across different due days, most overdue
    // first (today rows tie). Then, WITHIN the same due date, rows whose date comes
    // from a scheduled action (overridden) sort first by that action's due time
    // ascending — so the order matches the Actions card exactly — and the rest sort
    // by classification (A → B → C → classify/none).
    const classRank = (c) => (c === "A" ? 0 : c === "B" ? 1 : c === "C" ? 2 : 3);
    due.sort((x, y) => {
      const a = x.fu, b = y.fu;
      if (a.isOverdue !== b.isOverdue) return a.isOverdue ? -1 : 1;        // overdue first
      if (a.daysOverdue !== b.daysOverdue) return b.daysOverdue - a.daysOverdue; // more overdue first (today ties)
      // same due date from here:
      if (!!a.overridden !== !!b.overridden) return a.overridden ? -1 : 1; // scheduled-action rows first
      if (a.overridden && b.overridden) return compareActions(a.nextAction, b.nextAction); // SAME comparator as the Actions card (due time, then created_at, id)
      return classRank(a.classification) - classRank(b.classification);    // rest by classification
    });
    return { followupsView: view, dueList: due };
  }, [followupCadenceOn, actions, activeLeads]);

  // Pending next actions rendered as dashboard-calendar events (brandon). Derived
  // at render time from the already-loaded actions — no new storage/fetch. Each
  // pending action (with a due date, joined to an active, non-archived lead) becomes
  // exactly one timed event; completed/deleted actions and archived leads drop out.
  // `calendar_event_id` (if ever set) means a real calendar event already exists →
  // skip to avoid duplicating. Shown once; derived events are display-only.
  const calendarActionEvents = useMemo(() => {
    if (!followupCadenceOn || !calendarOn) return [];
    const leadByAnyId = new Map();
    for (const lead of activeLeads) {
      leadByAnyId.set(String(lead.id), lead);
      for (const s of (lead.mergedSecondaries || [])) leadByAnyId.set(String(s.lead.id), lead);
    }
    const evs = [];
    for (const a of actions) {
      if (!a || a.done || !a.due_at || a.calendar_event_id) continue;
      const lead = leadByAnyId.get(String(a.lead_id));
      if (!lead) continue;
      const start = new Date(a.due_at);
      if (isNaN(start.getTime())) continue;
      const name = lead.name || lead.email || "—";
      evs.push({
        id: `na:${a.id}`,
        title: `${name} — ${a.title}`,
        start: start.toISOString(),
        end: new Date(start.getTime() + 30 * 60000).toISOString(),
        allDay: false,
        readOnly: false,
        derived: true,
      });
    }
    return evs;
  }, [followupCadenceOn, calendarOn, actions, activeLeads]);

  // Upcoming Google Calendar events (next 30 days) for the notifications panel.
  // The full calendar lives on the Dashboard tab; this is just the heads-up feed.
  useEffect(() => {
    if (!calendarOn) { setUpcomingEvents([]); return; } // no calendar → no fetch
    let active = true;
    const now = new Date();
    const in30 = new Date(now.getTime() + 30 * 86400000);
    api.getCalendarEvents(now.toISOString(), in30.toISOString())
      .then(data => { if (active) setUpcomingEvents(data.events || []); })
      .catch(() => { if (active) setUpcomingEvents([]); });
    return () => { active = false; };
  }, [calReload, calendarOn]);

  // Edit lead details (from the drawer). Optimistic, persists via PATCH, and
  // reconciles with the server row. Returns {ok} so the drawer can show errors
  // without discarding the user's typed values.
  // Log a completed system action when the user sets a "real contact" status, so the
  // cadence re-anchors to now (next follow-up = now + A7/B28/C75). Completed at
  // creation → never a pending task; a system action → never a Google event. Nothing
  // else is stored, so deleting this action from the lead's contact log reverts the
  // anchor (the undo path for an accidental status change). Best-effort: a failed log
  // never blocks the status change. brandon-only (followupCadence).
  const anchorStatusContact = (leadId, status) => {
    if (!followupCadenceOn || !isContactAnchorStatus(status)) return;
    const id = String(leadId);
    (async () => {
      try {
        const created = await api.createAction({ lead_id: id, title: statusChangeActionTitle(status), due_at: new Date().toISOString(), description: "" });
        const done = await api.updateAction(created.id, { done: true });
        setActions(xs => [...xs, done]);
      } catch (e) { console.warn("status-anchor action failed (status still changed):", e?.message || e); }
    })();
  };
  const updateLead = async (id, fields) => {
    const snapshot = leads;
    setLeads(ls => ls.map(l => String(l.id) === String(id) ? { ...l, ...fields } : l));
    try {
      const res = await api.updateLead(id, fields);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const updated = await res.json();
      setLeads(ls => ls.map(l => String(l.id) === String(id) ? { ...l, ...updated } : l));
      // Drawer status edits persist through here (discrete { status } patch). Anchor
      // the cadence on a real-contact status; no-op for every other field/status.
      if (fields && isContactAnchorStatus(fields.status)) anchorStatusContact(id, fields.status);
      return { ok: true };
    } catch (e) {
      setLeads(snapshot); // revert on failure
      return { ok: false, error: e?.message || t("err_generic") };
    }
  };
  // Bulk-apply suggested classifications. Writes each through the normal path
  // (Meta → sheet column, Supabase → column). A Meta tab that lacks the
  // classification column silently ignores the write and returns the row
  // unchanged — detected by comparing the returned value, counted as "skipped".
  // Returns { applied, skipped } for the caller's result dialog.
  const applyClassifications = async (pairs) => {
    let applied = 0, skipped = 0;
    for (const { id, value } of pairs || []) {
      try {
        const res = await api.updateLead(id, { classification: value });
        if (!res.ok) { skipped++; continue; }
        const updated = await res.json();
        if (String(updated.classification || "") === String(value)) {
          applied++;
          setLeads(ls => ls.map(l => String(l.id) === String(id) ? { ...l, ...updated } : l));
        } else {
          skipped++; // tab has no classification column → not persisted
        }
      } catch { skipped++; }
    }
    return { applied, skipped };
  };
  // Quick status change (from the row dropdowns) — optimistic, best-effort.
  const updateStatus = (id, status) => {
    setLeads(leads.map(l => l.id === id ? { ...l, status } : l));
    api.updateLead(id, { status }).catch(() => {});
    // List-dropdown + meeting-flow status changes flow through here; anchor the
    // cadence when the new status counts as real contact (no-op otherwise).
    anchorStatusContact(id, status);
  };
  // Status change with smart actions. When calendar is enabled, selecting the
  // client's meeting status (config: calendarTriggerStatus) first opens the event
  // form (pre-filled from the lead); the status is only applied once the event is
  // created (or the user confirms on cancel). Calendar-less clients just set it.
  const changeStatus = (lead, status) => {
    if (calendarOn && status === calendarTriggerStatus) {
      setMeetingFlow({ leadId: lead.id, prefill: buildMeetingPrefill(lead) });
    } else {
      updateStatus(lead.id, status);
    }
  };
  // Opened from the LeadDrawer with its current edited values.
  const requestMeeting = (leadLike) => setMeetingFlow({ leadId: leadLike.id, prefill: buildMeetingPrefill(leadLike) });
  // Delete a lead: persist, then drop it from the list on success
  const deleteLead = async (id) => {
    try {
      const res = await api.deleteLead(id);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setLeads(ls => ls.filter(l => String(l.id) !== String(id)));
      return true;
    } catch {
      return false;
    }
  };
  // Manually create a lead (source "Manual"); zone folded into notes (no column)
  const addLead = async (f) => {
    const zone = (f.zone || "").trim();
    const baseNotes = (f.notes || "").trim();
    const notes = zone ? `${baseNotes}${baseNotes ? "\n" : ""}Zona: ${zone}` : baseNotes;
    const payload = {
      id: String(Date.now()),
      name: (f.name || "").trim(),
      email: (f.email || "").trim(),
      phone: (f.phone || "").trim(),
      budget: (f.budget || "").trim(),
      intention: (f.intention || "").trim(),
      source: "Manual",
      status: statusRoles.new,
      date: new Date().toISOString().slice(0, 10),
      notes,
    };
    try {
      const res = await api.addLead(payload);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const created = await res.json();
      setLeads(ls => [created, ...ls]);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e?.message || t("err_generic") };
    }
  };

  // Merge two records into one (link-based, reversible). primaryId keeps the
  // status/classification/notes; secondaryId is folded away everywhere.
  const mergeLeads = async (primaryId, secondaryId) => {
    try {
      const link = await api.createLeadLink(primaryId, secondaryId);
      setLinks(ls => [...ls.filter(l => String(l.secondary_id) !== String(secondaryId)), link]);
      // If the open drawer was the record just folded in, switch it to the primary
      // (which is resolved to its enriched/merged view) so nothing "disappears".
      setDrawerLead(cur => {
        if (!cur) return cur;
        if (String(cur.id) !== String(secondaryId)) return cur;
        return leads.find(l => String(l.id) === String(primaryId)) || cur;
      });
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e?.message || t("err_generic") };
    }
  };
  // Unmerge: delete the link → both records reappear independently.
  const unmergeLink = async (linkId) => {
    try {
      await api.deleteLeadLink(linkId);
      setLinks(ls => ls.filter(l => String(l.id) !== String(linkId)));
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e?.message || t("err_generic") };
    }
  };

  // ── Lead actions (next-action tracking) ──
  // Convert an action's stored UTC due_at into the naive Europe/Lisbon wall-clock
  // the follow-ups endpoint expects ("YYYY-MM-DDTHH:mm"), so the Google event lands
  // at the same wall-clock the user picked, regardless of server TZ.
  const lisbonNaive = (iso) => {
    const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Lisbon", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).formatToParts(new Date(iso));
    const g = (k) => parts.find((p) => p.type === k)?.value || "";
    let hh = g("hour"); if (hh === "24") hh = "00";
    return `${g("year")}-${g("month")}-${g("day")}T${hh}:${g("minute")}`;
  };
  const leadForEvent = (leadId) =>
    (dedupeOn && enrichedById && enrichedById.get(String(leadId))) ||
    leads.find((l) => String(l.id) === String(leadId)) || null;
  // Attempt + downgrade + status-change marker actions must NEVER get a calendar
  // event (the status-change action is also completed-at-creation, so createAction's
  // !a.done guard already skips it — this keeps the convention explicit).
  const isSystemAction = (title) => isAttemptTitle(title) || String(title || "").startsWith(DOWNGRADE_TITLE) || String(title || "").startsWith(STATUS_CHANGE_TITLE);

  const createAction = async (payload) => {
    try {
      const a = await api.createAction(payload);
      setActions(xs => [...xs, a]);
      // Best-effort: mirror a user-created scheduled action to Google Calendar, like
      // the legacy scheduler did (reuses /api/follow-ups). Store the event id so the
      // derived dashboard event skips it (no double-show). Never blocks the action.
      if (followupCadenceOn && calendarOn && a && a.id && a.due_at && !a.done && !isSystemAction(a.title)) {
        try {
          const lead = leadForEvent(a.lead_id);
          const name = lead ? (lead.name || lead.email || "Lead") : "Lead";
          const ev = await api.scheduleFollowUp({
            summary: `${name} — ${a.title}`,
            leadId: String(a.lead_id || ""),
            name,
            phone: lead?.phone || "",
            email: lead?.email || "",
            datetime: lisbonNaive(a.due_at),
            note: a.description || "",
          });
          if (ev?.id) {
            const updated = await api.updateAction(a.id, { calendar_event_id: String(ev.id) });
            setActions(xs => xs.map(x => String(x.id) === String(a.id) ? (updated?.id ? updated : { ...x, calendar_event_id: String(ev.id) }) : x));
          }
          setCalReload(r => r + 1);
        } catch (e) { console.warn("next-action calendar event failed (action saved anyway):", e?.message || e); }
      }
      return { ok: true };
    } catch (e) { return { ok: false, error: e?.message || t("err_generic") }; }
  };
  const editAction = async (id, fields) => {
    try {
      const a = await api.updateAction(id, fields);
      setActions(xs => xs.map(x => String(x.id) === String(id) ? a : x));
      return { ok: true };
    } catch (e) { return { ok: false, error: e?.message || t("err_generic") }; }
  };
  // Delete an action's linked Google event, best-effort (ignore if already gone).
  const deleteLinkedEvent = (action) => {
    if (action && action.calendar_event_id && calendarOn) {
      api.deleteEvent(action.calendar_event_id).then(() => setCalReload(r => r + 1)).catch((e) => console.warn("calendar event delete failed:", e?.message || e));
    }
  };
  // Mark done (the drawer also appends a "✓ {title}" entry to the notes history).
  // Completing removes the mirrored calendar event (the touch is done).
  const completeAction = async (id) => {
    deleteLinkedEvent(actions.find(x => String(x.id) === String(id)));
    return editAction(id, { done: true });
  };
  const removeAction = async (id) => {
    if (!window.confirm(t("na_delete_confirm"))) return { ok: false };
    try {
      deleteLinkedEvent(actions.find(x => String(x.id) === String(id)));
      await api.deleteAction(id);
      setActions(xs => xs.filter(x => String(x.id) !== String(id)));
      return { ok: true };
    } catch (e) { return { ok: false, error: e?.message || t("err_generic") }; }
  };

  // ── "No answer" one-click log + auto-downgrade (brandon followup cadence) ──
  // Atomic for the user: appends the prefilled no-answer note AND logs a completed
  // attempt-action (the structured counter source). Then, on the 4th attempt since the
  // last real contact, sends ANY non-terminal lead (A, B or unclassified) straight to
  // classification C, with a note in history and an undoable toast. All derived —
  // nothing new is stored.
  const leadIdsOf = (lead) => [String(lead.id), ...((lead.mergedSecondaries || []).map((s) => String(s.lead.id)))];
  const fmt = (tpl, vars) => Object.keys(vars).reduce((s, k) => s.replaceAll(`{${k}}`, vars[k]), tpl);
  // Shared "No answer" one-click log for BOTH buttons (call / email). `kind` picks the
  // attempt-action title + the prefilled journal note; everything else (status
  // transition, counter, auto-downgrade) is identical. A call + an email on the same
  // day count as ONE round — the engine de-dupes attempts by Lisbon day (attemptStats).
  const logNoAnswerAttempt = async (leadId, kind = "call") => {
    const id = String(leadId);
    const lead = (dedupeOn && enrichedById && enrichedById.get(id)) || activeLeads.find(l => String(l.id) === id) || leads.find(l => String(l.id) === id);
    if (!lead) return { ok: false };
    const ids = leadIdsOf(lead);
    const attemptTitle = kind === "email" ? ATTEMPT_TITLE_EMAIL : ATTEMPT_TITLE;
    const attemptNote = kind === "email" ? PREFILLED_NO_ANSWER_NOTE_EMAIL : PREFILLED_NO_ANSWER_NOTE;
    // 1. prefilled note (persisted via the normal PATCH flow). If the lead is still
    // "New", this click IS the first contact attempt → transition it to the no-answer
    // status in the SAME patch (atomic; avoids a racing second write). Any other
    // status is left unchanged. The no-answer status is not a contact anchor, so this
    // never logs a status-change action.
    const notesWithAttempt = appendNote(lead.manual_notes || "", attemptNote);
    const transition = noAnswerStatusTransition(lead.status, { newStatus: statusRoles.new, noAnswerStatus: NO_ANSWER_STATUS });
    const leadPatch = { manual_notes: notesWithAttempt };
    if (transition) leadPatch.status = transition;
    await updateLead(id, leadPatch);
    // 2. completed attempt-action (create, then mark done).
    let acts = actions.filter(a => ids.includes(String(a.lead_id)));
    try {
      const created = await api.createAction({ lead_id: id, title: attemptTitle, due_at: new Date().toISOString(), description: "" });
      const done = await api.updateAction(created.id, { done: true });
      setActions(xs => [...xs, done]);
      acts = [...acts, done];
    } catch { /* note already saved; attempt logging best-effort */ }
    // 3. auto-downgrade at threshold → straight to C, on ANY non-terminal status
    // (attempts are counted on any non-terminal status). C leads map to target=null
    // (terminal for the chain), so they never re-trigger; terminal statuses are
    // excluded outright.
    const target = downgradeTarget(lead.classification);
    const threshold = downgradeThreshold(lead.classification);
    if (!isTerminalStatus(lead.status) && target && threshold) {
      const { attempts } = attemptStats({ ...lead, manual_notes: notesWithAttempt }, acts, lead.classification);
      if (attempts >= threshold) {
        const note = fmt(t("fu_downgrade_note"), { to: target, n: attempts });
        const notesWithDowngrade = appendNote(notesWithAttempt, note);
        await updateLead(id, { manual_notes: notesWithDowngrade, classification: target });
        // Structured downgrade marker (anchors the attempts counter; the note above
        // is journal-only). Completed action, created AFTER the triggering attempt so
        // it sorts after it → the new chain starts at 0.
        try {
          const dg = await api.createAction({ lead_id: id, title: `${DOWNGRADE_TITLE} → ${target}`, due_at: new Date().toISOString(), description: `after ${attempts} no-answer attempts` });
          const dgDone = await api.updateAction(dg.id, { done: true });
          setActions(xs => [...xs, dgDone]);
        } catch { /* best-effort; the journal note still records it */ }
        clearTimeout(downgradeToastTimer.current);
        setDowngradeToast({ id, from: lead.classification, to: target, attempts, prevNotes: notesWithAttempt });
        downgradeToastTimer.current = setTimeout(() => setDowngradeToast(null), 8000);
      }
    }
    return { ok: true };
  };
  // Two buttons, one counter: 📞 call and ✉️ email (same-day = one round).
  const logNoAnswer = (leadId) => logNoAnswerAttempt(leadId, "call");
  const logNoAnswerEmail = (leadId) => logNoAnswerAttempt(leadId, "email");
  // Undo the last auto-downgrade: restore classification + the pre-downgrade notes
  // (removes the downgrade note; the attempt + its note stay).
  const undoDowngrade = async () => {
    const info = downgradeToast;
    if (!info) return;
    clearTimeout(downgradeToastTimer.current);
    setDowngradeToast(null);
    await updateLead(info.id, { classification: info.from, manual_notes: info.prevNotes });
  };
  // Deleting a prefilled "no answer" note from the drawer history also removes its
  // paired attempt-action (nearest attempt by timestamp), so the dots decrease.
  // Deleting a normal note never reaches here (the drawer only calls this for the
  // prefilled text). Downgrade/other notes never touch actions.
  const deleteAttemptForNote = async (leadId, noteStamp) => {
    const id = String(leadId);
    const lead = (dedupeOn && enrichedById && enrichedById.get(id)) || activeLeads.find(l => String(l.id) === id) || leads.find(l => String(l.id) === id);
    if (!lead) return;
    const ids = leadIdsOf(lead);
    const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}):(\d{2})$/.exec(noteStamp || "");
    const noteMs = m ? Date.UTC(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]) : Date.now();
    const attempts = actions.filter(a => a && a.done && isAttemptTitle(a.title) && ids.includes(String(a.lead_id)));
    if (!attempts.length) return;
    let best = null, bestDiff = Infinity;
    for (const a of attempts) {
      const ms = new Date(a.done_at || a.created_at).getTime();
      const diff = Math.abs((isNaN(ms) ? 0 : ms) - noteMs);
      if (diff < bestDiff) { bestDiff = diff; best = a; }
    }
    if (!best) return;
    try {
      await api.deleteAction(best.id);
      setActions(xs => xs.filter(x => String(x.id) !== String(best.id)));
    } catch { /* best-effort */ }
  };

  // ── Archive (hide without deleting) ── Optimistic. Archiving a merged primary
  // archives the whole composite (its id is the primary's); unarchive restores it
  // (and its actions + dedupe eligibility, since active === visible everywhere).
  const archiveLead = async (id) => {
    try {
      await api.addArchived(id);
      setArchivedIds(s => { const n = new Set(s); n.add(String(id)); return n; });
      return { ok: true };
    } catch (e) { return { ok: false, error: e?.message || t("err_generic") }; }
  };
  const unarchiveLead = async (id) => {
    try {
      await api.removeArchived(id);
      setArchivedIds(s => { const n = new Set(s); n.delete(String(id)); return n; });
      return { ok: true };
    } catch (e) { return { ok: false, error: e?.message || t("err_generic") }; }
  };

  // Notifications / stats read the ACTIVE list so merged secondaries never
  // double-count and archived leads never show (identical to `leads` when both
  // dedupe and archive are off).
  const newLeads = activeLeads.filter(l => l.status === statusRoles.new);
  const unseenNewLeads = newLeads.filter(l => !seenLeadIds.includes(l.id));
  const upcomingMeetings = upcomingEvents.slice(0, 3); // already future, sorted by start
  const notContacted = activeLeads.filter(l => {
    const diff = Math.floor((new Date() - new Date(l.date)) / 86400000);
    return l.status === statusRoles.new && diff >= 2;
  });

  // Opening the popup no longer auto-marks notifications as seen.
  const toggleNotifications = () => setNotifOpen(o => !o);
  // Mark a single lead notification as seen
  const markSeen = (id) => setSeenLeadIds(prev => prev.includes(id) ? prev : [...prev, id]);
  // Mark every current new lead as seen
  const markAllSeen = () => setSeenLeadIds(prev => Array.from(new Set([...prev, ...newLeads.map(l => l.id)])));
  // Promote a conversation into a lead, then jump to it in the Leads tab.
  const convertToLead = async (conv) => {
    try {
      const { lead } = await api.convertToLead({ contactId: conv.contact_id, name: conv.name, username: conv.username });
      if (!lead) throw new Error("sem lead");
      setLeads(ls => ls.some(l => String(l.id) === String(lead.id))
        ? ls.map(l => String(l.id) === String(lead.id) ? lead : l)
        : [lead, ...ls]);
      selectTab("leads");
      setDrawerLead(lead);
      return { ok: true };
    } catch (e) {
      return { ok: false, error: e?.message || t("err_generic") };
    }
  };

  // Only tabs whose feature flag is true render (nav + content). shownTab
  // falls back to the first enabled tab if activeTab points at a disabled one
  // (stale state / direct link) instead of rendering it.
  const ALL_TABS = [["dashboard", "Dashboard"], ["leads", "Leads"], ["ads", "Ads"], ["emails", "Emails"], ["properties", "Properties"], ["content", "Content"], ["templates", "Templates"], ["conversas", "Conversas"], ["recuperar", "Recuperar conversas"], ["newsletter", "Newsletter"], ["ana", "Testar Ana"]];
  // A tab key usually IS its feature flag; the "ads" tab is gated by the
  // adsInsights flag, "emails" by emailsEnabled and "properties" by
  // propertiesEnabled (the tab keys stay short so URLs/labels read naturally).
  const TAB_FEATURE = { ads: "adsInsights", emails: "emailsEnabled", properties: "propertiesEnabled", content: "contentEnabled" };
  const tabFeature = (key) => TAB_FEATURE[key] || key;
  const tabs = ALL_TABS.filter(([key]) => hasFeature(tabFeature(key)));
  const shownTab = hasFeature(tabFeature(activeTab)) ? activeTab : (tabs[0]?.[0] || "dashboard");

  // Tab navigation. Any ordinary tab switch clears a pending Leads deep-link so a
  // previously-clicked KPI segment never leaks into a later manual visit.
  const selectTab = (tab) => { setLeadsQuery(null); setActiveTab(tab); };
  // KPI drill-down: open the Leads tab pre-filtered to one segment (brandon only).
  const openLeadsFiltered = (query) => { setLeadsQuery(query || null); setActiveTab("leads"); };
  // Stable key so LeadsTab re-initialises its filters from a NEW deep-link, but
  // doesn't remount between ordinary visits (query null → key "none").
  const leadsQueryKey = leadsQuery ? JSON.stringify(leadsQuery) : "none";

  // Notifications panel: full-width sheet on mobile (never clipped), anchored dropdown on desktop
  const notifPanelStyle = headerMobile
    ? { position: "fixed", top: "calc(60px + env(safe-area-inset-top))", left: 12, right: 12, zIndex: 200, background: "var(--pop-bg, white)", border: "1px solid var(--border, transparent)", borderRadius: 16, overflow: "hidden", boxShadow: "var(--shadow-pop, 0 12px 48px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.06))" }
    : { position: "absolute", top: "calc(100% + 10px)", right: 0, zIndex: 200, background: "var(--pop-bg, white)", border: "1px solid var(--border, transparent)", borderRadius: 16, width: 320, overflow: "hidden", boxShadow: "var(--shadow-pop, 0 12px 48px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.06))" };

  // The notifications panel body — extracted so it can live in the header dropdown
  // (top-nav) OR the sidebar popover (brandon wide). Identical markup either place.
  const notifPanelInner = (
    <>
      <div style={{ padding: "16px 18px 12px", borderBottom: "1px solid var(--border-soft, #F0F0F0)", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <p style={{ fontSize: 14, fontWeight: 700, color: "var(--text, #111)", margin: 0 }}>{t("notif_title")}</p>
        <span style={{ fontSize: 11, color: "var(--text-muted, #888)" }}>{newLeads.length + upcomingMeetings.length} {t("notif_new_suffix")}</span>
      </div>
      {newLeads.length > 0 && (
        <div>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "12px 18px 6px" }}>
            <p style={{ fontSize: 10, color: "var(--text-faint, #AAA)", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 600, margin: 0 }}>{t("notif_new_leads")}</p>
            <button onClick={markAllSeen} style={{ fontSize: 11, color: "var(--text-muted, #888)", cursor: "pointer", background: "none", border: "none", padding: 0 }}>{t("notif_mark_all")}</button>
          </div>
          <div style={{ maxHeight: 280, overflowY: "auto" }}>
            {newLeads.map(lead => {
              const unread = !seenLeadIds.includes(lead.id);
              return (
                <div key={lead.id} onClick={() => { markSeen(lead.id); setDrawerLead(lead); setNotifOpen(false); }} style={{
                  display: "flex", alignItems: "center", gap: 10, padding: "10px 18px",
                  cursor: "pointer", transition: "background 0.1s",
                }}
                  onMouseEnter={e => e.currentTarget.style.background = "var(--surface-hover, #FAFAFA)"}
                  onMouseLeave={e => e.currentTarget.style.background = "transparent"}
                >
                  <span style={{ width: 6, height: 6, borderRadius: "50%", background: unread ? "var(--info, #3B82F6)" : "transparent", flexShrink: 0 }} />
                  <Avatar name={lead.name} size={32} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <p style={{ fontSize: 13, fontWeight: unread ? 700 : 400, color: unread ? "var(--text, #111)" : "var(--text-muted, #555)", margin: 0 }}>{lead.name}</p>
                    <p style={{ fontSize: 11, color: "var(--text-muted, #888)", margin: "2px 0 0" }}>{lead.budget} · {lead.intention}</p>
                  </div>
                  <span style={{ fontSize: 11, color: "var(--text-ghost, #CCC)", flexShrink: 0 }}>{relDate(lead.date)}</span>
                </div>
              );
            })}
          </div>
        </div>
      )}
      {upcomingMeetings.length > 0 && (
        <div style={{ borderTop: newLeads.length > 0 ? "1px solid var(--border-soft, #F5F5F5)" : "none" }}>
          <p style={{ fontSize: 10, color: "var(--text-faint, #AAA)", textTransform: "uppercase", letterSpacing: "0.5px", fontWeight: 600, padding: "12px 18px 6px", margin: 0 }}>{t("notif_upcoming")}</p>
          {upcomingMeetings.map(m => {
            const sd = m.allDay ? new Date(m.start + "T00:00") : new Date(m.start);
            const when = m.allDay ? t("notif_allday") : sd.toLocaleTimeString(t("date_locale"), { hour: "2-digit", minute: "2-digit" });
            const mon = sd.toLocaleDateString(t("date_locale"), { month: "short" });
            return (
              <div key={m.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "10px 18px" }}>
                <div style={{ width: 32, height: 32, background: GOLD + "20", borderRadius: 8, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", flexShrink: 0 }}>
                  <span style={{ fontSize: 12, fontWeight: 700, color: GOLD, lineHeight: 1 }}>{sd.getDate()}</span>
                  <span style={{ fontSize: 8, color: GOLD, textTransform: "uppercase" }}>{mon}</span>
                </div>
                <div style={{ minWidth: 0 }}>
                  <p style={{ fontSize: 13, fontWeight: 600, color: "var(--text, #111)", margin: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{eventTitle(m)}</p>
                  <p style={{ fontSize: 11, color: "var(--text-muted, #888)", margin: "2px 0 0" }}>{when}{m.location ? ` · ${m.location}` : ""}</p>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {notContacted.length > 0 && (
        <div style={{ borderTop: "1px solid var(--border-soft, #F5F5F5)", padding: "12px 18px", background: "var(--warn-bg, #FFFBEB)" }}>
          <p style={{ fontSize: 12, color: "var(--warn, #92400E)", margin: 0, fontWeight: 500 }}>
            ⚠️ {notContacted.length} lead{notContacted.length > 1 ? "s" : ""} {t("notif_stale_suffix")}
          </p>
        </div>
      )}
      <div style={{ padding: "12px 18px", borderTop: "1px solid var(--border-soft, #F0F0F0)" }}>
        <button onClick={() => { selectTab("leads"); setNotifOpen(false); }} style={{
          width: "100%", background: "var(--btn-primary-bg, #111)", color: "var(--btn-primary-text, white)", border: "none",
          borderRadius: 10, padding: "10px", fontSize: 13, fontWeight: 600, cursor: "pointer",
        }}>{t("notif_view_all")}</button>
      </div>
    </>
  );

  // Shared content body (loading + the active tab) — rendered inside the top-nav
  // wrapper (swplaces / brandon mobile) or the sidebar-offset wrapper (brandon wide).
  // The active tab's content. On brandon this is wrapped in the globe LoadingTransition
  // (full-screen globe → dashboard rises in); swplaces keeps its plain text loader.
  const tabsEl = (
          <>
            {shownTab ==="dashboard" && (
              <DashboardTab
                leads={activeLeads}
                onOpenLead={openLead}
                onStatusChange={changeStatus}
                onViewAllLeads={() => selectTab("leads")}
                onOpenLeads={openLeadsFiltered}
                calRefreshKey={calReload}
                onCalendarChanged={() => setCalReload(r => r + 1)}
                actionsView={actionsView}
                dueList={dueList}
                onLogNoAnswer={logNoAnswer}
                onLogNoAnswerEmail={logNoAnswerEmail}
                onCompleteAction={completeAction}
                calendarActionEvents={calendarActionEvents}
                followupsView={followupCadenceOn ? followupsView : null}
                onOpenAds={hasFeature("adsInsights") ? () => selectTab("ads") : undefined}
              />
            )}

            {shownTab ==="leads" && (
              <LeadsTab key={leadsQueryKey} leads={activeLeads} onOpenLead={openLead} onStatusChange={changeStatus} onCreateLead={addLead} actionsView={actionsView} archiveOn={archiveOn} archivedLeads={archivedLeads} onUnarchive={unarchiveLead} onApplyClassifications={applyClassifications} initialFilters={leadsQuery} followupsView={followupCadenceOn ? followupsView : null} suppressedIds={emailsOn ? emailSuppressedIds : undefined} />
            )}

            {shownTab ==="ads" && <AdsTab />}

            {shownTab ==="emails" && <EmailsTab leads={activeLeads} suppressedIds={[...emailSuppressedIds]} />}

            {shownTab ==="properties" && <PropertiesTab />}
            {shownTab ==="content" && <ContentTab />}

            {shownTab ==="templates" && <TemplatesTab leads={activeLeads} />}

            {shownTab ==="conversas" && <ConversasTab onConvert={convertToLead} />}

            {shownTab ==="recuperar" && <RecuperarTab />}

            {shownTab ==="newsletter" && <NewsletterTab leads={activeLeads} />}

            {shownTab ==="ana" && <AnaTab />}
          </>
  );

  const bodyEl = themed ? (
    <LoadingTransition loading={loading} variant="full">{tabsEl}</LoadingTransition>
  ) : (
    <>
      {loading && (
        <div style={{ padding: "80px 0", textAlign: "center", color: "var(--text-faint, #999)", fontSize: 14 }}>{t("loading_leads")}</div>
      )}
      {!loading && tabsEl}
    </>
  );

  // Top-nav header (swplaces always; brandon only on narrow viewports — brandon
  // wide uses the sidebar instead). `headerMobile` drives the desktop-tabs ⇆
  // hamburger switch (640px for swplaces, 768px for brandon).
  const headerEl = (
    <div style={{ background: "var(--header-bg, #111)", borderBottom: "1px solid var(--header-border, transparent)", backdropFilter: "var(--header-blur, none)", WebkitBackdropFilter: "var(--header-blur, none)", position: "sticky", top: 0, zIndex: 40, paddingTop: "env(safe-area-inset-top)" }}>
        <div style={{ maxWidth: 1200, margin: "0 auto", padding: "0 calc(16px + env(safe-area-inset-right)) 0 calc(16px + env(safe-area-inset-left))", display: "flex", alignItems: "center", justifyContent: "space-between", height: 54 }}>
          <div onClick={() => selectTab("dashboard")} title={t("nav_go_dashboard")}
            onMouseEnter={e => e.currentTarget.style.opacity = "0.75"}
            onMouseLeave={e => e.currentTarget.style.opacity = "1"}
            style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", transition: "opacity 0.15s" }}>
            <div style={{ width: 28, height: 28, background: GOLD, borderRadius: 7, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 12, fontWeight: 700, color: "#000" }}>{branding.logoMonogram}</div>
            <span style={{ fontSize: 14, fontWeight: 600, color: "var(--nav-text, white)", letterSpacing: "-0.3px" }}>{branding.logoText}</span>
          </div>
          {!headerMobile && (
            <div style={{ display: "flex", gap: 2 }}>
              {tabs.map(([tab, label]) => (
                <button key={tab} onClick={() => selectTab(tab)} style={{
                  padding: "5px 14px", borderRadius: "var(--nav-radius, 8px)", fontSize: 13, fontWeight: 500, border: "none", cursor: "pointer",
                  background: shownTab ===tab ? "var(--nav-active-bg, rgba(255,255,255,0.12))" : "transparent",
                  color: shownTab ===tab ? "var(--nav-text, white)" : "var(--nav-text-dim, rgba(255,255,255,0.4))",
                }}>{label}</button>
              ))}
            </div>
          )}
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <div ref={notifRef} style={{ position: "relative" }}>
            <button onClick={toggleNotifications} style={{
              display: "flex", alignItems: "center", gap: 6,
              border: "none", cursor: "pointer", padding: "4px 8px", borderRadius: 8,
              background: notifOpen ? "var(--nav-hover-bg, rgba(255,255,255,0.1))" : "transparent",
            }}>
              <span style={{ fontSize: 16 }}>🔔</span>
              {unseenNewLeads.length > 0 && (
                <span style={{
                  background: GOLD, color: "#000", borderRadius: 20,
                  fontSize: 11, fontWeight: 700, padding: "1px 7px", lineHeight: "18px",
                }}>
                  {unseenNewLeads.length}
                </span>
              )}
            </button>
            {notifOpen && (<div style={notifPanelStyle}>{notifPanelInner}</div>)}
            </div>
            {themed && !headerMobile && <ThemeToggle />}
            {!headerMobile && (
              <button onClick={onLogout} title={t("logout_title")} style={{
                background: "var(--nav-chip-bg, rgba(255,255,255,0.08))", color: "var(--nav-chip-text, rgba(255,255,255,0.7))",
                border: "none", borderRadius: 8, padding: "5px 12px",
                fontSize: 13, fontWeight: 500, cursor: "pointer",
              }}>{t("logout")}</button>
            )}
            {headerMobile && (
              <div ref={menuRef} style={{ position: "relative" }}>
                <button onClick={() => setMenuOpen(o => !o)} aria-label="Menu" title="Menu" style={{
                  display: "flex", alignItems: "center", justifyContent: "center",
                  background: menuOpen ? "var(--nav-hover-bg, rgba(255,255,255,0.1))" : "transparent",
                  border: "none", color: "var(--nav-text, white)", fontSize: 20, lineHeight: 1,
                  cursor: "pointer", padding: "4px 8px", borderRadius: 8,
                }}>☰</button>
                {menuOpen && (
                  <div style={{
                    position: "absolute", top: "calc(100% + 10px)", right: 0, zIndex: 200,
                    background: "var(--pop-bg, white)", border: "1px solid var(--border, transparent)", borderRadius: 14, width: 200, overflow: "hidden",
                    boxShadow: "var(--shadow-pop, 0 12px 48px rgba(0,0,0,0.15), 0 0 0 1px rgba(0,0,0,0.06))",
                  }}>
                    {tabs.map(([tab, label]) => (
                      <button key={tab} onClick={() => { selectTab(tab); setMenuOpen(false); }} style={{
                        display: "block", width: "100%", textAlign: "left", padding: "12px 16px",
                        border: "none", cursor: "pointer", fontSize: 14,
                        background: shownTab ===tab ? "var(--surface-2, #F8F7F4)" : "transparent",
                        color: shownTab ===tab ? "var(--text, #111)" : "var(--text-muted, #555)",
                        fontWeight: shownTab ===tab ? 600 : 500,
                        borderLeft: `3px solid ${shownTab ===tab ? GOLD : "transparent"}`,
                      }}>{label}</button>
                    ))}
                    {themed && <ThemeToggle variant="row" onToggle={() => setMenuOpen(false)} />}
                    <button onClick={() => { setMenuOpen(false); onLogout(); }} style={{
                      display: "block", width: "100%", textAlign: "left", padding: "12px 16px",
                      border: "none", borderTop: "1px solid var(--border-soft, #F0F0F0)", background: "transparent",
                      color: "var(--danger, #DC2626)", fontSize: 14, fontWeight: 500, cursor: "pointer",
                    }}>{t("logout")}</button>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
  );

  // Full-width fluid gutters offset by the sidebar (brandon wide); otherwise the
  // original centered 1200px column — byte-identical for swplaces + brandon mobile.
  const contentWrap = showSidebar
    ? { width: "100%", margin: 0, boxSizing: "border-box", padding: "24px clamp(20px, 2.4vw, 32px) calc(48px + env(safe-area-inset-bottom))" }
    : { maxWidth: 1200, margin: "0 auto", padding: "24px calc(16px + env(safe-area-inset-right)) calc(48px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left))" };

  return (
    <div style={{ fontFamily: "'Inter', -apple-system, sans-serif", background: "var(--app-bg, #F4F4F2)", backgroundImage: "var(--app-bg-image, none)", backgroundAttachment: "fixed", color: "var(--text, inherit)", minHeight: "100vh", maxWidth: "100%", overflowX: "hidden" }}>
      {showSidebar && (
        <Sidebar
          tabs={tabs}
          shownTab={shownTab}
          onSelectTab={selectTab}
          collapsed={collapsed}
          onToggleCollapse={toggleCollapsed}
          unseenCount={unseenNewLeads.length}
          notifOpen={notifOpen}
          onToggleNotif={toggleNotifications}
          notifRef={notifRef}
          notifPanelInner={notifPanelInner}
          onLogout={onLogout}
        />
      )}

      {!showSidebar && headerEl}

      {showSidebar ? (
        <div style={{ marginLeft: collapsed ? SIDEBAR_W_COLLAPSED : SIDEBAR_W, transition: "margin-left .18s ease", minHeight: "100vh" }}>
          <div style={contentWrap}>{bodyEl}</div>
        </div>
      ) : (
        <div style={contentWrap}>{bodyEl}</div>
      )}

      {drawerLead && (() => {
        // Resolve the freshest ENRICHED lead by id so the drawer reflects merges
        // as links change (and stays correct after a merge/unmerge in place).
        const id = String(drawerLead.id);
        const active = (dedupeOn && enrichedById && enrichedById.get(id)) || drawerLead;
        // Remount the drawer when the merge composition changes (merge/unmerge) so
        // its field state re-initialises from the new composite in place — no
        // close/reopen. The key is stable across ordinary edits (no remount).
        const mergeSig = (dedupeOn && active.__merged)
          ? active.mergedSecondaries.map((s) => String(s.lead.id)).sort().join(",")
          : "";
        // brandon shows the lead as a centered modal and can step through the list
        // it was opened from (drawerList); other clients keep the side drawer.
        const modalOn = followupCadenceOn;
        let onPrev, onNext, navInfo;
        if (modalOn && drawerList && drawerList.length) {
          const pos = drawerList.indexOf(id);
          if (pos !== -1) {
            navInfo = { index: pos + 1, total: drawerList.length };
            const resolve = (tid) => (dedupeOn && enrichedById && enrichedById.get(tid)) || activeLeads.find(l => String(l.id) === tid) || leads.find(l => String(l.id) === tid);
            const step = (delta) => { const nid = drawerList[pos + delta]; const nl = nid && resolve(nid); if (nl) setDrawerLead(nl); };
            if (pos > 0) onPrev = () => step(-1);
            if (pos < drawerList.length - 1) onNext = () => step(1);
          }
        }
        return (
          <LeadDrawer
            key={`${id}|${mergeSig}`}
            lead={active}
            modal={modalOn}
            onPrev={onPrev}
            onNext={onNext}
            navInfo={navInfo}
            onClose={() => { setDrawerList(null); setDrawerLead(null); }}
            onUpdate={updateLead}
            onDelete={deleteLead}
            onRequestMeeting={requestMeeting}
            candidates={dedupeOn && candidatesByLead ? (candidatesByLead.get(id) || []) : []}
            onMerge={mergeLeads}
            onUnmerge={unmergeLink}
            followup={followupCadenceOn && followupsView ? (followupsView.get(id) || null) : null}
            onLogNoAnswer={followupCadenceOn ? logNoAnswer : undefined}
            onLogNoAnswerEmail={followupCadenceOn ? logNoAnswerEmail : undefined}
            onDeleteAttempt={followupCadenceOn ? deleteAttemptForNote : undefined}
            leadActions={actionsOn && actionsView ? (actionsView.get(id)?.pending || []) : []}
            contactLog={followupCadenceOn && actionsView ? (actionsView.get(id)?.contactLog || []) : []}
            onActionCreate={(fields) => createAction({ lead_id: id, ...fields })}
            onActionEdit={editAction}
            onActionComplete={completeAction}
            onActionDelete={removeAction}
            archiveEnabled={archiveOn}
            isArchived={archiveOn && archivedIds.has(id)}
            onArchive={archiveLead}
            onUnarchive={unarchiveLead}
            isUnsubscribed={emailsOn && emailSuppressedIds.has(id)}
          />
        );
      })()}

      {meetingFlow && (
        <EventModal
          prefill={meetingFlow.prefill}
          onSaved={() => { updateStatus(meetingFlow.leadId, calendarTriggerStatus); setMeetingFlow(null); setCalReload(r => r + 1); }}
          onClose={() => {
            const keep = window.confirm(t("cal_skip_confirm").replace("{status}", calendarTriggerStatus));
            if (keep) updateStatus(meetingFlow.leadId, calendarTriggerStatus);
            setMeetingFlow(null);
          }}
        />
      )}

      {/* Auto-downgrade toast with Undo (fixed bottom-center; mobile-safe). */}
      {downgradeToast && (
        <div style={{
          position: "fixed", left: "50%", transform: "translateX(-50%)",
          bottom: "calc(20px + env(safe-area-inset-bottom))", zIndex: 300,
          display: "flex", alignItems: "center", gap: 14,
          background: "var(--pop-bg, #111)", color: "var(--text-strong, white)", border: "1px solid var(--border, transparent)", borderRadius: 12,
          padding: "12px 16px", boxShadow: "var(--shadow-pop, 0 10px 40px rgba(0,0,0,0.28))",
          fontSize: 13, maxWidth: "calc(100vw - 32px)",
        }}>
          <span>{t("fu_downgraded").replaceAll("{to}", downgradeToast.to).replaceAll("{n}", downgradeToast.attempts)}</span>
          <button onClick={undoDowngrade} style={{ background: "none", border: "none", color: GOLD, fontSize: 13, fontWeight: 700, cursor: "pointer", padding: 0 }}>{t("fu_undo")}</button>
        </div>
      )}
    </div>
  );
}

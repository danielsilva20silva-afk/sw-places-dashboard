// DEV-ONLY preview seed (brandon). Loaded exclusively from api.getLeads() when
// the Supabase-backed /api/leads is unreachable AND import.meta.env.DEV is true
// AND VITE_CLIENT === "brandon". Never imported in a production build path, so it
// cannot affect deployed behaviour or swplaces. Exists so the dark redesign can
// be run and screenshotted locally with representative content.
//
// Dates are chosen around the cadence reset (2026-10-13): leads created well
// before it with a non-terminal status are "overdue" in the follow-up engine, so
// the Today panel and the KPI row populate without the Supabase-backed actions.
const ymd = (daysAgo) => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString().slice(0, 10);
};

// A stored notes-history stamp "[DD/MM/YYYY HH:mm]" N days ago, so the lead modal's
// Activity feed has representative dated entries to render in the local preview.
const stamp = (daysAgo, hh = "10", mm = "15") => {
  const d = new Date();
  d.setDate(d.getDate() - daysAgo);
  const p = (n) => String(n).padStart(2, "0");
  return `[${p(d.getDate())}/${p(d.getMonth() + 1)}/${d.getFullYear()} ${hh}:${mm}]`;
};

export const DEV_BRANDON_LEADS = [
  // ── Recent (New / to-contact; feed the "New" + "A-leads this week" KPIs) ──
  { id: "l:1001", name: "James Whitfield", email: "james.whitfield@email.com", phone: "+447911123456", budget: "€2M – €5M", intention: "An investment / rental property", source: "Meta · Quinta do Lago villas", date: ymd(0), status: "New", classification: "A", notes: "Turnkey villa, cash buyer." },
  { id: "l:1002", name: "Sophie Laurent", email: "sophie.laurent@email.com", phone: "+33612345678", budget: "€1M – €2M", intention: "A second home / holiday property", source: "Meta · Vilamoura marina", date: ymd(1), status: "New", classification: "B", notes: "" },
  { id: "l:1012", name: "Grace Bennett", email: "grace.bennett@email.com", phone: "+447811222333", budget: "€2M – €5M", intention: "A primary residence", source: "Meta · EN Community", date: ymd(2), status: "New", classification: "", notes: "" },
  { id: "l:1013", name: "Oliver Schmidt", email: "oliver.schmidt@email.com", phone: "+4915201234567", budget: "€1M – €2M", intention: "An investment / rental property", source: "Meta · Golden Triangle", date: ymd(3), status: "New", classification: "A", notes: "Second property this year." },

  // ── Older, non-terminal → overdue follow-ups (feed Today + "due"/"no-answer" KPIs) ──
  { id: "l:1003", name: "Michael Brown", email: "michael.brown@email.com", phone: "+14155550123", budget: "Over €5M", intention: "A primary residence", source: "Meta · Golden Triangle", date: ymd(88), status: "Contacted — no answer", classification: "A", notes: "Rang twice, no answer.", manual_notes: `${stamp(62, "09", "40")} First call — no answer, left a voicemail.\n${stamp(48, "15", "20")} Sent WhatsApp with the Golden Triangle brochure.\n${stamp(36, "11", "05")} Called back — no answer again.` },
  { id: "l:1004", name: "Lena Fischer", email: "lena.fischer@email.com", phone: "+4917612345678", budget: "€1M – €2M", intention: "An investment / rental property", source: "Meta · EN Community", date: ymd(76), status: "Contacted — no answer", classification: "B", notes: "", manual_notes: `${stamp(50, "10", "30")} Emailed intro + shortlist of EN-community listings.` },
  { id: "l:1011", name: "Henrik Sørensen", email: "henrik.sorensen@email.com", phone: "+4790112233", budget: "€1M – €2M", intention: "A second home / holiday property", source: "Meta · Algarve lifestyle", date: ymd(94), status: "Contacted — no answer", classification: "C", notes: "" },
  { id: "l:1005", name: "Thomas Müller", email: "thomas.muller@email.com", phone: "+4915123456789", budget: "€2M – €5M", intention: "A second home / holiday property", source: "Meta · Algarve lifestyle", date: ymd(80), status: "Contacted — qualifying", classification: "A", notes: "Wants sea view, flexible on completion." },
  { id: "l:1006", name: "Ana Martins", email: "ana.martins@email.com", phone: "+351963111222", budget: "Under €1M", intention: "A primary residence", source: "Meta · Loulé townhouses", date: ymd(82), status: "Contacted — answered", classification: "B", notes: "Scheduling a call." },
  { id: "l:1007", name: "David Okafor", email: "david.okafor@email.com", phone: "+447700900111", budget: "€2M – €5M", intention: "An investment / rental property", source: "Meta · Golden Triangle", date: ymd(90), status: "Viewing booked", classification: "A", notes: "Viewing two properties." },
  { id: "l:1008", name: "Isabella Rossi", email: "isabella.rossi@email.com", phone: "+393331234567", budget: "€1M – €2M", intention: "A second home / holiday property", source: "Meta · Vilamoura marina", date: ymd(100), status: "Viewing booked", classification: "B", notes: "" },

  // ── Terminal (never due) ──
  { id: "l:1009", name: "Robert Hansen", email: "robert.hansen@email.com", phone: "+4591234567", budget: "Over €5M", intention: "A primary residence", source: "Meta · Quinta do Lago villas", date: ymd(40), status: "Closed", classification: "A", notes: "Completed — referral potential." },
  { id: "l:1010", name: "Clara Nunes", email: "clara.nunes@email.com", phone: "+351934567890", budget: "Under €1M", intention: "An investment / rental property", source: "Meta · Loulé townhouses", date: ymd(55), status: "Lost", classification: "C", notes: "Chose another agent." },
];

import adapter from "./_adapters/index.js";
import { allowRequest } from "./_session.js";
import { CLIENT } from "./_config.js";
import { notifyOnNewContact } from "./_notify.js";
import { mirrorLeadToGHL } from "./_ghl.js";
import { waitUntil } from "@vercel/functions";

// SW Places' landing pages (guia-jovem, t2-portimao-landing) send their form here from their
// own servers, with no sign-in. So on swplaces a POST with no Authorization header may add a
// lead, and only that: contact fields, cut to size, never an id, status or username, and
// nothing read back. The dashboard always sends the header (src/session.js), so an ended
// session is refused, not taken for a form.
const FORM_FIELDS = { name: 120, phone: 40, email: 120, budget: 40, intention: 40, source: 60, notes: 500 };
const isForm = (req) => CLIENT === "swplaces" && req.method === "POST" && !req.headers?.authorization;
const formLead = (b) => Object.fromEntries(Object.entries(FORM_FIELDS).map(([k, max]) =>
  [k, ["string", "number"].includes(typeof b?.[k]) ? String(b[k]).trim().slice(0, max) : ""]));

// Thin handler: validate request → call the data adapter → return response.
// All Google Sheets logic lives in api/_adapters/sheets.js.
export default (req, res) => handleLeads(req, res, adapter);

// Exported for tests, which pass their own data source.
export async function handleLeads(req, res, adapter) {
  const form = isForm(req);
  if (!form && !allowRequest(req, res)) return; // needs a signed-in session
  const ctx = adapter.getContext();
  if (!ctx) {
    return res.status(500).json({
      error: "Fonte de dados não configurada.",
    });
  }

  try {
    if (req.method === "GET") {
      return res.status(200).json(await adapter.getLeads(ctx));
    }

    if (req.method === "POST") {
      const b = form ? formLead(req.body) : req.body ?? {};
      if (!b.name && !b.email && !(form && b.phone)) {
        return res.status(400).json({ error: "Lead precisa de pelo menos nome ou email." });
      }
      const created = await adapter.addLead(ctx, b);
      // Fresh manual creation (before=null): notify only if it already has a contact.
      waitUntil(notifyOnNewContact(null, created));
      mirrorLeadToGHL(created); // espelho GHL (no-op sem GHL_API_KEY)
      return res.status(201).json(form ? { ok: true } : created);
    }

    if (req.method === "PATCH") {
      const b = req.body ?? {};
      if (!b.id) return res.status(400).json({ error: "Campo 'id' em falta." });
      const updated = await adapter.updateLead(ctx, b.id, b);
      mirrorLeadToGHL(updated); // espelho GHL (no-op sem GHL_API_KEY)
      return res.status(200).json(updated);
    }

    if (req.method === "DELETE") {
      const id = req.query?.id ?? req.body?.id;
      if (!id) return res.status(400).json({ error: "Parâmetro 'id' em falta." });
      return res.status(200).json(await adapter.deleteLead(ctx, id));
    }

    res.setHeader("Allow", "GET, POST, PATCH, DELETE");
    return res.status(405).json({ error: "Method not allowed" });
  } catch (err) {
    // Domain errors from the adapter carry their own status + message.
    if (err?.expose) return res.status(err.status).json({ error: err.message });
    console.error("leads handler error:", err);
    const detail =
      err?.errors?.[0]?.message ||
      err?.response?.data?.error?.message ||
      err?.message ||
      "unknown";
    const code = typeof err?.code === "number" ? err.code : err?.response?.status;
    return res
      .status(code >= 400 && code < 600 ? code : 502)
      .json({ error: "Erro a comunicar com a fonte de dados.", detail });
  }
}

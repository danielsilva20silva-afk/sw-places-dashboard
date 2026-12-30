// GHL mirror (fase 1 da migração): espelha leads do dashboard para o GoHighLevel
// do Gustavo (app.nfbukas.com, location SGpnWlaklcw9nTpA7Iz1). Dual-write: o
// dashboard continua a fonte de verdade; isto só copia para o GHL, best-effort.
//
// Regras:
// - Só corre no deployment swplaces e só com GHL_API_KEY definida (senão no-op).
// - Só espelha leads com telefone ou email (igual à importação de 29/30 dez).
// - Upsert do contacto SEM tags (upsert substitui tags; seria destrutivo) e
//   depois Add Tags, que é aditivo e idempotente.
// - Oportunidade em NEW LEAD IG só quando o contacto é NOVO no GHL, para não
//   duplicar cartões (o import inicial já criou os dos contactos existentes).
// - Nunca lança: falhas ficam no log como [ghl-mirror].
import { waitUntil } from "@vercel/functions";
import { CLIENT } from "./_config.js";

const GHL_BASE = "https://services.leadconnectorhq.com";
const LOCATION_ID = "SGpnWlaklcw9nTpA7Iz1";
const PIPELINE_ID = "McQyeX1AlW6SWHidXERI"; // PIPELINE IMÓVEIS / EMPREENDIMENTOS
const STAGE_NEW_LEAD_IG = "891dece5-d8bd-4ddc-a0d5-5a8df066310d"; // NEW LEAD IG 📲

function slug(s) {
  return String(s || "")
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

// Mesma normalização da importação: PT 9xxxxxxxx → +351, 00 → +, resto mantém.
function normPhone(p) {
  p = String(p || "").replace(/[ .\-()]/g, "");
  if (!p || p.includes("{{")) return "";
  if (p.startsWith("+")) return p;
  if (p.startsWith("00")) return "+" + p.slice(2);
  if (/^9\d{8}$/.test(p)) return "+351" + p;
  if (/^351\d{9}$/.test(p)) return "+" + p;
  return p;
}

async function ghl(path, method, body, apiKey) {
  const res = await fetch(GHL_BASE + path, {
    method,
    headers: {
      Authorization: `Bearer ${apiKey}`,
      Version: "2021-07-28",
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${path} → ${res.status}: ${JSON.stringify(data).slice(0, 300)}`);
  return data;
}

// lead: { name, email, phone, source, source_content, username? } — campos em
// falta são simplesmente ignorados. Fire-and-forget (waitUntil); nunca lança.
export function mirrorLeadToGHL(lead) {
  const apiKey = process.env.GHL_API_KEY;
  if (!apiKey || CLIENT !== "swplaces" || !lead) return;

  const email = String(lead.email || "").trim().toLowerCase();
  const phone = normPhone(lead.phone);
  if (!email.includes("@") && !phone) return; // sem contacto real, não espelha

  const job = (async () => {
    try {
      const name = String(lead.name || "").replace(/\{\{.*?\}\}/g, "").trim();
      const parts = name.split(/\s+/).filter(Boolean);
      const username = String(lead.username || "").trim().replace(/^@/, "");
      const kw = String(lead.source_content || "").trim();
      const kwOk = kw && !/^https?:/i.test(kw) && kw.length <= 60;

      // 1. Upsert do contacto (sem tags — ver nota no topo).
      const body = { locationId: LOCATION_ID, source: lead.source || "dashboard" };
      if (parts[0]) body.firstName = parts[0];
      if (parts.length > 1) body.lastName = parts.slice(1).join(" ");
      if (email.includes("@")) body.email = email;
      if (phone) body.phone = phone;
      const r = await ghl("/contacts/upsert", "POST", body, apiKey);
      const contactId = r?.contact?.id;
      const isNew = !!r?.new;
      if (!contactId) throw new Error("upsert sem contact.id");

      // 2. Tags aditivas.
      const tags = ["dash-mirror"];
      if (lead.source) tags.push(slug(lead.source));
      if (kwOk) tags.push("kw-" + slug(kw));
      if (username) tags.push("ig-" + slug(username));
      await ghl(`/contacts/${contactId}/tags`, "POST", { tags }, apiKey);

      // 3. Oportunidade em NEW LEAD IG, só para contactos novos no GHL.
      if (isNew) {
        const display = name || (username ? `@${username}` : "") || phone || email;
        await ghl("/opportunities/", "POST", {
          pipelineId: PIPELINE_ID,
          pipelineStageId: STAGE_NEW_LEAD_IG,
          status: "open",
          contactId,
          name: kwOk ? `${display} · ${kw.toUpperCase()}` : display,
        }, apiKey);
      }
      console.log(`[ghl-mirror] ${isNew ? "created" : "updated"} ${contactId} (${display2(name, username, phone, email)})`);
    } catch (e) {
      console.error("[ghl-mirror] failed:", e?.message);
    }
  })();
  try { waitUntil(job); } catch { /* fora da Vercel (testes locais): segue síncrono */ }
}

function display2(name, username, phone, email) {
  return name || (username ? `@${username}` : "") || phone || email || "?";
}

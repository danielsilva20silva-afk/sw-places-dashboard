// Luxury-minimal property-digest email, inline-styled table HTML for broad email-
// client support. PURE (no I/O, no Node/browser-only APIs) so it renders identically
// in the frontend preview and in the server send path. Leading underscore folder →
// never its own serverless function.
//
// The ONLY per-recipient value is `unsubscribeUrl` (a tokenised link). The preview
// passes a placeholder so the composer sees the real layout.

const esc = (v) =>
  String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Only http(s) links become hrefs; anything else (javascript:, data:, blank) is
// dropped so a hand-typed property link can never inject a dangerous URL.
function safeUrl(u) {
  const s = String(u || "").trim();
  return /^https?:\/\//i.test(s) ? s : "";
}

// Default footer for lead-segment campaigns. Newsletter-audience sends pass their own
// localized `footerNote` + `unsubscribeLabel` (see api/_adapters/newsletterList.js).
const LEAD_FOOTER_NOTE =
  "You're receiving this because you enquired about properties with Brandon van Riet.";

// Group an integer string with thousands commas — no locale/ICU dependency (serverless
// Node may be built without full ICU, where toLocaleString omits the separators).
function groupThousands(intStr) {
  return intStr.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

// Present a price identically in the HTML and text parts. A bare number (2495000) or a
// separator-less string ("€2495000" / "2495000") is grouped to "€2,495,000"; anything
// already grouped or non-numeric ("€2,495,000", "Price on request", "From €2M", "") is
// left untouched. Idempotent — safe on top of formatEuro's output.
function displayPrice(v) {
  if (v == null) return "";
  if (typeof v === "number") return isFinite(v) ? "€" + groupThousands(String(Math.round(v))) : "";
  const s = String(v).trim();
  const m = s.match(/^€?\s*(\d+)$/); // pure number, optional leading € — the only case to reshape
  return m ? "€" + groupThousands(m[1]) : s;
}

function propertyCard(p) {
  const title = esc(p.title || "Property");
  const price = esc(displayPrice(p.price));
  const location = esc(p.location || "");
  const img = safeUrl(p.photo);
  const link = safeUrl(p.link);
  const cta = link
    ? `<tr><td style="padding:14px 18px 18px"><a href="${esc(link)}" style="display:inline-block;background:#111111;color:#ffffff;text-decoration:none;border-radius:8px;padding:11px 22px;font-size:13px;font-weight:600;letter-spacing:.3px">View property</a></td></tr>`
    : "";
  // Fixed-height cover band: the <td> reserves the height and shows a neutral
  // placeholder background, so a cover photo that 404s (onerror hides the <img>)
  // or is stripped leaves the card height unchanged — no layout jump.
  const imgRow = img
    ? `<tr><td style="background:#EFEBE3;height:240px;border-radius:12px 12px 0 0;overflow:hidden"><img src="${esc(img)}" width="560" height="240" alt="${title}" onerror="this.style.display='none'" style="display:block;width:100%;max-width:560px;height:240px;object-fit:cover;border-radius:12px 12px 0 0"/></td></tr>`
    : "";
  const priceRow = price
    ? `<div style="font-size:15px;font-weight:700;color:#8A6D2F;margin-top:4px">${price}</div>`
    : "";
  const locRow = location
    ? `<div style="font-size:13px;color:#8a8a8a;margin-top:6px">${location}</div>`
    : "";
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#ffffff;border:1px solid #ECE9E3;border-radius:14px;margin:0 0 18px;overflow:hidden">
    ${imgRow}
    <tr><td style="padding:18px 18px 0">
      <div style="font-size:17px;line-height:1.3;font-weight:700;color:#1a1a1a">${title}</div>
      ${priceRow}${locRow}
    </td></tr>
    ${cta}
  </table>`;
}

export function renderCampaignEmail({
  brandName = "Brandon van Riet",
  subject = "",
  intro = "",
  properties = [],
  unsubscribeUrl = "#",
  footerNote = LEAD_FOOTER_NOTE,   // the "why you're getting this" reason line
  unsubscribeLabel = "Unsubscribe", // the unsubscribe link's visible text (href is unchanged)
} = {}) {
  const props = (Array.isArray(properties) ? properties : [])
    .filter((p) => p && (p.title || p.photo || p.price || p.link))
    .slice(0, 6);
  const introHtml = intro
    ? `<tr><td style="padding:0 2px 22px"><div style="font-size:15px;line-height:1.6;color:#4a4a4a;white-space:pre-wrap">${esc(intro)}</div></td></tr>`
    : "";
  const unsub = safeUrl(unsubscribeUrl) || esc(unsubscribeUrl);

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject || brandName)}</title></head>
<body style="margin:0;padding:0;background:#F0EEEA">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F0EEEA;margin:0;padding:0;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
    <tr><td align="center" style="padding:28px 12px">
      <table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:560px;max-width:100%">
        <tr><td style="padding:0 2px 20px">
          <div style="font-size:13px;font-weight:700;letter-spacing:3px;color:#C9A96E;text-transform:uppercase">${esc(brandName)}</div>
        </td></tr>
        ${introHtml}
        <tr><td>${props.map(propertyCard).join("")}</td></tr>
        <tr><td style="padding:10px 2px 0">
          <div style="border-top:1px solid #E2DED6;padding-top:16px;font-size:12px;line-height:1.6;color:#B0A99B">
            ${esc(footerNote)}<br>
            <a href="${unsub}" style="color:#8A6D2F;text-decoration:underline">${esc(unsubscribeLabel)}</a>
          </div>
        </td></tr>
      </table>
    </td></tr>
  </table>
</body></html>`;

  // Plain-text alternative.
  const t = [brandName.toUpperCase(), ""];
  if (intro) t.push(intro, "");
  for (const p of props) {
    const line = [p.title, displayPrice(p.price), p.location].filter(Boolean).join(" — ");
    if (line) t.push(line);
    const link = safeUrl(p.link);
    if (link) t.push(`  View property: ${link}`);
  }
  t.push("", footerNote, `${unsubscribeLabel}: ${safeUrl(unsubscribeUrl) || unsubscribeUrl}`);
  const text = t.join("\n");

  return { html, text };
}

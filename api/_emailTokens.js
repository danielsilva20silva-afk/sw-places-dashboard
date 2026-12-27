import crypto from "crypto";

/* global process, Buffer */ // Node serverless runtime.

// One-click unsubscribe tokens. The link in every newsletter footer carries the
// lead id plus token = HMAC-SHA256(leadId, UNSUB_SECRET); the endpoint recomputes
// the HMAC and compares in constant time, so a link can't be forged for another
// lead. No auth, no session — the token IS the proof. Leading underscore → not a
// serverless function of its own; imported by api/brandon-store.js only.

function secret() {
  return process.env.UNSUB_SECRET || "";
}

export function unsubToken(leadId) {
  const key = secret();
  if (!key) return "";
  return crypto.createHmac("sha256", key).update(String(leadId)).digest("hex");
}

// Constant-time compare; false on any mismatch, empty token, or unset secret.
export function verifyUnsub(leadId, token) {
  const expected = unsubToken(leadId);
  const given = String(token || "");
  if (!expected || !given || expected.length !== given.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(given));
  } catch {
    return false;
  }
}

// Build the absolute unsubscribe URL for one lead, given the request's own origin.
export function unsubUrl(origin, leadId) {
  const base = String(origin || "").replace(/\/+$/, "");
  const id = encodeURIComponent(String(leadId));
  const t = encodeURIComponent(unsubToken(leadId));
  return `${base}/api/brandon-store?resource=unsubscribe&id=${id}&t=${t}`;
}

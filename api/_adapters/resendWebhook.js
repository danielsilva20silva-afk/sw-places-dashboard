// Pure helpers for the Resend → dashboard webhook (api/brandon-store.js?resource=
// email-events). Resend signs webhooks with Svix: headers svix-id / svix-timestamp /
// svix-signature, HMAC-SHA256 over `${id}.${timestamp}.${rawBody}` with the signing
// secret (base64, "whsec_"-prefixed), result base64. The signature header is a
// space-separated list of versioned sigs ("v1,<b64> v1,<b64>"); any matching v1 passes.
// Verification is constant-time and rejects stale timestamps. Backend-only (uses
// node:crypto) — never imported by the frontend bundle.
import crypto from "node:crypto";

/* global Buffer */ // Node serverless runtime; eslint's config only sets browser globals.

// Resend event type → our canonical kind. Only these five are tracked; anything else
// (email.sent, email.delivery_delayed, …) is ignored.
export const RESEND_EVENT_KINDS = {
  "email.delivered": "delivered",
  "email.opened": "opened",
  "email.clicked": "clicked",
  "email.bounced": "bounced",
  "email.complained": "complained",
};
export const TRACKED_KINDS = ["delivered", "opened", "clicked", "bounced", "complained"];

export function eventKind(type) {
  return RESEND_EVENT_KINDS[String(type || "").toLowerCase()] || null;
}

// The HMAC key: Svix secrets are "whsec_<base64>" — strip the prefix and base64-decode.
function svixKey(secret) {
  const raw = String(secret || "").trim();
  const b64 = raw.startsWith("whsec_") ? raw.slice("whsec_".length) : raw;
  try { return Buffer.from(b64, "base64"); } catch { return Buffer.alloc(0); }
}

function timingSafeStrEq(a, b) {
  const ab = Buffer.from(String(a), "utf8");
  const bb = Buffer.from(String(b), "utf8");
  if (ab.length !== bb.length) return false; // length isn't secret
  try { return crypto.timingSafeEqual(ab, bb); } catch { return false; }
}

const headerGet = (headers, name) => {
  const h = headers || {};
  const want = String(name).toLowerCase();
  // Node lowercases req.headers, but scan case-insensitively so any casing works.
  let v = h[name] ?? h[want];
  if (v === undefined) {
    for (const k of Object.keys(h)) { if (k.toLowerCase() === want) { v = h[k]; break; } }
  }
  return Array.isArray(v) ? v[0] : (v == null ? "" : String(v));
};

// base64( HMAC_SHA256( key, `${id}.${timestamp}.${body}` ) ). Exported so tests (and any
// future self-send) can produce a valid signature with the exact same algorithm.
export function signResendPayload({ id, timestamp, body, secret }) {
  const key = svixKey(secret);
  const signedContent = `${id}.${timestamp}.${body == null ? "" : String(body)}`;
  return crypto.createHmac("sha256", key).update(signedContent, "utf8").digest("base64");
}

// Verify a Resend/Svix webhook. Returns { ok:true } or { ok:false, reason }. NEVER trust
// the payload before this returns ok. `rawBody` MUST be the exact bytes Resend sent.
export function verifyResendWebhook({ rawBody, headers, secret, toleranceSec = 300, nowMs = Date.now() }) {
  if (!secret) return { ok: false, reason: "no_secret" };
  const id = headerGet(headers, "svix-id");
  const ts = headerGet(headers, "svix-timestamp");
  const sigHeader = headerGet(headers, "svix-signature");
  if (!id || !ts || !sigHeader) return { ok: false, reason: "missing_headers" };

  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return { ok: false, reason: "bad_timestamp" };
  const skewSec = Math.abs(nowMs / 1000 - tsNum);
  if (skewSec > toleranceSec) return { ok: false, reason: "stale_timestamp" };

  const key = svixKey(secret);
  if (!key.length) return { ok: false, reason: "bad_secret" };

  const expected = signResendPayload({ id, timestamp: ts, body: rawBody, secret });
  // "v1,<b64> v1,<b64> …" — accept if ANY v1 signature matches (constant-time).
  let matched = false;
  for (const token of String(sigHeader).split(" ")) {
    if (!token) continue;
    const comma = token.indexOf(",");
    const version = comma >= 0 ? token.slice(0, comma) : "";
    const sig = comma >= 0 ? token.slice(comma + 1) : token;
    if (version !== "v1") continue;
    // Compare every candidate (don't short-circuit) so timing doesn't leak which matched.
    if (timingSafeStrEq(sig, expected)) matched = true;
  }
  return matched ? { ok: true } : { ok: false, reason: "no_match" };
}

// Pull the fields we store from a verified Resend event payload. `email_id` is the Resend
// message id (same value the send API returns as `id`) — our join key to a send.
export function normalizeResendEvent(payload) {
  const p = payload || {};
  const data = p.data || {};
  return {
    kind: eventKind(p.type),
    type: p.type || null,
    messageId: String(data.email_id || data.id || "").trim(),
    occurredAt: p.created_at || data.created_at || null,
  };
}

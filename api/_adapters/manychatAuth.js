import crypto from "node:crypto";

/* global process, Buffer */ // Node serverless runtime.

// Shared-secret gate for the two ManyChat-facing endpoints (api/ai-reply.js and
// api/log-flow-message.js), the last publicly writable functions.
//
// ROLLOUT-SAFE BY DESIGN: when env MANYCHAT_SECRET is unset, every request is
// allowed — the endpoints stay public, exactly as before — so deploying this
// check changes nothing until the secret is set on Vercel. When it IS set, the
// request must carry header `x-manychat-secret` equal to it (constant-time
// compare); anything else is rejected 401 before the handler touches the body
// or the store.

// Constant-time string compare that never throws and is length-safe.
function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// True when the request may proceed. `secret` is injectable for tests; it
// defaults to process.env.MANYCHAT_SECRET. Unset/blank secret → always true.
export function manychatAuthorized(req, secret = process.env.MANYCHAT_SECRET) {
  const want = typeof secret === "string" ? secret.trim() : "";
  if (!want) return true; // not configured → public, as today
  const got = req?.headers?.["x-manychat-secret"];
  return typeof got === "string" && safeEqual(got, want);
}

// Handler guard: returns true if the request may proceed. Otherwise answers 401
// and returns false WITHOUT reading the body or reaching any store. Call it as
// the first line of the handler.
export function requireManychat(req, res, secret = process.env.MANYCHAT_SECRET) {
  if (manychatAuthorized(req, secret)) return true;
  res.status(401).json({ error: "Unauthorized" });
  return false;
}

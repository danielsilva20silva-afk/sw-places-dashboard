import crypto from "node:crypto";
import { CLIENT } from "./_config.js";

/* global process, Buffer */ // Node serverless runtime.

// Dashboard sign-in and the check every read and write goes through. Leading underscore → not a
// serverless function of its own; the sign-in itself is brandon-store?resource=session.
//
// ENV, per deployment (make both with `node scripts/dashboard-users.mjs`):
//   DASHBOARD_SESSION_SECRET  signs the session tokens (32+ characters)
//   DASHBOARD_USERS           JSON [{ name, email, hash }], hash = scrypt, never a password
// Without them nobody can sign in and every request is refused: it fails closed.
//
// A token is v1.<payload>.<HMAC-SHA256>, payload = { n: name, c: client, k, exp }. `k` ties it
// to the user's current password hash, so a new password (or removing the user) ends their
// sessions; `c` keeps one dashboard's token from working on the other.

export const SESSION_DAYS = 30;
const b64 = (v) => Buffer.from(v).toString("base64url");
const s = (v) => (v == null ? "" : String(v));

const secret = () => {
  const v = s(process.env.DASHBOARD_SESSION_SECRET).trim();
  return v.length >= 32 ? v : "";
};

function users() {
  try {
    const list = JSON.parse(s(process.env.DASHBOARD_USERS) || "[]");
    return Array.isArray(list) ? list.filter((u) => u?.name && u?.email && u?.hash) : [];
  } catch {
    console.error("[session] DASHBOARD_USERS isn't valid JSON");
    return [];
  }
}

export const isConfigured = () => !!secret() && users().length > 0;

function safeEqual(a, b) {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// ── passwords: "scrypt:<salt>:<hash>" ──
const scrypt = (password, salt) =>
  new Promise((ok, fail) => crypto.scrypt(s(password).normalize("NFKC"), salt, 32, (e, key) => (e ? fail(e) : ok(key))));

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  return `scrypt:${b64(salt)}:${b64(await scrypt(password, salt))}`;
}
async function checkPassword(password, stored) {
  const [kind, salt, hash] = s(stored).split(":");
  if (kind !== "scrypt" || !salt || !hash) return false;
  return safeEqual(b64(await scrypt(password, Buffer.from(salt, "base64url"))), hash);
}

// ── tokens ──
const sign = (text) => crypto.createHmac("sha256", secret()).update(text).digest("base64url");
const userKey = (u) => crypto.createHmac("sha256", secret()).update(`${s(u.email).toLowerCase()}|${u.hash}`).digest("base64url").slice(0, 16);

export function createToken(user, now = Date.now()) {
  const exp = now + SESSION_DAYS * 86400000;
  const body = `v1.${b64(JSON.stringify({ n: user.name, c: CLIENT, k: userKey(user), exp }))}`;
  return { token: `${body}.${sign(body)}`, exp };
}

// The verified session of a request → { name } | null.
export function readSession(req, now = Date.now()) {
  if (!isConfigured()) return null;
  const token = /^Bearer (v1\.[\w-]+\.[\w-]+)$/.exec(s(req?.headers?.authorization).trim())?.[1];
  if (!token) return null;
  const cut = token.lastIndexOf(".");
  if (!safeEqual(sign(token.slice(0, cut)), token.slice(cut + 1))) return null;
  try {
    const p = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString());
    if (p.c !== CLIENT || !(p.exp > now)) return null;
    const user = users().find((u) => userKey(u) === p.k);
    return user ? { name: user.name } : null;
  } catch {
    return null;
  }
}

// ── the guard ──
const EN = CLIENT === "brandon";
const TEXT = EN
  ? { required: "Your session has ended. Sign in again.", off: "Sign-in isn't set up on the server yet.", wrong: "Incorrect email or password.", many: "Too many attempts. Try again in 15 minutes." }
  : { required: "A tua sessão terminou. Entra novamente.", off: "O início de sessão ainda não está configurado no servidor.", wrong: "Email ou password incorretos.", many: "Demasiadas tentativas. Tenta novamente daqui a 15 minutos." };
// `code` is what the browser acts on; the words are in both fields its helpers read.
const refuse = (res, status, code, text) => { res.status(status).json({ error: text, message: text, code }); };

// Call first in a handler: reads and writes both need a session. Returns false once it
// has answered the request itself. The session is left on req.session.
export function allowRequest(req, res) {
  if (req.method === "OPTIONS") return true; // carries no data
  res.setHeader("Cache-Control", "private, no-store"); // never a shared copy that skips this check
  if (!isConfigured()) { refuse(res, 503, "session_not_configured", TEXT.off); return false; }
  req.session = readSession(req);
  if (!req.session) { refuse(res, 401, "session_required", TEXT.required); return false; }
  return true;
}

// ── sign in: POST { email, password } → { token, exp, name } ──
// A brake on guessing, per warm lambda (there's no shared store both clients have).
const TRIES = 10, WINDOW_MS = 15 * 60 * 1000;
const tries = new Map();
function tooMany(ip, now) {
  if (tries.size > 5000) tries.clear();
  const recent = (tries.get(ip) || []).filter((t) => now - t < WINDOW_MS);
  tries.set(ip, recent);
  return recent.length >= TRIES;
}

export async function handleSession(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return res.status(405).json({ error: "Method not allowed" });
  }
  res.setHeader("Cache-Control", "no-store");
  if (!isConfigured()) return refuse(res, 503, "session_not_configured", TEXT.off);
  const now = Date.now();
  const ip = s(req.headers?.["x-real-ip"] || req.headers?.["x-forwarded-for"]).split(",")[0].trim() || "unknown";
  if (tooMany(ip, now)) return refuse(res, 429, "too_many_attempts", TEXT.many);
  const email = s(req.body?.email).trim().toLowerCase();
  const password = s(req.body?.password).slice(0, 200);
  const user = users().find((u) => s(u.email).trim().toLowerCase() === email);
  // An unknown email costs the same time as a wrong password.
  const ok = await checkPassword(password, user?.hash || `scrypt:${b64("0".repeat(16))}:${b64("0".repeat(32))}`);
  if (!user || !ok) {
    tries.get(ip).push(now);
    return refuse(res, 401, "wrong_credentials", TEXT.wrong);
  }
  return res.status(200).json({ ...createToken(user, now), name: user.name });
}

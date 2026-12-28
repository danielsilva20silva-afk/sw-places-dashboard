// The signed-in session: { name, token, exp } from the server (api/_session.js), kept in
// localStorage until it expires or the user logs out. Every API call carries the token;
// the server refuses reads and writes without a valid one.
const KEY = "sw_places_user";
export const SESSION_ENDED = "dashboard-session-ended";
const DEV = !!import.meta.env?.DEV; // plain `vite` serves no /api: the UI preview needs no token

export const isLive = (v, now = Date.now()) => !!v?.token && v.exp > now;

export function readSession() {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) || "null");
    if (saved && (isLive(saved) || (DEV && saved.preview))) return saved;
    localStorage.removeItem(KEY); // expired, or from before the server signed sessions
  } catch { /* private mode */ }
  return null;
}
export function clearSession() {
  try { localStorage.removeItem(KEY); } catch { /* private mode */ }
}

// Returns the session, or throws with the server's message.
export async function signIn(email, password) {
  const res = await fetch("/api/brandon-store?resource=session", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json().catch(() => null);
  let session;
  if (res.ok && data?.token) session = { name: data.name, token: data.token, exp: data.exp };
  else if (DEV && !data) session = { name: "Daniel", preview: true };
  else throw new Error(data?.message || "");
  try { localStorage.setItem(KEY, JSON.stringify(session)); } catch { /* private mode */ }
  return session;
}

// fetch for our own API: adds the token, and sends the app back to the sign-in page when
// the server says the session is over (App listens). The caller still gets the response.
export async function apiFetch(url, options = {}) {
  // Always a header, even with no session left: api/leads.js takes a POST without one for a
  // landing page's form.
  const token = readSession()?.token || "none";
  const res = await fetch(url, { ...options, headers: { ...options.headers, Authorization: `Bearer ${token}` } });
  if (res.status === 401) {
    const data = await res.clone().json().catch(() => null);
    if (data?.code === "session_required") {
      clearSession();
      window.dispatchEvent(new CustomEvent(SESSION_ENDED, { detail: data.message }));
    }
  }
  return res;
}

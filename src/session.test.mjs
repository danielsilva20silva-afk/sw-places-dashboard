import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { apiFetch, isLive, readSession, signIn, SESSION_ENDED } from "./session.js";

const mem = new Map();
globalThis.localStorage = { getItem: (k) => mem.get(k) ?? null, setItem: (k, v) => mem.set(k, v), removeItem: (k) => mem.delete(k) };
globalThis.window = new EventTarget();
const KEY = "sw_places_user";
const live = { name: "Brandon", token: "v1.a.b", exp: Date.now() + 1e6 };
let sent, reply;
beforeEach(() => {
  mem.clear();
  sent = [];
  reply = () => Response.json({ ok: true });
  globalThis.fetch = async (url, init) => { sent.push({ url, init }); return reply(); };
});

test("only a live, signed session is restored; the old unsigned ones are dropped", () => {
  assert.equal(isLive({ name: "Daniel", role: "admin" }), false);
  mem.set(KEY, JSON.stringify({ name: "Daniel", role: "admin" }));
  assert.equal(readSession(), null);
  assert.equal(mem.has(KEY), false);
  mem.set(KEY, JSON.stringify({ ...live, exp: Date.now() - 1 }));
  assert.equal(readSession(), null);
  mem.set(KEY, JSON.stringify(live));
  assert.equal(readSession().name, "Brandon");
});

test("sign in keeps the token, never the password; a refusal throws its message", async () => {
  reply = () => Response.json(live);
  await signIn("b@example.com", "secret password");
  assert.equal(readSession().token, live.token);
  assert.equal(mem.get(KEY).includes("secret password"), false);
  reply = () => Response.json({ message: "Incorrect email or password." }, { status: 401 });
  await assert.rejects(signIn("b@example.com", "x"), /Incorrect/);
});

test("calls carry the token; only session_required ends the session", async () => {
  mem.set(KEY, JSON.stringify(live));
  let ended = 0;
  window.addEventListener(SESSION_ENDED, () => { ended++; });
  await apiFetch("/api/x", { method: "POST", headers: { "Content-Type": "application/json" } });
  assert.deepEqual(sent[0].init.headers, { "Content-Type": "application/json", Authorization: "Bearer v1.a.b" });
  reply = () => Response.json({ error: "unauthorized" }, { status: 401 }); // Silva OS's own 401
  await apiFetch("/api/x");
  assert.equal(ended, 0);
  reply = () => Response.json({ code: "session_required", message: "Bye" }, { status: 401 });
  const res = await apiFetch("/api/x");
  assert.equal((await res.json()).message, "Bye"); // the caller can still read it
  assert.equal(ended, 1);
  assert.equal(readSession(), null);
  await apiFetch("/api/leads", { method: "POST" }); // no session left: still a header
  assert.equal(sent.at(-1).init.headers.Authorization, "Bearer none");
});

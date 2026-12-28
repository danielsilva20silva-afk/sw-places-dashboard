import { test, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { SECRET, FUNCTIONS, EXEMPT, METHODS, call } from "./_sessionHelpers.mjs";

process.env.CLIENT = "brandon";
process.env.DASHBOARD_SESSION_SECRET = SECRET;
const S = await import("../_session.js");
const { default: store } = await import("../brandon-store.js");
const PASSWORD = "a long test password";
let brandon, daniel;

before(async () => {
  brandon = { name: "Brandon", email: "b@example.com", hash: await S.hashPassword(PASSWORD) };
  daniel = { name: "Daniel", email: "d@example.com", hash: await S.hashPassword("another test password") };
});
beforeEach(() => {
  process.env.DASHBOARD_SESSION_SECRET = SECRET;
  process.env.DASHBOARD_USERS = JSON.stringify([brandon, daniel]);
});
const bearer = (token) => ({ headers: { authorization: `Bearer ${token}` } });
const signIn = (body, ip = "1") => call(store, { method: "POST", query: { resource: "session" }, headers: { "x-real-ip": ip }, body });

test("sign in returns a token that verifies to that name, and never the hash", async () => {
  const res = await signIn({ email: " B@Example.com ", password: PASSWORD });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(Object.keys(res.body).sort(), ["exp", "name", "token"]);
  assert.deepEqual(S.readSession(bearer(res.body.token)), { name: "Brandon" });
  assert.equal(res.headers["Cache-Control"], "no-store");
});

test("a wrong password and an unknown email look the same; guessing is slowed", async () => {
  const a = await signIn({ email: "b@example.com", password: "nope" }, "2");
  const b = await signIn({ email: "x@example.com", password: "nope" }, "2");
  assert.equal(a.statusCode, 401);
  assert.deepEqual(a.body, b.body);
  for (let i = 0; i < 8; i++) await signIn({ email: "b@example.com", password: "nope" }, "2");
  assert.equal((await signIn({ email: "b@example.com", password: PASSWORD }, "2")).statusCode, 429);
  assert.equal((await signIn({ email: "b@example.com", password: PASSWORD }, "3")).statusCode, 200);
});

test("forged, altered, expired, revoked and other dashboards' tokens are refused", async () => {
  const { token, exp } = S.createToken(brandon);
  const [v, payload, sig] = token.split(".");
  const read = (t, now) => S.readSession(bearer(t), now);
  assert.ok(read(token));
  const edit = (change) => Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(payload, "base64url")), ...change })).toString("base64url");
  assert.equal(read(`${v}.${edit({ n: "Daniel" })}.${sig}`), null);
  assert.equal(read(`${v}.${edit({ exp: exp * 2 })}.${sig}`), null);
  assert.equal(read(`${v}.${payload}.${sig.slice(1)}`), null);
  assert.equal(read(token, exp + 1), null);
  for (const bad of ["", "v1", "v1..", "undefined", token + ".x"]) assert.equal(read(bad), null);
  process.env.DASHBOARD_USERS = JSON.stringify([{ ...brandon, hash: await S.hashPassword("a new password now") }]);
  assert.equal(read(token), null); // password changed
  process.env.DASHBOARD_USERS = JSON.stringify([brandon]);
  process.env.DASHBOARD_SESSION_SECRET = SECRET + "x";
  assert.equal(read(token), null); // secret changed
});

test("not configured: no sign-in, reads or writes", async () => {
  for (const [k, v] of [["DASHBOARD_SESSION_SECRET", ""], ["DASHBOARD_SESSION_SECRET", "short"], ["DASHBOARD_USERS", ""], ["DASHBOARD_USERS", "{oops"]]) {
    const old = process.env[k];
    const err = console.error; console.error = () => {};
    process.env[k] = v;
    assert.equal((await signIn({ email: "b@example.com", password: PASSWORD })).statusCode, 503);
    assert.equal((await call(store, { method: "POST", query: { resource: "content-notes" } })).statusCode, 503);
    assert.equal((await call(store, { method: "GET", query: { resource: "content-notes" } })).statusCode, 503);
    process.env[k] = old;
    console.error = err;
  }
});

test("every function is behind the session or on the exempt list", async () => {
  for (const f of FUNCTIONS) {
    if (EXEMPT[f]) continue;
    const { default: handler } = await import(`../${f}`);
    for (const method of METHODS) {
      const res = await call(handler, { method });
      assert.equal(res.statusCode, 401, `${method} ${f}`);
      assert.equal(res.body.code, "session_required");
    }
  }
});

const RESOURCES = ["links", "templates", "greetings", "actions", "archive", "ads-insights", "email-campaigns", "email-suppression", "email-send", "email-segments", "properties", "content-calendar", "content-update", "content-notes"];
test("brandon-store: reads and writes need the session, except the paths with their own check", async (t) => {
  const { token } = S.createToken(brandon);
  // Stub the network: signed-in reads must not reach anything real.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); };
  t.after(() => { globalThis.fetch = realFetch; });
  for (const resource of RESOURCES) {
    for (const method of METHODS) {
      if (method === "GET" && resource === "ads-insights") continue; // public on purpose
      const q = { method, query: { resource } };
      assert.equal((await call(store, q)).body.code, "session_required", `${method} ${resource}`);
      assert.equal((await call(store, { ...q, ...bearer(token.slice(0, -2) + "xx") })).statusCode, 401);
      assert.notEqual((await call(store, { ...q, ...bearer(token) })).body?.code, "session_required", `signed in: ${method} ${resource}`);
    }
  }
  assert.notEqual((await call(store, { method: "GET", query: { resource: "ads-insights" } })).statusCode, 401);
  // The Apps Script's token opens only its own read (a wrong one is refused by its handler).
  assert.notEqual((await call(store, { method: "GET", query: { resource: "templates", token: "x" } })).body?.code, "session_required");
  assert.equal((await call(store, { method: "POST", query: { resource: "templates", token: "x" } })).body.code, "session_required");
  assert.equal((await call(store, { method: "GET", query: { resource: "links", token: "x" } })).body.code, "session_required");
  assert.equal((await call(store, { method: "POST", query: { resource: "unsubscribe" } })).body?.code, undefined);
  assert.equal((await call(store, { method: "POST", query: { resource: "meta-pull" } })).body?.code, undefined);
});

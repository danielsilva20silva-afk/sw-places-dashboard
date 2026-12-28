import { test } from "node:test";
import assert from "node:assert/strict";
import { SECRET, FUNCTIONS, EXEMPT, METHODS, call } from "./_sessionHelpers.mjs";

process.env.CLIENT = "swplaces";
process.env.DASHBOARD_SESSION_SECRET = SECRET;
const S = await import("../_session.js");
const { default: store } = await import("../brandon-store.js");
const user = { name: "Gustavo", email: "g@example.com", hash: await S.hashPassword("a long test password") };
process.env.DASHBOARD_USERS = JSON.stringify([user]);

test("swplaces signs in on the shared function, whose other resources stay off", async () => {
  const res = await call(store, { method: "POST", query: { resource: "session" }, body: { email: user.email, password: "a long test password" } });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(S.readSession({ headers: { authorization: `Bearer ${res.body.token}` } }), { name: "Gustavo" });
  assert.equal((await call(store, { method: "POST", query: { resource: "content-update" } })).statusCode, 403);
});

test("its shared reads and writes need the session, in Portuguese; a brandon token doesn't count", async () => {
  const crypto = await import("node:crypto");
  const own = S.createToken(user).token;
  const payload = { ...JSON.parse(Buffer.from(own.split(".")[1], "base64url")), c: "brandon" };
  const body = `v1.${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
  const other = `${body}.${crypto.createHmac("sha256", SECRET).update(body).digest("base64url")}`; // well signed, other client
  for (const f of FUNCTIONS.filter((x) => !EXEMPT[x])) {
    const { default: handler } = await import(`../${f}`);
    for (const method of METHODS) {
      const res = await call(handler, { method, headers: { authorization: `Bearer ${other}` } });
      assert.equal(res.statusCode, 401, `${method} ${f}`);
      assert.match(res.body.error, /sessão/);
      assert.notEqual((await call(handler, { method, headers: { authorization: `Bearer ${own}` } })).body?.code, "session_required");
    }
  }
});

test("a landing page's form still adds a lead, and only its contact fields", async () => {
  const { handleLeads } = await import("../leads.js");
  const added = [];
  const adapter = {
    getContext: () => ({}),
    getLeads: async () => [{ name: "private" }],
    addLead: async (_ctx, b) => { added.push(b); return { id: "1", ...b }; },
  };
  const leads = (req, res) => handleLeads(req, res, adapter);

  // What guia-jovem and t2-portimao-landing send, plus fields a form must not set.
  const form = { name: "Ana", phone: "", email: "", intention: "Compra", source: "Guia Jovem", notes: "n".repeat(900) };
  const res = await call(leads, { method: "POST", body: { ...form, id: "77", status: "Fechado", username: "x", manual_notes: "x", source_url: "https://x" } });
  assert.equal(res.statusCode, 201);
  assert.deepEqual(res.body, { ok: true });
  assert.deepEqual(added[0], { ...form, budget: "", notes: "n".repeat(500) });
  assert.equal((await call(leads, { method: "POST", body: { phone: " 1 " } })).statusCode, 201);
  assert.equal((await call(leads, { method: "POST", body: { name: { a: 1 } } })).statusCode, 400);

  // Nothing else without a session, and an ended session isn't a form.
  for (const method of ["GET", "PATCH", "DELETE"]) assert.equal((await call(leads, { method, body: { id: "1" } })).statusCode, 401);
  assert.equal((await call(leads, { method: "POST", headers: { authorization: "Bearer none" }, body: form })).statusCode, 401);
  const signed = { authorization: `Bearer ${S.createToken(user).token}` };
  assert.deepEqual((await call(leads, { method: "GET", headers: signed })).body, [{ name: "private" }]);
  assert.equal((await call(leads, { method: "POST", headers: signed, body: { ...form, status: "Novo" } })).body.status, "Novo");
  assert.equal(added.length, 3);
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { SECRET, FUNCTIONS, EXEMPT, WRITES, call } from "./_sessionHelpers.mjs";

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

test("its shared writes need the session, in Portuguese; a brandon token doesn't count", async () => {
  const crypto = await import("node:crypto");
  const own = S.createToken(user).token;
  const payload = { ...JSON.parse(Buffer.from(own.split(".")[1], "base64url")), c: "brandon" };
  const body = `v1.${Buffer.from(JSON.stringify(payload)).toString("base64url")}`;
  const other = `${body}.${crypto.createHmac("sha256", SECRET).update(body).digest("base64url")}`; // well signed, other client
  for (const f of FUNCTIONS.filter((x) => !EXEMPT[x])) {
    const { default: handler } = await import(`../${f}`);
    for (const method of WRITES) {
      const res = await call(handler, { method, headers: { authorization: `Bearer ${other}` } });
      assert.equal(res.statusCode, 401, `${method} ${f}`);
      assert.match(res.body.error, /sessão/);
      assert.notEqual((await call(handler, { method, headers: { authorization: `Bearer ${own}` } })).body?.code, "session_required");
    }
  }
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { handleEmailEvents } from "../brandon-store.js";
import { signResendPayload } from "../_adapters/resendWebhook.js";

// The webhook is a PUBLIC receiver: it must never 500 on garbage. These tests pin the
// status contract — missing secret → 503, anything unsigned/bogus → 401, valid → 200.

function mockRes() {
  return {
    statusCode: 0, body: null, headers: {},
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    setHeader(k, v) { this.headers[k] = v; },
  };
}

// Minimal Supabase mock for the happy path: resolveSendTarget's select/eq/limit/maybeSingle
// (→ no match) and the events upsert (→ ok, or a forced error).
function mockSupabase({ upsertError = null } = {}) {
  const chain = {
    select() { return chain; },
    eq() { return chain; },
    limit() { return chain; },
    maybeSingle() { return Promise.resolve({ data: null, error: null }); },
    upsert() { return Promise.resolve({ error: upsertError }); },
  };
  return { from() { return chain; } };
}

const SECRET = "whsec_" + Buffer.from("test-signing-key-0123456789").toString("base64");
const withSecret = (fn) => { process.env.RESEND_WEBHOOK_SECRET = SECRET; return Promise.resolve(fn()).finally(() => { delete process.env.RESEND_WEBHOOK_SECRET; }); };

function silence(fn) {
  const origErr = console.error; console.error = () => {};
  return Promise.resolve(fn()).finally(() => { console.error = origErr; });
}

test("missing RESEND_WEBHOOK_SECRET → 503 not-configured, body untouched", async () => {
  delete process.env.RESEND_WEBHOOK_SECRET;
  const res = mockRes();
  await handleEmailEvents({ method: "POST", headers: {}, body: { type: "email.opened", data: { email_id: "x" } } }, res, mockSupabase());
  assert.equal(res.statusCode, 503);
  assert.deepEqual(res.body, { error: "not-configured" });
});

test("unsigned request (no svix headers) → 401, never 500", async () => {
  const res = mockRes();
  await withSecret(() => silence(() =>
    handleEmailEvents({ method: "POST", headers: {}, body: { type: "email.opened", data: { email_id: "x" } } }, res, mockSupabase())));
  assert.equal(res.statusCode, 401);
});

test("bogus signature → 401, never 500", async () => {
  const res = mockRes();
  const headers = { "svix-id": "msg_1", "svix-timestamp": String(Math.floor(Date.now() / 1000)), "svix-signature": "v1,not-a-real-signature" };
  await withSecret(() => silence(() =>
    handleEmailEvents({ method: "POST", headers, body: { type: "email.opened", data: { email_id: "x" } } }, res, mockSupabase())));
  assert.equal(res.statusCode, 401);
});

test("stale timestamp with an otherwise-valid signature → 401", async () => {
  const body = JSON.stringify({ type: "email.opened", data: { email_id: "x" } });
  const id = "msg_stale";
  const ts = Math.floor(Date.now() / 1000) - 3600; // 1h old
  const sig = signResendPayload({ id, timestamp: ts, body, secret: SECRET });
  const headers = { "svix-id": id, "svix-timestamp": String(ts), "svix-signature": `v1,${sig}` };
  const res = mockRes();
  await withSecret(() => silence(() =>
    handleEmailEvents({ method: "POST", headers, body: JSON.parse(body) }, res, mockSupabase())));
  assert.equal(res.statusCode, 401);
});

test("a correctly signed tracked event → 200", async () => {
  const payload = { type: "email.opened", created_at: "2026-01-02T03:04:05.000Z", data: { email_id: "re_abc" } };
  const body = JSON.stringify(payload);
  const id = "msg_ok";
  const ts = Math.floor(Date.now() / 1000);
  const sig = signResendPayload({ id, timestamp: ts, body, secret: SECRET });
  const headers = { "svix-id": id, "svix-timestamp": String(ts), "svix-signature": `v1,${sig}` };
  const res = mockRes();
  await withSecret(() => handleEmailEvents({ method: "POST", headers, body: payload }, res, mockSupabase()));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.ok, true);
});

test("valid signature but store error → 503 (not 500)", async () => {
  const payload = { type: "email.clicked", data: { email_id: "re_def" } };
  const body = JSON.stringify(payload);
  const id = "msg_store";
  const ts = Math.floor(Date.now() / 1000);
  const sig = signResendPayload({ id, timestamp: ts, body, secret: SECRET });
  const headers = { "svix-id": id, "svix-timestamp": String(ts), "svix-signature": `v1,${sig}` };
  const res = mockRes();
  await withSecret(() => silence(() =>
    handleEmailEvents({ method: "POST", headers, body: payload }, res, mockSupabase({ upsertError: { code: "XX000", message: "boom" } }))));
  assert.equal(res.statusCode, 503);
});

test("GET → 405 (receiver is POST-only)", async () => {
  const res = mockRes();
  await withSecret(() => handleEmailEvents({ method: "GET", headers: {} }, res, mockSupabase()));
  assert.equal(res.statusCode, 405);
});

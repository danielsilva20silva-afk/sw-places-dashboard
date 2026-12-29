import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  verifyResendWebhook, signResendPayload, eventKind, normalizeResendEvent,
  RESEND_EVENT_KINDS, TRACKED_KINDS,
} from "./resendWebhook.js";

// A realistic Svix secret: "whsec_" + base64 of 24 random bytes.
const SECRET = "whsec_" + crypto.randomBytes(24).toString("base64");
const nowSec = () => Math.floor(Date.now() / 1000);

// Build the headers Resend would send for a given body, with a valid signature.
function signedHeaders(body, { secret = SECRET, id = "msg_" + crypto.randomBytes(6).toString("hex"), ts = nowSec() } = {}) {
  const sig = signResendPayload({ id, timestamp: ts, body, secret });
  return { "svix-id": id, "svix-timestamp": String(ts), "svix-signature": `v1,${sig}` };
}

test("eventKind maps the five tracked Resend types and ignores others", () => {
  assert.equal(eventKind("email.delivered"), "delivered");
  assert.equal(eventKind("email.opened"), "opened");
  assert.equal(eventKind("email.clicked"), "clicked");
  assert.equal(eventKind("email.bounced"), "bounced");
  assert.equal(eventKind("email.complained"), "complained");
  assert.equal(eventKind("EMAIL.OPENED"), "opened"); // case-insensitive
  assert.equal(eventKind("email.sent"), null);
  assert.equal(eventKind("email.delivery_delayed"), null);
  assert.equal(eventKind(undefined), null);
  assert.equal(Object.keys(RESEND_EVENT_KINDS).length, 5);
  assert.equal(TRACKED_KINDS.length, 5);
});

test("a correctly signed payload verifies", () => {
  const body = JSON.stringify({ type: "email.opened", data: { email_id: "abc" } });
  const r = verifyResendWebhook({ rawBody: body, headers: signedHeaders(body), secret: SECRET });
  assert.deepEqual(r, { ok: true });
});

test("a tampered body fails (no_match)", () => {
  const body = JSON.stringify({ type: "email.opened", data: { email_id: "abc" } });
  const headers = signedHeaders(body);
  const r = verifyResendWebhook({ rawBody: body + " ", headers, secret: SECRET });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "no_match");
});

test("a different secret fails (no_match)", () => {
  const body = JSON.stringify({ type: "email.clicked", data: { email_id: "x" } });
  const headers = signedHeaders(body);
  const other = "whsec_" + crypto.randomBytes(24).toString("base64");
  const r = verifyResendWebhook({ rawBody: body, headers, secret: other });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "no_match");
});

test("a stale timestamp is rejected even with a valid signature", () => {
  const body = JSON.stringify({ type: "email.delivered", data: { email_id: "x" } });
  const ts = nowSec() - 3600; // 1h old
  const headers = signedHeaders(body, { ts });
  const r = verifyResendWebhook({ rawBody: body, headers, secret: SECRET, toleranceSec: 300 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "stale_timestamp");
});

test("a future timestamp beyond tolerance is rejected (symmetric skew)", () => {
  const body = "{}";
  const headers = signedHeaders(body, { ts: nowSec() + 3600 });
  const r = verifyResendWebhook({ rawBody: body, headers, secret: SECRET, toleranceSec: 300 });
  assert.equal(r.ok, false);
  assert.equal(r.reason, "stale_timestamp");
});

test("missing headers fail closed", () => {
  const body = "{}";
  assert.equal(verifyResendWebhook({ rawBody: body, headers: {}, secret: SECRET }).reason, "missing_headers");
  assert.equal(verifyResendWebhook({ rawBody: body, headers: { "svix-id": "a", "svix-timestamp": String(nowSec()) }, secret: SECRET }).reason, "missing_headers");
});

test("no secret fails closed (never verifies unsigned config)", () => {
  const body = "{}";
  assert.equal(verifyResendWebhook({ rawBody: body, headers: signedHeaders(body), secret: "" }).reason, "no_secret");
});

test("multiple space-separated signatures pass when one v1 matches", () => {
  const body = JSON.stringify({ type: "email.opened", data: { email_id: "abc" } });
  const id = "msg_multi";
  const ts = nowSec();
  const good = signResendPayload({ id, timestamp: ts, body, secret: SECRET });
  const headers = {
    "svix-id": id,
    "svix-timestamp": String(ts),
    "svix-signature": `v1,AAAAinvalidAAAA v2,somethingelse v1,${good}`,
  };
  assert.deepEqual(verifyResendWebhook({ rawBody: body, headers, secret: SECRET }), { ok: true });
});

test("header lookup is case-insensitive and tolerates array header values", () => {
  const body = "{}";
  const id = "msg_case";
  const ts = nowSec();
  const sig = signResendPayload({ id, timestamp: ts, body, secret: SECRET });
  const headers = { "Svix-Id": [id], "Svix-Timestamp": [String(ts)], "Svix-Signature": [`v1,${sig}`] };
  assert.deepEqual(verifyResendWebhook({ rawBody: body, headers, secret: SECRET }), { ok: true });
});

test("a non-numeric timestamp is rejected", () => {
  const body = "{}";
  const headers = { "svix-id": "a", "svix-timestamp": "not-a-number", "svix-signature": "v1,x" };
  assert.equal(verifyResendWebhook({ rawBody: body, headers, secret: SECRET }).reason, "bad_timestamp");
});

test("verification is pinned to nowMs so tests are deterministic", () => {
  const body = "{}";
  const ts = 1_700_000_000; // fixed point in time
  const headers = signedHeaders(body, { ts });
  // now == ts → ok
  assert.equal(verifyResendWebhook({ rawBody: body, headers, secret: SECRET, nowMs: ts * 1000 }).ok, true);
  // now 10 min later → stale
  assert.equal(verifyResendWebhook({ rawBody: body, headers, secret: SECRET, nowMs: (ts + 600) * 1000 }).reason, "stale_timestamp");
});

test("normalizeResendEvent pulls kind, message id and occurred-at", () => {
  const payload = { type: "email.clicked", created_at: "2026-01-02T03:04:05.000Z", data: { email_id: "re_123", to: ["x@y.z"] } };
  assert.deepEqual(normalizeResendEvent(payload), {
    kind: "clicked", type: "email.clicked", messageId: "re_123", occurredAt: "2026-01-02T03:04:05.000Z",
  });
  // falls back to data.id and data.created_at; unknown type → kind null
  assert.deepEqual(normalizeResendEvent({ type: "email.sent", data: { id: "re_9", created_at: "t" } }), {
    kind: null, type: "email.sent", messageId: "re_9", occurredAt: "t",
  });
  assert.equal(normalizeResendEvent({}).messageId, "");
});

import { test } from "node:test";
import assert from "node:assert/strict";
import { handleContentNotes } from "../brandon-store.js";

// Minimal chainable Supabase mock covering the calls the handler makes:
// from(t).select(cols).order(...)            → list
// from(t).insert(row).select(cols).maybeSingle()
// from(t).update(patch).eq(c,v).select(cols).maybeSingle()
function mockSupabase(store) {
  let nextId = store.length + 1;
  return {
    from() {
      const ctx = {};
      const api = {
        select() { return api; },
        order() { return Promise.resolve({ data: [...store].reverse(), error: null }); }, // newest first
        insert(row) { ctx.op = "insert"; ctx.row = { id: `n${nextId++}`, reply: null, status: "open", created_at: new Date().toISOString(), ...row }; return api; },
        update(patch) { ctx.op = "update"; ctx.patch = patch; return api; },
        eq(_c, v) { ctx.id = v; return api; },
        maybeSingle() {
          if (ctx.op === "insert") { store.push(ctx.row); return Promise.resolve({ data: ctx.row, error: null }); }
          if (ctx.op === "update") { const r = store.find((x) => x.id === ctx.id); Object.assign(r, ctx.patch); return Promise.resolve({ data: r, error: null }); }
          return Promise.resolve({ data: null, error: null });
        },
      };
      return api;
    },
  };
}

function mockRes() {
  return { statusCode: 0, body: null, headers: {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; } };
}

function captureLogs(fn) {
  const logs = [];
  const orig = console.log, origErr = console.error;
  console.log = (...a) => logs.push(a.join(" "));
  console.error = (...a) => logs.push("ERR " + a.join(" "));
  return Promise.resolve(fn()).finally(() => { console.log = orig; console.error = origErr; }).then(() => logs);
}

test("POST creates a note and best-effort emails (simulated log when no RESEND key)", async () => {
  const store = [];
  const res = mockRes();
  delete process.env.RESEND_API_KEY;
  process.env.CONTENT_NOTES_EMAIL = "daniel@example.com";
  const logs = await captureLogs(() =>
    handleContentNotes({ method: "POST", body: { note: "swap the music", post_id: "p1", post_title: "Reel: villa" } }, res, mockSupabase(store)));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.note, "swap the music");
  assert.equal(res.body.status, "open");
  assert.equal(store.length, 1);
  // Email path ran and logged the simulated send with the right subject.
  assert.ok(logs.some((l) => l.includes("SIMULATED email") && l.includes("Content note from Brandon — Reel: villa")), logs.join("\n"));
});

test("POST with empty note → 400, nothing saved, no email", async () => {
  const store = [];
  const res = mockRes();
  await handleContentNotes({ method: "POST", body: { note: "   " } }, res, mockSupabase(store));
  assert.equal(res.statusCode, 400);
  assert.equal(store.length, 0);
});

test("GET lists notes newest-first", async () => {
  const store = [
    { id: "a", note: "first", status: "open", created_at: "2027-01-01" },
    { id: "b", note: "second", status: "open", created_at: "2027-01-02" },
  ];
  const res = mockRes();
  await handleContentNotes({ method: "GET" }, res, mockSupabase(store));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.map((n) => n.id), ["b", "a"]);
});

test("PATCH marks a note done with a reply", async () => {
  const store = [{ id: "a", note: "x", status: "open", reply: null, created_at: "2027-01-01" }];
  const res = mockRes();
  await handleContentNotes({ method: "PATCH", query: { id: "a" }, body: { status: "done", reply: "handled" } }, res, mockSupabase(store));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.status, "done");
  assert.equal(res.body.reply, "handled");
  assert.equal(store[0].status, "done");
});

test("email failure never fails the note creation", async () => {
  const store = [];
  const res = mockRes();
  // Force the Resend branch, then make fetch throw — the note must still save (200).
  process.env.RESEND_API_KEY = "re_test";
  process.env.CONTENT_NOTES_EMAIL = "daniel@example.com";
  const origFetch = globalThis.fetch;
  globalThis.fetch = () => Promise.reject(new Error("network down"));
  try {
    await captureLogs(() => handleContentNotes({ method: "POST", body: { note: "general idea" } }, res, mockSupabase(store)));
  } finally {
    globalThis.fetch = origFetch;
    delete process.env.RESEND_API_KEY;
  }
  assert.equal(res.statusCode, 200);
  assert.equal(store.length, 1);
});

// A Supabase mock where the timestamp column isn't migrated: any select whose column list
// includes "timestamp_seconds" fails as Postgres would (42703), the base-column select
// succeeds. Exercises the handler's fall-back so notes never vanish before the ALTER runs.
function mockSupabaseNoTsColumn(store) {
  return {
    from() {
      const ctx = {};
      const api = {
        select(cols) { ctx.cols = String(cols); return api; },
        order() {
          if (ctx.cols.includes("timestamp_seconds")) return Promise.resolve({ data: null, error: { code: "42703", message: 'column brandon_content_notes.timestamp_seconds does not exist' } });
          return Promise.resolve({ data: [...store].reverse(), error: null });
        },
      };
      return api;
    },
  };
}

test("GET falls back to base columns when timestamp_seconds isn't migrated (notes still load)", async () => {
  const store = [
    { id: "a", note: "first", status: "open", created_at: "2027-01-01" },
    { id: "b", note: "second", status: "open", created_at: "2027-01-02" },
  ];
  const res = mockRes();
  await handleContentNotes({ method: "GET" }, res, mockSupabaseNoTsColumn(store));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.map((n) => n.id), ["b", "a"]); // not hidden as a "missing table"
});

test("POST persists timestamp_seconds when the column exists", async () => {
  const store = [];
  const res = mockRes();
  delete process.env.RESEND_API_KEY;
  await captureLogs(() => handleContentNotes({ method: "POST", body: { note: "fix the cut", post_id: "p1", post_title: "Reel", timestamp_seconds: 42 } }, res, mockSupabase(store)));
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.timestamp_seconds, 42);
  assert.equal(store.length, 1);
});

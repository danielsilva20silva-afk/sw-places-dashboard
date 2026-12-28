import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { handleContentCalendar, handleContentUpdate } from "../brandon-store.js";

const TOKEN = "write-token-for-tests";
const ENV = { SILVA_OS_FEED_URL: "https://silva.test/feed", SILVA_OS_FEED_TOKEN: "feed-token", SILVA_OS_WRITE_URL: "https://silva.test/write", SILVA_OS_WRITE_TOKEN: TOKEN };
const realFetch = globalThis.fetch;
const realError = console.error;
let saved, calls, store, answer;

beforeEach(() => {
  saved = Object.fromEntries(Object.keys(ENV).map((k) => [k, process.env[k]]));
  Object.assign(process.env, ENV);
  calls = [];
  store = { id: "j02", date: "2027-01-02", status: "scheduled", platforms: ["instagram"], type: "reel", title: "T", caption: "old", thumbnailUrl: null, portalUrl: "https://portal" };
  answer = null;
  console.error = () => {};
  globalThis.fetch = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    const json = (status, body) => new Response(JSON.stringify(body), { status });
    if (String(url).includes("/feed")) return json(200, { posts: [store] });
    if (answer) return answer();
    const b = JSON.parse(init.body);
    store = { ...store, ...(b.op === "move" ? { date: b.newDate } : b.op === "caption" ? { caption: b.caption } : { platforms: b.platforms }) };
    return json(200, { post: store });
  };
});
afterEach(() => {
  globalThis.fetch = realFetch;
  console.error = realError;
  for (const [k, v] of Object.entries(saved)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
});

const mockRes = () => ({ statusCode: 0, body: null, headers: {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; } });
const run = async (fn, req) => { const res = mockRes(); await fn(req, res); return res; };
const read = (query = {}) => run(handleContentCalendar, { method: "GET", query });
const write = (body) => run(handleContentUpdate, { method: "POST", session: { name: "Brandon" }, body: { postId: "j02", editedBy: "Mallory", ...body } });

test("a write sends the token server-side, returns the safe post and clears the calendar cache", async () => {
  await read({ fresh: "1" });
  assert.equal((await read()).body.cached, true);
  const res = await write({ op: "move", newDate: "2027-01-05" });
  assert.equal(res.statusCode, 200);
  assert.equal(res.body.post.date, "2027-01-05");
  assert.equal("portalUrl" in res.body.post, false);
  const sent = calls.at(-1);
  assert.equal(sent.url, "https://silva.test/write?client=brandon");
  assert.equal(sent.init.headers["x-write-token"], TOKEN);
  assert.equal(JSON.parse(sent.init.body).editedBy, "Brandon");
  assert.equal(JSON.stringify(res.body).includes(TOKEN), false);
  const after = await read();
  assert.equal(after.body.cached, false);
  assert.equal(after.body.posts[0].date, "2027-01-05");
});

test("a refusal passes through and leaves the cache alone", async () => {
  await read({ fresh: "1" });
  answer = async () => new Response(JSON.stringify({ error: "platform_scheduled", message: "It's already scheduled for Instagram." }), { status: 409 });
  const res = await write({ op: "platforms", platforms: ["tiktok"] });
  assert.equal(res.statusCode, 409);
  assert.deepEqual(res.body, { error: "platform_scheduled", message: "It's already scheduled for Instagram." });
  assert.equal((await read()).body.cached, true);
});

test("a feed read that was under way during an edit isn't cached", async () => {
  await write({ op: "caption", caption: "one" }); // empties the cache
  const inner = globalThis.fetch;
  let release;
  globalThis.fetch = async (url, init) => {
    if (!String(url).includes("/feed")) return inner(url, init);
    const old = await inner(url, init);
    await new Promise((r) => { release = r; });
    return old;
  };
  const slow = read();
  while (!release) await new Promise((r) => setImmediate(r));
  globalThis.fetch = inner;
  await write({ op: "caption", caption: "two" });
  release();
  await slow;
  const next = await read();
  assert.equal(next.body.cached, false);
  assert.equal(next.body.posts[0].caption, "two");
});

test("unreachable → 502, not configured → 503, wrong method → 405, a bad body never leaves", async () => {
  answer = async () => { throw new Error("network"); };
  assert.equal((await write({ op: "caption", caption: "x" })).statusCode, 502);
  calls = [];
  assert.equal((await write({ op: "delete" })).statusCode, 400);
  delete process.env.SILVA_OS_WRITE_TOKEN;
  assert.equal((await write({ op: "caption", caption: "x" })).statusCode, 503);
  assert.equal(calls.length, 0);
  const get = await run(handleContentUpdate, { method: "GET", query: {} });
  assert.equal(get.statusCode, 405);
  assert.equal(get.headers.Allow, "POST");
});

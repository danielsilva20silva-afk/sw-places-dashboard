import { test } from "node:test";
import assert from "node:assert/strict";
import { manychatAuthorized, requireManychat } from "./manychatAuth.js";

const reqWith = (secretHeader) => ({
  headers: secretHeader === undefined ? {} : { "x-manychat-secret": secretHeader },
});

function mockRes() {
  return {
    statusCode: 0,
    body: undefined,
    status(code) { this.statusCode = code; return this; },
    json(obj) { this.body = obj; return this; },
  };
}

// ── manychatAuthorized: the pure predicate ──

test("unset secret → allowed, whatever the header", () => {
  assert.equal(manychatAuthorized(reqWith(undefined), undefined), true);
  assert.equal(manychatAuthorized(reqWith(undefined), ""), true);
  assert.equal(manychatAuthorized(reqWith("anything"), "   "), true); // blank/whitespace = unset
  assert.equal(manychatAuthorized(reqWith("anything"), null), true);
});

test("set + correct header → allowed", () => {
  assert.equal(manychatAuthorized(reqWith("s3cret"), "s3cret"), true);
});

test("set + wrong header → not allowed", () => {
  assert.equal(manychatAuthorized(reqWith("nope"), "s3cret"), false);
});

test("set + missing header → not allowed", () => {
  assert.equal(manychatAuthorized(reqWith(undefined), "s3cret"), false);
});

test("set + non-string header (array / number) → not allowed", () => {
  assert.equal(manychatAuthorized({ headers: { "x-manychat-secret": ["s3cret"] } }, "s3cret"), false);
  assert.equal(manychatAuthorized({ headers: { "x-manychat-secret": 123 } }, "123"), false);
});

test("length mismatch is rejected without throwing (constant-time safe)", () => {
  assert.equal(manychatAuthorized(reqWith("s3cre"), "s3cret"), false);
  assert.equal(manychatAuthorized(reqWith("s3cretlonger"), "s3cret"), false);
});

// ── requireManychat: the handler guard ──

test("guard allows and does not answer when unset", () => {
  const res = mockRes();
  assert.equal(requireManychat(reqWith(undefined), res, ""), true);
  assert.equal(res.statusCode, 0); // never touched the response
});

test("guard allows and does not answer when set + correct", () => {
  const res = mockRes();
  assert.equal(requireManychat(reqWith("s3cret"), res, "s3cret"), true);
  assert.equal(res.statusCode, 0);
});

test("guard answers 401 when set + wrong/missing", () => {
  for (const header of [undefined, "wrong"]) {
    const res = mockRes();
    assert.equal(requireManychat(reqWith(header), res, "s3cret"), false);
    assert.equal(res.statusCode, 401);
    assert.deepEqual(res.body, { error: "Unauthorized" });
  }
});

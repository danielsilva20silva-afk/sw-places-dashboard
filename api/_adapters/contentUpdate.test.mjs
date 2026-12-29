import { test } from "node:test";
import assert from "node:assert/strict";
import { buildContentWrite, contentWriteUrl, mapContentWriteResult, sanitizeContentPost, mergeEditedPost } from "./contentUpdate.js";

const base = { postId: "j02" };
const by = { editedBy: "Brandon" };
const build = (body) => buildContentWrite(body, "Brandon");

test("each op passes on only its own field", () => {
  const extra = { approval: "x", workNotes: "x", client: "other", newDate: "2027-01-05", platforms: ["instagram"], caption: "Hi\n\nthere " };
  assert.deepEqual(build({ ...base, ...extra, op: "move", month: "2027-01" }).payload, { op: "move", ...base, ...by, month: "2027-01", newDate: "2027-01-05" });
  assert.deepEqual(build({ ...base, ...extra, op: "platforms" }).payload, { op: "platforms", ...base, ...by, platforms: ["instagram"] });
  assert.deepEqual(build({ ...base, ...extra, op: "caption" }).payload, { op: "caption", ...base, ...by, caption: "Hi\n\nthere " });
  assert.equal(build({ ...base, op: "caption", caption: "" }).payload.caption, "");
});

test("editedBy is the session's name, never the body's", () => {
  assert.equal(build({ ...base, op: "move", editedBy: "Daniel" }).payload.editedBy, "Brandon");
  assert.equal(buildContentWrite({ ...base, op: "move", editedBy: "Daniel" }, undefined).error, "edited_by_required");
});

test("refuses an unknown op, a missing post, no caption", () => {
  assert.equal(build({ ...base, op: "delete" }).error, "unknown_op");
  assert.equal(build({ op: "move" }).error, "invalid_post_id");
  assert.equal(build({ ...base, op: "caption" }).error, "invalid_caption");
  assert.equal(build(null).error, "unknown_op");
});

test("the client is always brandon", () => {
  assert.equal(contentWriteUrl("https://x.test/api/w"), "https://x.test/api/w?client=brandon");
  assert.equal(contentWriteUrl("https://x.test/api/w?client=other"), "https://x.test/api/w?client=brandon");
});

test("refusals keep their status and words", () => {
  for (const [status, error] of [[400, "past"], [403, "story_read_only"], [404, "post_not_found"], [409, "platform_scheduled"]]) {
    assert.deepEqual(mapContentWriteResult(status, { error, message: "Its own words.", internal: "x" }), { status, body: { error, message: "Its own words." } });
  }
  const r = mapContentWriteResult(401, { error: "unauthorized" });
  assert.equal(r.status, 401);
  assert.match(r.body.message, /isn't authorised/);
});

test("anything unexpected is a 502 with a plain message", () => {
  for (const [status, data] of [[500, { error: "unavailable" }], [0, null], [200, null], [200, { post: {} }], [302, null]]) {
    assert.equal(mapContentWriteResult(status, data).status, 502);
  }
});

test("the post keeps only the safe fields, with the whole caption", () => {
  const caption = "Line\n\n" + "word ".repeat(400);
  const p = sanitizeContentPost({ id: "j02", date: "2027-01-02", status: "scheduled", platforms: ["instagram"], type: "reel", title: "T", caption, thumbnailUrl: null, videoUrl: null, portalUrl: "https://portal", workNotes: "secret" });
  assert.deepEqual(Object.keys(p).sort(), ["caption", "date", "id", "platforms", "status", "thumbnailUrl", "title", "type", "videoUrl"]);
  assert.equal(p.caption, caption);
});

test("thumbnailUrl and videoUrl pass through; nothing else new is let in", () => {
  const p = sanitizeContentPost({
    id: "v1", status: "scheduled",
    thumbnailUrl: "  https://cdn/thumb.jpg  ", videoUrl: " https://signed/stream.mp4?sig=abc ",
    portalUrl: "https://portal", streamKey: "secret", downloadUrl: "https://dl",
  });
  assert.equal(p.thumbnailUrl, "https://cdn/thumb.jpg"); // trimmed
  assert.equal(p.videoUrl, "https://signed/stream.mp4?sig=abc");
  assert.equal(p.portalUrl, undefined);   // dropped — Brandon has no portal access
  assert.equal(p.streamKey, undefined);   // not in the allowlist
  assert.equal(p.downloadUrl, undefined); // not in the allowlist
  // A post with no media → both null (UI shows a platform icon, no player).
  const none = sanitizeContentPost({ id: "v2" });
  assert.equal(none.thumbnailUrl, null);
  assert.equal(none.videoUrl, null);
});

test("mergeEditedPost keeps the last feed payload's media when the write response lacks it", () => {
  const prev = { id: "p1", caption: "old", thumbnailUrl: "https://cdn/t.jpg", videoUrl: "https://signed/v.mp4", date: "2027-01-02" };
  // A caption write response carries no media (both null after sanitize).
  const resp = sanitizeContentPost({ id: "p1", caption: "new", status: "scheduled", date: "2027-01-02" });
  const merged = mergeEditedPost(prev, resp);
  assert.equal(merged.caption, "new");                       // the edit wins
  assert.equal(merged.thumbnailUrl, "https://cdn/t.jpg");    // media preserved
  assert.equal(merged.videoUrl, "https://signed/v.mp4");
  // If the response ever DID carry fresh media, it wins over the old.
  const withMedia = mergeEditedPost(prev, { ...resp, thumbnailUrl: "https://cdn/new.jpg", videoUrl: "https://signed/new.mp4" });
  assert.equal(withMedia.thumbnailUrl, "https://cdn/new.jpg");
  assert.equal(withMedia.videoUrl, "https://signed/new.mp4");
  // No prev media → stays null (nothing to preserve).
  assert.equal(mergeEditedPost({ id: "p1" }, resp).videoUrl, null);
});

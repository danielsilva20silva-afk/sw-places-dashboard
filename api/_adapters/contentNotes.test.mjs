import { test } from "node:test";
import assert from "node:assert/strict";
import { buildNoteInsert, noteContext, noteEmail, sanitizeNoteStatus, buildNoteUpdate, normalizeTimestampSeconds, formatTimestamp } from "./contentNotes.js";

test("buildNoteInsert requires note text", () => {
  assert.deepEqual(buildNoteInsert({ note: "" }), { error: "Note text is required." });
  assert.deepEqual(buildNoteInsert({ note: "   " }), { error: "Note text is required." });
  assert.deepEqual(buildNoteInsert({}), { error: "Note text is required." });
});

test("buildNoteInsert maps post / day / general notes", () => {
  assert.deepEqual(buildNoteInsert({ note: " needs a better hook ", post_id: "p1", post_title: " Reel: villa ", day: "" }).row,
    { post_id: "p1", post_title: "Reel: villa", day: null, note: "needs a better hook" });
  assert.deepEqual(buildNoteInsert({ note: "post on this day", day: "2027-01-07T00:00:00Z" }).row,
    { post_id: null, post_title: null, day: "2027-01-07", note: "post on this day" });
  assert.deepEqual(buildNoteInsert({ note: "general idea" }).row,
    { post_id: null, post_title: null, day: null, note: "general idea" });
  // a non-date day string is dropped, not stored
  assert.equal(buildNoteInsert({ note: "x", day: "soon" }).row.day, null);
});

test("noteContext prioritises title → post id → day → General", () => {
  assert.equal(noteContext({ post_title: "Reel: villa", post_id: "p1", day: "2027-01-01" }), "Reel: villa");
  assert.equal(noteContext({ post_id: "p1", day: "2027-01-01" }), "post p1");
  assert.equal(noteContext({ day: "2027-01-01T10:00" }), "2027-01-01");
  assert.equal(noteContext({}), "General");
});

test("noteEmail builds subject + body with context", () => {
  const post = noteEmail({ post_title: "Reel: villa", note: "swap the music" });
  assert.equal(post.subject, "Content note from Brandon — Reel: villa");
  assert.match(post.text, /Context: Reel: villa/);
  assert.match(post.text, /Post: Reel: villa/);
  assert.match(post.text, /swap the music/);

  const day = noteEmail({ day: "2027-01-07", note: "post something here" });
  assert.equal(day.subject, "Content note from Brandon — 2027-01-07");
  assert.match(day.text, /Day: 2027-01-07/);
  assert.doesNotMatch(day.text, /Post:/);

  const gen = noteEmail({ note: "general request" });
  assert.equal(gen.subject, "Content note from Brandon — General");
});

test("sanitizeNoteStatus only allows open/done", () => {
  assert.equal(sanitizeNoteStatus("done"), "done");
  assert.equal(sanitizeNoteStatus("DONE"), "done");
  assert.equal(sanitizeNoteStatus("open"), "open");
  assert.equal(sanitizeNoteStatus("garbage"), "open");
  assert.equal(sanitizeNoteStatus(""), "open");
});

test("buildNoteUpdate: default marks done; explicit status/reply respected", () => {
  assert.deepEqual(buildNoteUpdate({}), { status: "done" });
  assert.deepEqual(buildNoteUpdate({ reply: " on it " }), { reply: "on it" });
  assert.deepEqual(buildNoteUpdate({ status: "open" }), { status: "open" });
  assert.deepEqual(buildNoteUpdate({ status: "done", reply: "done!" }), { status: "done", reply: "done!" });
  assert.deepEqual(buildNoteUpdate({ reply: "" }), { reply: null });
});

test("normalizeTimestampSeconds: clean non-negative integer or null", () => {
  assert.equal(normalizeTimestampSeconds(42), 42);
  assert.equal(normalizeTimestampSeconds("125"), 125);
  assert.equal(normalizeTimestampSeconds(12.9), 12);   // floored
  assert.equal(normalizeTimestampSeconds(0), 0);
  assert.equal(normalizeTimestampSeconds(null), null);
  assert.equal(normalizeTimestampSeconds(""), null);
  assert.equal(normalizeTimestampSeconds(-5), null);
  assert.equal(normalizeTimestampSeconds("abc"), null);
});

test("formatTimestamp: m:ss, zero-padded seconds; blank when absent", () => {
  assert.equal(formatTimestamp(42), "0:42");
  assert.equal(formatTimestamp(5), "0:05");
  assert.equal(formatTimestamp(125), "2:05");
  assert.equal(formatTimestamp(0), "0:00");
  assert.equal(formatTimestamp(null), "");
  assert.equal(formatTimestamp(-1), "");
});

test("buildNoteInsert: timestamp present → included; absent → column not referenced", () => {
  // Present (and floored).
  const withTs = buildNoteInsert({ note: "fix the cut", post_id: "p1", post_title: "Reel", timestamp_seconds: 42.7 });
  assert.equal(withTs.row.timestamp_seconds, 42);
  assert.equal(withTs.row.note, "fix the cut");
  // Absent → the key is omitted entirely (so a pre-migration insert never touches it).
  const noTs = buildNoteInsert({ note: "general" });
  assert.equal("timestamp_seconds" in noTs.row, false);
  // Invalid → treated as absent.
  const bad = buildNoteInsert({ note: "x", timestamp_seconds: -3 });
  assert.equal("timestamp_seconds" in bad.row, false);
});

test("noteEmail: timestamped note shows m:ss in subject + body; plain note unchanged", () => {
  const stamped = noteEmail({ note: "tighten here", post_title: "Villa reel", timestamp_seconds: 125 });
  assert.equal(stamped.subject, "Content note from Brandon — Villa reel @ 2:05");
  assert.match(stamped.text, /Video timestamp: 2:05/);
  assert.match(stamped.text, /Post: Villa reel/);
  const plain = noteEmail({ note: "no timestamp", post_title: "Villa reel" });
  assert.equal(plain.subject, "Content note from Brandon — Villa reel");
  assert.doesNotMatch(plain.text, /Video timestamp/);
});

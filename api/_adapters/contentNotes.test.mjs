import { test } from "node:test";
import assert from "node:assert/strict";
import { buildNoteInsert, noteContext, noteEmail, sanitizeNoteStatus, buildNoteUpdate } from "./contentNotes.js";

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

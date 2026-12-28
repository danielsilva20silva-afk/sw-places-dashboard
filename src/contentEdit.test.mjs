import { test } from "node:test";
import assert from "node:assert/strict";
import { canEditPost, isPastDay, lisbonToday, platformChoices, readOnlyReason, samePlatforms, samePost, withDay } from "./contentEdit.js";

test("only a scheduled post with a day is editable; the rest say why", () => {
  assert.equal(canEditPost({ status: "scheduled", date: "2027-01-02" }), true);
  assert.equal(readOnlyReason({ status: "scheduled", date: "2027-01-02" }), null);
  for (const p of [{ status: "published", date: "2027-01-02" }, { status: "failed", date: "2027-01-02" }, { status: "backlog", date: null }, null]) {
    assert.equal(canEditPost(p), false);
    assert.ok(readOnlyReason(p));
  }
});

test("past days: before today in Lisbon", () => {
  assert.equal(lisbonToday(new Date("2026-07-01T23:30:00Z")), "2026-07-02"); // summer time
  assert.equal(isPastDay("2026-12-27", "2026-12-28"), true);
  assert.equal(isPastDay("2026-12-28", "2026-12-28"), false);
});

test("moving keeps the hour; posts match by id and month", () => {
  assert.equal(withDay({ date: "2027-01-02T18:30:00+00:00" }, "2027-01-05").date, "2027-01-05T18:30:00+00:00");
  assert.equal(withDay({ date: "2027-01-02" }, "2027-01-05").date, "2027-01-05");
  assert.equal(samePost({ id: "a", date: "2027-01-02" }, { id: "a", date: "2027-01-09" }), true);
  assert.equal(samePost({ id: "a", date: "2027-01-02" }, { id: "a", date: "2027-02-02" }), false);
});

test("platforms: the four, plus what the post already has", () => {
  assert.deepEqual(platformChoices({ platforms: ["linkedin", "instagram"] }), ["instagram", "facebook", "tiktok", "youtube", "linkedin"]);
  assert.equal(samePlatforms(["a", "b"], ["b", "a"]), true);
  assert.equal(samePlatforms(["a"], ["a", "b"]), false);
});

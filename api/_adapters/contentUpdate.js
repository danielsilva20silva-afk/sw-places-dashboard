// Pure mapping logic for editing posts on brandon's content calendar
// (api/brandon-store.js?resource=content-update → Silva OS calendar-write). No I/O —
// imported by the serverless handler AND unit tested directly. Silva OS owns the rules
// (past days, published posts, platforms); here we only shape the request and make its
// answers safe for the browser.

const s = (v) => (v == null ? "" : String(v));

// Map a raw Silva OS post to the minimal, safe shape the dashboard renders. Only these
// fields cross to the frontend; portalUrl and any other field are discarded.
export function sanitizeContentPost(p) {
  const platforms = Array.isArray(p?.platforms) ? p.platforms.map(s).filter(Boolean) : [];
  const status = s(p?.status).trim().toLowerCase();
  return {
    id: s(p?.id),
    date: s(p?.date).trim() || null,          // ISO date (YYYY-MM-DD…) or null → backlog
    status: ["scheduled", "published", "failed", "backlog"].includes(status) ? status : "backlog",
    platforms,
    type: s(p?.type).trim() || null,
    title: s(p?.title).trim(),                // short label for cards
    caption: s(p?.caption),                   // the whole caption, as the editor edits it
    thumbnailUrl: s(p?.thumbnailUrl).trim() || null, // null → UI shows a platform icon
    videoUrl: s(p?.videoUrl).trim() || null,  // signed ~48h streaming link, or null (no video)
  };
}

// Apply a calendar-write response over the post as it was. Silva OS's write answers DON'T
// carry the media fields (thumbnailUrl / videoUrl — a signed streaming link regenerated
// only on a feed read), so a naive replace would blank the thumbnail and drop the player
// after a drag or a caption/platform edit. Keep the last feed payload's media whenever the
// write response doesn't include its own (it never does today, but if it ever did, it wins).
export function mergeEditedPost(prev, next) {
  if (!next) return next;
  const merged = { ...next };
  if (merged.thumbnailUrl == null && prev && prev.thumbnailUrl != null) merged.thumbnailUrl = prev.thumbnailUrl;
  if (merged.videoUrl == null && prev && prev.videoUrl != null) merged.videoUrl = prev.videoUrl;
  return merged;
}

// Request body from the browser → the body Silva OS takes. `editor` is the verified session's
// name: Silva OS records it, and a name in the body is ignored. Returns { payload } or
// { error, message }. Only the op's own field is passed on, never anything extra.
export function buildContentWrite(body, editor) {
  const bad = (error, message) => ({ error, message });
  const op = s(body?.op).trim();
  if (!["move", "platforms", "caption"].includes(op)) return bad("unknown_op", "That change isn't supported.");
  const postId = s(body?.postId).trim();
  if (!postId) return bad("invalid_post_id", "The post is missing. Reload the page.");
  const editedBy = s(editor).trim();
  if (!editedBy) return bad("edited_by_required", "Sign in again to edit posts.");

  const payload = { op, postId, editedBy };
  // Post ids are only unique within a month: saying which one avoids an ambiguous match.
  const month = s(body?.month).trim();
  if (/^\d{4}-\d{2}$/.test(month)) payload.month = month;

  if (op === "move") payload.newDate = s(body?.newDate).trim();
  else if (op === "platforms") payload.platforms = Array.isArray(body?.platforms) ? body.platforms.map(s) : [];
  else {
    if (typeof body?.caption !== "string") return bad("invalid_caption", "The caption is missing.");
    payload.caption = body.caption;
  }
  return { payload };
}

// Silva OS's URL for this client, whether or not the env value already has a query.
export function contentWriteUrl(base) {
  const url = new URL(base);
  url.searchParams.set("client", "brandon");
  return url.toString();
}

const FALLBACK = {
  401: "The dashboard isn't authorised to edit the calendar. Please tell Silva Visuals.",
  404: "The post wasn't found. Reload the page.",
  429: "Too many changes in the last hour. Try again later.",
};

// Silva OS's answer (HTTP status + parsed JSON or null) → { status, body } for the browser.
// Its refusals keep their status and their words; anything unexpected is a plain 502.
export function mapContentWriteResult(status, data) {
  if (status === 200) {
    const post = sanitizeContentPost(data?.post);
    if (post.id) return { status: 200, body: { post } };
  } else if (status >= 400 && status < 500) {
    return {
      status,
      body: {
        error: s(data?.error) || "rejected",
        message: s(data?.message).trim() || FALLBACK[status] || "The change wasn't accepted.",
      },
    };
  }
  return { status: 502, body: { error: "unavailable", message: "Couldn't confirm the change. Reload the page to check, then try again." } };
}

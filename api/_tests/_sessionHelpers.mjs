import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const SECRET = "test-secret-test-secret-test-secret-1234";
export const mockRes = () => ({ statusCode: 0, body: null, headers: {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, send(b) { this.body = b; return this; }, setHeader(k, v) { this.headers[k] = v; } });
export const call = async (fn, req) => { const res = mockRes(); await fn({ query: {}, headers: {}, body: {}, ...req }, res); return res; };

// Every serverless function (api/*.js without a leading underscore).
export const FUNCTIONS = readdirSync(fileURLToPath(new URL("..", import.meta.url))).filter((f) => f.endsWith(".js") && !f.startsWith("_"));
// Not behind the session, on purpose:
export const EXEMPT = {
  "ai-reply.js": "ManyChat's webhook; frozen file",
  "log-flow-message.js": "called by ManyChat flows, which can't sign in",
  "admin-backfill-usernames.js": "its own x-admin-token",
  "brandon-store.js": "checked resource by resource",
};
export const METHODS = ["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE"];

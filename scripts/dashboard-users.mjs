// Makes the two sign-in env vars of a dashboard: node scripts/dashboard-users.mjs
// Asks for each person's name, email and a NEW password (typed hidden), then prints
// DASHBOARD_USERS (names, emails and scrypt hashes, no passwords) and a new
// DASHBOARD_SESSION_SECRET, to paste into that project's settings on Vercel. Saves nothing.
import crypto from "node:crypto";
import readline from "node:readline";
import { hashPassword } from "../api/_session.js";

/* global process */
const MIN = 12;
let hidden = false;
const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
const write = rl._writeToOutput.bind(rl);
rl._writeToOutput = (text) => { if (!hidden) write(text); };
const ask = (q, secret = false) => new Promise((done) => {
  rl.question(q, (v) => { hidden = false; if (secret) process.stdout.write("\n"); done(v); });
  hidden = secret;
});

console.log("One dashboard at a time. Leave the name empty when everyone is in.");
console.log('For Brandon\'s dashboard use exactly "Daniel" and "Brandon": Silva OS goes by the name.\n');
const users = [];
for (;;) {
  const name = (await ask("Name: ")).trim();
  if (!name) break;
  const email = (await ask("Email: ")).trim().toLowerCase();
  if (!/^\S+@\S+$/.test(email)) { console.log("That isn't an email. Start this person again.\n"); continue; }
  const password = await ask(`New password (${MIN}+ characters, hidden): `, true);
  if (password.length < MIN) { console.log("Too short. Start this person again.\n"); continue; }
  if (password !== (await ask("Same password again: ", true))) { console.log("They don't match. Start this person again.\n"); continue; }
  users.push({ name, email, hash: await hashPassword(password) });
  console.log(`${name} added.\n`);
}
rl.close();
if (!users.length) { console.log("Nobody added, nothing to set."); process.exit(1); }
console.log(`\nDASHBOARD_USERS\n${JSON.stringify(users)}\n\nDASHBOARD_SESSION_SECRET\n${crypto.randomBytes(32).toString("base64url")}\n`);

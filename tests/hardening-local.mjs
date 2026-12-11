import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";

const base = new URL(process.env.GFES_TEST_URL ?? "http://localhost:4310");
assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(base.hostname), "attack tests are local-only");
const sqlDir = new URL("../.wrangler/state/v3/d1/miniflare-D1DatabaseObject/", import.meta.url);
const files = (await readdir(sqlDir)).filter((file) => file.endsWith(".sqlite") && file !== "metadata.sqlite");
assert.equal(files.length, 1, "requires one isolated local D1 database");
const db = new DatabaseSync(new URL(files[0], sqlDir).pathname);
db.exec("PRAGMA busy_timeout = 5000");
const send = (path, options) => fetch(new URL(path, base), options);
async function login(role, email, password = role === "admin" ? "13245678" : "12345678") {
  const response = await send("/api/auth", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ role, email, password }) });
  const body = await response.json();
  assert.equal(response.status, 200, JSON.stringify(body));
  return { cookie: response.headers.get("set-cookie").split(";")[0], csrf: body.csrfToken, role };
}
const checks = [];
const consumer = await login("consumer", "consumer001");
const farmer = await login("farmer", "farmer001");
const admin = await login("admin", "admin001");
const headers = (session) => ({ cookie: session.cookie, "x-gfes-role": session.role, "x-gfes-csrf": session.csrf });
try {
  // Same-day ISO timestamps used to compare greater than SQLite's space-separated timestamp.
  const token = createHash("sha256").update(decodeURIComponent(consumer.cookie.split("=")[1])).digest("hex");
  db.prepare("UPDATE auth_sessions SET expires_at = ? WHERE token = ?").run(new Date(Date.now() - 60000).toISOString(), token);
  assert.equal((await send("/api/auth", { headers: headers(consumer) })).status, 401);
  checks.push("same-day expired session rejected");
  assert.equal((await send("/api/auth", { headers: { cookie: "gfes_session_consumer=%E0%A4%A" } })).status, 401);
  checks.push("malformed cookie returns 401, never 500");
  db.prepare("UPDATE account_controls SET status = 'suspended' WHERE profile_id = 'platform-admin'").run();
  assert.equal((await send("/api/platform", { headers: headers(admin) })).status, 401);
  db.prepare("UPDATE account_controls SET status = 'active' WHERE profile_id = 'platform-admin'").run();
  checks.push("suspended admin session rejected");
  for (const path of ["/api/greenfin/results", "/api/greenfin/documents", "/api/greenfin/bank-cases"]) {
    const r = await send(path, { headers: headers(farmer) });
    assert.match(r.headers.get("cache-control"), /no-store/);
  }
  checks.push("private GreenFin responses never cache");
  const file = await readFile(new URL("../public/documents/GFES_GreenFin_已核驗友善耕作行動證明.pdf", import.meta.url));
  const form = new FormData(); form.set("file", new File([file], "proof.pdf", { type: "application/pdf" })); form.set("domain", "GREEN_ACTION"); form.set("sourceLevel", "V3");
  assert.equal((await send("/api/greenfin/documents", { method: "POST", headers: headers(farmer), body: form })).status, 400);
  checks.push("self-declared official V3 source rejected");
  const payload = { dimension: "減量", actionLevel: "BASIC", description: "date validation", actionDate: "2026-02-31", evidenceRecordIds: ["foreign"] };
  assert.equal((await send("/api/greenfin/actions", { method: "POST", headers: { ...headers(farmer), "content-type": "application/json" }, body: JSON.stringify(payload) })).status, 400);
  payload.evidenceRecordIds = Array.from({ length: 21 }, () => randomUUID()); payload.actionDate = "2026-01-01";
  assert.equal((await send("/api/greenfin/actions", { method: "POST", headers: { ...headers(farmer), "content-type": "application/json" }, body: JSON.stringify(payload) })).status, 400);
  checks.push("invalid calendar dates and oversized evidence lists rejected");
  db.prepare("UPDATE account_controls SET account_kind = 'real' WHERE profile_id = 'farmer-001'").run();
  assert.equal((await send("/api/greenfin/demo", { method: "POST", headers: { ...headers(farmer), "content-type": "application/json" }, body: "{}" })).status, 403);
  db.prepare("UPDATE account_controls SET account_kind = 'test' WHERE profile_id = 'farmer-001'").run();
  checks.push("real farmer cannot inject fixture verification data");
  const oversized = new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode(JSON.stringify({ x: "x".repeat(140 * 1024) }))); controller.close(); } });
  assert.equal((await send("/api/platform", { method: "POST", headers: { "content-type": "application/json" }, body: oversized, duplex: "half" })).status, 413);
  checks.push("chunked oversized JSON rejected without Content-Length");
  const ip = `198.51.100.${Math.floor(Math.random() * 200) + 1}`;
  // Invalid role avoids expensive password hashing while checking the shared edge counter.
  for (let n = 0; n < 300; n++) {
    assert.equal((await send("/api/auth", { method: "POST", headers: { "cf-connecting-ip": ip, "content-type": "application/json", "x-forwarded-for": `192.0.2.${n}` }, body: '{}' })).status, 400);
  }
  const limited = await send("/api/auth", { method: "POST", headers: { "cf-connecting-ip": ip, "content-type": "application/json", "x-forwarded-for": "203.0.113.240" }, body: '{}' });
  assert.equal(limited.status, 429); assert.ok(Number(limited.headers.get("retry-after")) > 0);
  checks.push("IP limit survives identifier/X-Forwarded-For rotation");
  console.log(JSON.stringify({ passed: true, checks }, null, 2));
} finally {
  db.prepare("UPDATE account_controls SET status = 'active' WHERE profile_id = 'platform-admin'").run();
  db.prepare("UPDATE account_controls SET account_kind = 'test' WHERE profile_id = 'farmer-001'").run();
  db.close();
}

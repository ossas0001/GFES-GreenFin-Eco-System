import { getRawDb } from "./index";
import { hashOpaqueToken } from "./credentials";

/** Shared, atomic limits survive isolate changes and concurrent login attempts. */
export async function consumeRateLimit(request: Request, scope: string, limit: number, windowSeconds: number) {
  // Cloudflare supplies this header at the edge. Never trust X-Forwarded-For here.
  const ip = request.headers.get("cf-connecting-ip") ?? "local";
  const key = `${scope}:${await hashOpaqueToken(ip)}`;
  const now = Math.floor(Date.now() / 1000);
  const db = await getRawDb();
  const result = await db.prepare(`INSERT INTO request_rate_limits (rate_key, hits, reset_at)
    VALUES (?, 1, ?) ON CONFLICT(rate_key) DO UPDATE SET
      hits = CASE WHEN reset_at <= ? THEN 1 ELSE hits + 1 END,
      reset_at = CASE WHEN reset_at <= ? THEN excluded.reset_at ELSE reset_at END
    RETURNING hits, reset_at`).bind(key, now + windowSeconds, now, now).first<{ hits: number; reset_at: number }>();
  if (!result || result.hits > limit) {
    return Response.json({ error: "操作過於頻繁，請稍後再試。" }, {
      status: 429, headers: { "Retry-After": String(Math.max(1, (result?.reset_at ?? now + windowSeconds) - now)), "Cache-Control": "no-store" },
    });
  }
  // Bounded, indexed housekeeping; a random identifier cannot grow the login table forever.
  if (Math.random() < 0.01) await db.prepare(`DELETE FROM request_rate_limits WHERE rate_key IN
    (SELECT rate_key FROM request_rate_limits WHERE reset_at < ? ORDER BY reset_at LIMIT 200)`).bind(now - 86400).run();
  return null;
}

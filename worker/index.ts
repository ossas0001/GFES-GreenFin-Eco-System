/** Cloudflare Worker entry point for the vinext-starter template. */
import { handleImageOptimization, DEFAULT_DEVICE_SIZES, DEFAULT_IMAGE_SIZES } from "vinext/server/image-optimization";
import handler from "vinext/server/app-router-entry";
import { boundedRequest, RequestLimitError } from "./http-security";
import { getAuthSession } from "../db/auth";
import { consumeRateLimit } from "../db/rate-limit";

interface Env {
  ASSETS: Fetcher;
  DB: D1Database;
  IMAGES: {
    input(stream: ReadableStream): {
      transform(options: Record<string, unknown>): {
        output(options: { format: string; quality: number }): Promise<{ response(): Response }>;
      };
    };
  };
}

interface ExecutionContext {
  waitUntil(promise: Promise<unknown>): void;
  passThroughOnException(): void;
}

// Image security config. SVG sources with .svg extension auto-skip the
// optimization endpoint on the client side (served directly, no proxy).
// To route SVGs through the optimizer (with security headers), set
// dangerouslyAllowSVG: true in next.config.js and uncomment below:
// const imageConfig: ImageConfig = { dangerouslyAllowSVG: true };

// Same-origin framing stays allowed for in-app PDF previews; other sites cannot embed the portals.
function withSecurityHeaders(response: Response, url: URL) {
  const secured = new Response(response.body, response);
  secured.headers.set("X-Frame-Options", "SAMEORIGIN");
  // Inline scripts/styles are emitted by the framework's streaming renderer; everything else is locked to this origin.
  secured.headers.set("Content-Security-Policy", [
    "default-src 'self'", "script-src 'self' 'unsafe-inline'", "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://images.pexels.com", "font-src 'self' data:", "connect-src 'self'",
    "frame-src 'self' blob:", "media-src 'self' blob:", "object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'self'",
  ].join("; "));
  secured.headers.set("X-Content-Type-Options", "nosniff");
  secured.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  if (url.pathname.startsWith("/api/") && url.pathname !== "/api/public" && url.pathname !== "/api/farmer-media") {
    secured.headers.set("Cache-Control", "private, no-store");
  }
  if (url.protocol === "https:") secured.headers.set("Strict-Transport-Security", "max-age=31536000");
  return secured;
}

const worker = {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/") && !["GET", "HEAD", "OPTIONS"].includes(request.method)) {
      try {
        const upload = url.pathname === "/api/uploads" || url.pathname === "/api/greenfin/documents" && request.method === "POST";
        if (upload && !await getAuthSession(request)) return withSecurityHeaders(Response.json({ error: "請先登入平台" }, { status: 401 }), url);
        if (url.pathname === "/api/register" || url.pathname === "/api/auth" && request.method === "POST") {
          const registration = url.pathname === "/api/register";
          // Login allows a whole class behind one school NAT; per-account lockout (5 failures／5 min) still stops guessing.
          const limited = await consumeRateLimit(request, registration ? "registration" : "login", registration ? 10 : 300, registration ? 3600 : 60);
          if (limited) return withSecurityHeaders(limited, url);
        } else {
          // Every write also rebuilds the caller's snapshot (~37 D1 reads), so cap scripted write bursts per IP.
          const limited = await consumeRateLimit(request, "write", 240, 60);
          if (limited) return withSecurityHeaders(limited, url);
        }
        request = await boundedRequest(request, upload ? 11 * 1024 * 1024 : 128 * 1024);
      } catch (error) {
        if (error instanceof RequestLimitError) return withSecurityHeaders(Response.json({ error: error.message }, { status: 413 }), url);
        throw error;
      }
    }

    if (url.pathname === "/_vinext/image") {
      const allowedWidths = [...DEFAULT_DEVICE_SIZES, ...DEFAULT_IMAGE_SIZES];
      return handleImageOptimization(request, {
        fetchAsset: (path) => env.ASSETS.fetch(new Request(new URL(path, request.url))),
        transformImage: async (body, { width, format, quality }) => {
          const result = await env.IMAGES.input(body).transform(width > 0 ? { width } : {}).output({ format, quality });
          return result.response();
        },
      }, allowedWidths);
    }

    return withSecurityHeaders(await handler.fetch(request, env, ctx), url);
  },
};

export default worker;

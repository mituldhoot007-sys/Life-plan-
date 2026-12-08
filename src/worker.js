// LifePlan Studio — Cloudflare Worker.
// Serves the planner (public/lifeplan.html) at "/", static files from ./public,
// and the live-market API under /api/market/*. No build step is needed.
import { GET as marketGET, setMarketEnv } from "./market.js";

const SECURITY_HEADERS = {
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
};

function withHeaders(response, extra = {}) {
  const headers = new Headers(response.headers);
  for (const [k, v] of Object.entries({ ...SECURITY_HEADERS, ...extra })) headers.set(k, v);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname.startsWith("/api/market/")) {
      if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
      setMarketEnv(env);
      return marketGET(request);
    }

    // Cloud sync needs a sign-in system; it is switched off on this deployment and
    // the page explains that plans are saved in the browser (with export/import).
    if (url.pathname.startsWith("/api/sync/")) {
      return Response.json(
        { disabled: true, error: "Cloud sync isn't switched on for this website." },
        { status: 404, headers: { "Cache-Control": "no-store" } },
      );
    }

    if ((request.method === "GET" || request.method === "HEAD") && (url.pathname === "/" || url.pathname === "/index.html")) {
      const asset = await env.ASSETS.fetch(new Request(new URL("/lifeplan.html", request.url), request));
      return withHeaders(asset, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "public, max-age=300" });
    }

    const asset = await env.ASSETS.fetch(request);
    return withHeaders(asset);
  },
};

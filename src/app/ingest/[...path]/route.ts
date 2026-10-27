import "server-only";
import { serverEnv } from "@/lib/env";
import { BodyTooLargeError, filterRequestHeaders, filterResponseHeaders, parsePosthogTarget, readBodyCapped, resolveIngestRoute } from "@/lib/posthog-proxy";

// Same-origin PostHog proxy (D-D26), replacing a next.config rewrite that forwarded every request header,
// including the Supabase session cookies (path "/"), to a third party. Only allow-listed paths and headers
// pass, the client IP is not forwarded, and no cookie is ever set. Excluded from the proxy.ts matcher.

const MAX_BODY_BYTES = 1_000_000;
const TIMEOUT_MS = 10_000;

const plain = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

async function forward(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const route = resolveIngestRoute(request.method, url.pathname);
  const env = serverEnv();
  // The proxy exists only while analytics is configured.
  if (!route || !env.NEXT_PUBLIC_POSTHOG_KEY) return plain(404);
  const target = parsePosthogTarget(env.POSTHOG_PROXY_TARGET);
  if (!target) return plain(404);

  let body: Uint8Array<ArrayBuffer> | undefined;
  if (request.method === "POST") {
    try {
      body = await readBodyCapped(request, MAX_BODY_BYTES);
    } catch (e) {
      if (e instanceof BodyTooLargeError) return plain(413);
      return plain(400);
    }
  }

  try {
    const upstream = await fetch(`${route.upstream === "assets" ? target.assets : target.api}${route.path}${url.search}`, {
      method: request.method,
      headers: filterRequestHeaders(request.headers),
      body,
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return new Response(upstream.body, { status: upstream.status, headers: filterResponseHeaders(upstream.headers) });
  } catch {
    return plain(502);
  }
}

export const GET = forward;
export const POST = forward;

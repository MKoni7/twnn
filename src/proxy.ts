import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "./lib/env";
import { isValidOrderLink } from "./server/services/order-access";
import { authCookieOptions } from "./lib/supabase/cookie-options";

// Admin: convenience layer only. It refreshes the Supabase session cookies and bounces anonymous visitors to
// the login page; authorization happens in requireAdmin() inside every admin entry point.
//
// /order/*: answers every failed tracking-link check (unknown number, wrong/missing/revoked/other-order
// token, malformed values) with the SAME real HTTP 404 before the page renders. Under cacheComponents the
// page streams from a static shell, so a notFound() inside it could only ever produce status 200. The page
// still re-validates the token itself; this is the status-code layer, not the only check.

const NEXT_PATH = /^\/admin(\/[\w\-/]*)?$/;

const ORDER_PATH = /^\/order\/([^/]+)\/?$/;

async function orderGate(request: NextRequest): Promise<NextResponse> {
  const match = ORDER_PATH.exec(request.nextUrl.pathname);
  let valid = false;
  if (match) {
    try {
      valid = await isValidOrderLink(match[1]!, request.nextUrl.searchParams.get("t"));
    } catch {
      valid = false; // fail closed; the page renders its own generic error if the database is down
    }
  }
  if (valid) return NextResponse.next({ request });
  return notFoundResponse();
}

/**
 * One identical response for every failure mode. It is a self-contained page rather than a rewrite because a
 * rewrite into a prerendered Next route keeps status 200 (the static shell streams first).
 */
function notFoundResponse(): NextResponse {
  const brand = escapeHtml(process.env.NEXT_PUBLIC_BRAND_NAME || "Bridge Sourcing");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex, nofollow"><title>Order not found | ${brand}</title></head><body style="font-family:system-ui,sans-serif;max-width:36rem;margin:15vh auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.5rem">We could not find that order</h1><p>This tracking link is not valid or is no longer active. Use the link from your most recent email, or <a href="/track">request a fresh link</a>.</p></body></html>`;
  return new NextResponse(html, {
    status: 404,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
      "Referrer-Policy": "no-referrer",
      "X-Robots-Tag": "noindex, nofollow",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

const escapeHtml = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

export async function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  // "/order" without a number is not an admin page either: same 404 as any other bad tracking link.
  if (path === "/order" || path === "/order/") return notFoundResponse();
  if (path.startsWith("/order/")) return orderGate(request);
  let response = NextResponse.next({ request });

  const env = serverEnv();
  const supabase = createServerClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    cookieOptions: authCookieOptions(),
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet, headers) => {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
        for (const [k, v] of Object.entries(headers ?? {})) response.headers.set(k, v);
      },
    },
  });

  // getClaims() validates the JWT and refreshes an expiring session.
  const { data } = await supabase.auth.getClaims();
  const { pathname } = request.nextUrl;

  if (!data?.claims && pathname !== "/admin/login") {
    const url = request.nextUrl.clone();
    url.pathname = "/admin/login";
    url.search = NEXT_PATH.test(pathname) ? `?next=${encodeURIComponent(pathname)}` : "";
    const redirect = NextResponse.redirect(url);
    for (const c of response.cookies.getAll()) redirect.cookies.set(c);
    return redirect;
  }
  return response;
}

export const config = { matcher: ["/admin", "/admin/:path*", "/order/:path*"] };

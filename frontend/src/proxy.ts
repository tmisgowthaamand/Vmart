import { NextRequest, NextResponse } from "next/server";

/**
 * FC-05: per-request nonce CSP. Next.js reads the nonce from the request's
 * Content-Security-Policy header during rendering and adds it to its own
 * scripts, so every page must be rendered dynamically (see app/layout.tsx).
 * 'strict-dynamic' lets those nonce'd scripts load the chunks they need.
 *
 * style-src keeps 'unsafe-inline': the portals use React style attributes,
 * which nonces cannot cover (and a nonce in style-src would disable
 * 'unsafe-inline').
 */

const isDev = process.env.NODE_ENV !== "production";

/** API origin for connect-src. next.config.ts already fails the build on a missing/non-https URL. */
function apiOrigin(): string {
  const raw = (process.env.NEXT_PUBLIC_API_URL || "").trim();
  if (!raw) return isDev ? "http://localhost:5114" : "";
  try {
    return new URL(raw).origin;
  } catch {
    return "";
  }
}

const API_ORIGIN = apiOrigin();

function makeNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

function buildCsp(nonce: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${isDev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https:",
    `connect-src 'self'${API_ORIGIN ? ` ${API_ORIGIN}` : ""}${isDev ? " ws: wss:" : ""}`,
    "frame-ancestors 'none'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}

export function proxy(request: NextRequest) {
  const nonce = makeNonce();
  const csp = buildCsp(nonce);

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  return response;
}

export const config = {
  matcher: [
    {
      // Pages only: static files, image optimisation and public assets need no CSP nonce.
      source: "/((?!_next/static|_next/image|favicon.ico|favicon.png|icon.png|apple-icon.png|materials/).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};

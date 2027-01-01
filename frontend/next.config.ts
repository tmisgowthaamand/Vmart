import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/**
 * API origin for connect-src (FC-05, FC-11). Production builds fail when
 * NEXT_PUBLIC_API_URL is missing or not https://; http://localhost is accepted
 * only outside production.
 */
function apiOrigin(): string {
  const raw = (process.env.NEXT_PUBLIC_API_URL || "").trim();
  if (!raw) {
    if (!isDev) throw new Error("NEXT_PUBLIC_API_URL must be set to the https:// API URL for production builds.");
    return "http://localhost:5114";
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("NEXT_PUBLIC_API_URL is not a valid absolute URL.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !(isDev && url.protocol === "http:" && local)) {
    throw new Error("NEXT_PUBLIC_API_URL must use https:// (http://localhost is allowed only in development).");
  }
  return url.origin;
}

const API_ORIGIN = apiOrigin();

// Next.js needs inline scripts without nonces; 'unsafe-eval' only for the dev server (React Refresh).
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' https://fonts.gstatic.com data:",
  "img-src 'self' data: blob: https:",
  `connect-src 'self' ${API_ORIGIN}${isDev ? " ws: wss:" : ""}`,
  "frame-ancestors 'none'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
];

const nextConfig: NextConfig = {
  devIndicators: false,
  images: {
    // FC-22: the AVMLabs logo is served from vsoft-cra.avmlabs.com.
    remotePatterns: [
      {
        protocol: "https",
        hostname: "vsoft-cra.avmlabs.com",
      },
    ],
  },
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;

import path from "node:path";
import type { NextConfig } from "next";
import { EMBED_PREFIX, embedSecurityHeaders, securityHeaders } from "./src/lib/security-headers";

const nextConfig: NextConfig = {
  // Self-contained server for the container image (docker/next-app.Dockerfile).
  output: "standalone",
  outputFileTracingRoot: path.join(__dirname, "../.."),
  // Shared workspace packages ship TypeScript source.
  transpilePackages: [
    "@beavent/api-client",
    "@beavent/i18n",
    "@beavent/calendar",
    "@beavent/money",
    "@beavent/ui",
    "@beavent/venue",
  ],
  // The cover picture of an event is uploaded through a Server Action (10 MB at most, plus the form's overhead).
  experimental: { serverActions: { bodySizeLimit: "11mb" } },
  // Security headers on every response (ASVS V14.4); see src/lib/security-headers.ts.
  async headers() {
    // The widget (`/embed/…`) is framed by its business's listed origins only: `proxy.ts` sets its framing headers.
    return [
      { source: `/((?!${EMBED_PREFIX.slice(1)}).*)`, headers: securityHeaders },
      { source: `${EMBED_PREFIX}:path*`, headers: embedSecurityHeaders },
    ];
  },
  // Not using cacheComponents / partialPrefetching: the business and admin consoles are per-user and rendered at
  // request time, and the public pages are prerendered per language (generateStaticParams). Revisit when the
  // marketplace pages need component-level caching (they would then need Suspense/loading boundaries throughout).
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

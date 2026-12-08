/**
 * Response headers for every page of the web platform (ASVS V14.4, docs/security/asvs-l2-review.md). They need no
 * nonce and break nothing: no framing (clickjacking), no MIME sniffing, no plugins, no changed <base>, referrers
 * trimmed to the origin across sites, HTTPS only once seen, and no camera, microphone or payment prompts from pages
 * or third-party frames. The script policy needs a nonce per request, so it is set by `proxy.ts` (see `csp.ts`).
 */
export const securityHeaders: { key: string; value: string }[] = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), payment=(), geolocation=(self)" },
];

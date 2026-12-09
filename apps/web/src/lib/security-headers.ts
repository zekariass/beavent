/**
 * Response headers for every page of the web platform (ASVS V14.4, docs/security/asvs-l2-review.md). They need no
 * nonce and break nothing: no framing (clickjacking), no MIME sniffing, no plugins, no changed <base>, referrers
 * trimmed to the origin across sites, HTTPS only once seen, and no camera, microphone or payment prompts from pages
 * or third-party frames. The script policy needs a nonce per request, so it is set by `proxy.ts` (see `csp.ts`).
 */
type Header = { key: string; value: string };

/** What every page gets, the embeddable booking widget (`/embed/…`) included. */
const everywhere: Header[] = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), payment=(), geolocation=(self)" },
];

export const securityHeaders: Header[] = [
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Content-Security-Policy",
    value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'",
  },
  ...everywhere,
];

/**
 * The widget page (`/embed/…`, plan 8.6) is the one page that may be framed, and only by the origins its business
 * listed. Its framing headers cannot be static, so `proxy.ts` sets them per request (`embedFramePolicy`, with
 * `X-Frame-Options: DENY` when no origin is listed) and these are the rest. Two `Content-Security-Policy` headers
 * would both apply, so the static `frame-ancestors 'none'` must not be added here.
 */
export const embedSecurityHeaders: Header[] = everywhere;

/** The path prefix of the widget; the static framing headers above are for every other path. */
export const EMBED_PREFIX = "/embed/";

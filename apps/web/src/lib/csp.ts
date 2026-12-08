/**
 * Script policy of the web platform (ASVS V14.4, SEC-12): a per-request nonce with `strict-dynamic`, so only the
 * scripts Next.js itself emits for the page (and what they load) may run, and no inline script an attacker could inject.
 *
 * It ships as `Content-Security-Policy-Report-Only` first, with violations sent to `/api/csp-report`. Enforcing it
 * needs two things this step does not do: every page must be rendered per request (Next.js puts the nonce into the
 * HTML while rendering, and the public pages are prerendered per language), and a review of the reports. Until then
 * the browser only reports, so nothing can break. The frame, base and object rules stay enforced through
 * `security-headers.ts`.
 */
export const CSP_REPORT_PATH = "/api/csp-report";
export const CSP_REPORT_ONLY_HEADER = "Content-Security-Policy-Report-Only";

/** 128 random bits, base64: unguessable and unique per request. */
export function createNonce(): string {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}

export function scriptPolicy(nonce: string, development: boolean): string {
  return [
    // 'unsafe-eval' only in development (React rebuilds server stacks with eval there); never in production.
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${development ? " 'unsafe-eval'" : ""}`,
    // Map workers are created from blob URLs.
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'self'",
    `report-uri ${CSP_REPORT_PATH}`,
  ].join("; ");
}

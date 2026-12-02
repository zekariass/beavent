import assert from "node:assert/strict";
import { test } from "node:test";
import { securityHeaders } from "../src/lib/security-headers.ts";

const header = (name: string) => securityHeaders.find((h) => h.key === name)?.value;

test("pages cannot be framed, sniffed or given a plugin", () => {
  assert.equal(header("X-Frame-Options"), "DENY");
  assert.equal(header("X-Content-Type-Options"), "nosniff");
  const csp = header("Content-Security-Policy") ?? "";
  assert.match(csp, /frame-ancestors 'none'/);
  assert.match(csp, /object-src 'none'/);
  assert.match(csp, /base-uri 'self'/);
});

test("the browser sends HTTPS only, few referrers and no camera or microphone", () => {
  assert.match(header("Strict-Transport-Security") ?? "", /max-age=\d{7,}/);
  assert.equal(header("Referrer-Policy"), "strict-origin-when-cross-origin");
  assert.match(header("Permissions-Policy") ?? "", /camera=\(\)/);
  assert.match(header("Permissions-Policy") ?? "", /microphone=\(\)/);
});

test("every header is set once", () => {
  const keys = securityHeaders.map((h) => h.key);
  assert.equal(new Set(keys).size, keys.length);
});

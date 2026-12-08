import assert from "node:assert/strict";
import { test } from "node:test";
import { CSP_REPORT_PATH, createNonce, scriptPolicy } from "../src/lib/csp.ts";
import { createWindowLimiter, stripAddress, violations } from "../src/lib/csp-report.ts";

test("the script policy allows only the request's nonce and what it loads, and reports to our endpoint", () => {
  const policy = scriptPolicy("abc123", false);
  assert.match(policy, /script-src 'self' 'nonce-abc123' 'strict-dynamic'(;|$)/);
  assert.doesNotMatch(policy, /unsafe-inline|unsafe-eval/);
  assert.match(policy, /object-src 'none'/);
  assert.match(policy, new RegExp(`report-uri ${CSP_REPORT_PATH}`));
  assert.match(scriptPolicy("abc123", true), /'unsafe-eval'/);
});

test("every request gets a new nonce", () => {
  const nonces = new Set(Array.from({ length: 50 }, () => createNonce()));
  assert.equal(nonces.size, 50);
  for (const nonce of nonces) assert.match(nonce, /^[A-Za-z0-9+/=]{24,}$/);
});

test("a report keeps the directive and addresses without query or fragment, and drops the script sample", () => {
  const found = violations({
    "csp-report": {
      "document-uri": "https://beavent.example/am/business/o/123?token=secret#x",
      "violated-directive": "script-src-elem",
      "effective-directive": "script-src-elem",
      "blocked-uri": "https://cdn.example/lib.js?key=abc",
      "source-file": "https://beavent.example/_next/static/a.js?v=1",
      "line-number": 12,
      "script-sample": "alert('person@example.com')",
      disposition: "report",
    },
  });
  assert.deepEqual(found, [
    {
      directive: "script-src-elem",
      blocked: "https://cdn.example/lib.js",
      page: "https://beavent.example/am/business/o/123",
      source: "https://beavent.example/_next/static/a.js",
      line: 12,
      disposition: "report",
    },
  ]);
  assert.doesNotMatch(JSON.stringify(found), /secret|person@example|alert|key=/);
});

test("the Reporting API format works, and unexpected input is ignored", () => {
  const found = violations([
    {
      type: "csp-violation",
      body: {
        effectiveDirective: "script-src",
        blockedURL: "inline",
        documentURL: "https://b.example/x?y=1",
      },
    },
    "not an object",
    { body: { effectiveDirective: "<script>" } },
    null,
  ]);
  assert.equal(found.length, 1);
  assert.equal(found[0]?.blocked, "inline");
  assert.equal(found[0]?.page, "https://b.example/x");
  assert.deepEqual(violations("nope"), []);
  assert.equal(stripAddress("not a url at all"), "other");
});

test("the limiter allows a few reports per key and window, and bounds the keys it remembers", () => {
  let now = 0;
  const allow = createWindowLimiter(2, 1000, 2, () => now);
  assert.equal(allow("a"), true);
  assert.equal(allow("a"), true);
  assert.equal(allow("a"), false);
  assert.equal(allow("b"), true);
  assert.equal(allow("c"), false, "a third key is dropped while the table is full");
  now = 1500;
  assert.equal(allow("a"), true, "a new window starts again");
});

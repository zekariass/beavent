import assert from "node:assert/strict";
import { test } from "node:test";
import {
  cleanOrigins,
  embedFramePolicy,
  embedOwnerOf,
  embedSnippet,
  isOrigin,
  parentOrigin,
} from "../src/lib/embed.ts";
import { embedSecurityHeaders, securityHeaders } from "../src/lib/security-headers.ts";

test("embedding is denied until an origin is listed", () => {
  assert.match(embedFramePolicy([]), /^frame-ancestors 'none'/);
  assert.match(
    embedFramePolicy(["https://www.example.com"]),
    /^frame-ancestors https:\/\/www\.example\.com;/,
  );
  // Two origins, both exact, nothing else.
  const policy = embedFramePolicy(["https://a.example.com", "https://b.example.et:8443"]);
  assert.match(policy, /^frame-ancestors https:\/\/a\.example\.com https:\/\/b\.example\.et:8443;/);
});

test("only exact origins reach the header: no wildcard, no scheme-only, no injection", () => {
  const bad = [
    "*",
    "https:",
    "https://*.example.com",
    "http://www.example.com",
    "https://www.example.com/path",
    "https://user@www.example.com",
    "https://www.example.com; script-src *",
    "https://www.example.com https://other.example.org",
    "https://192.168.0.1",
    "https://localhost",
    "https://example.com:0",
    "https://example.com:70000",
    "'self'",
    "data:",
  ];
  for (const origin of bad) assert.equal(isOrigin(origin), false, origin);
  assert.equal(isOrigin("https://www.example.com"), true);
  assert.equal(isOrigin("http://localhost:3000"), true);
  assert.deepEqual(cleanOrigins(["*", "https://a.example.com", "https://a.example.com", "data:"]), [
    "https://a.example.com",
  ]);
  // A list of nothing valid is the same as an empty list: denied.
  assert.match(embedFramePolicy(["*", "https://*.example.com"]), /^frame-ancestors 'none'/);
});

test("the widget talks only to a listed origin that is the frame's parent", () => {
  const allowed = ["https://www.example.com"];
  assert.equal(parentOrigin(allowed, ["https://www.example.com"], ""), "https://www.example.com");
  // Framed by someone not listed: nothing is sent, whatever the referrer says.
  assert.equal(
    parentOrigin(allowed, ["https://evil.example.org"], "https://www.example.com/"),
    null,
  );
  // Browsers without ancestorOrigins: the referrer's origin, if listed.
  assert.equal(
    parentOrigin(allowed, [], "https://www.example.com/book?x=1"),
    "https://www.example.com",
  );
  assert.equal(parentOrigin(allowed, [], "https://evil.example.org/"), null);
  assert.equal(parentOrigin(allowed, [], ""), null);
  assert.equal(parentOrigin([], ["https://www.example.com"], "https://www.example.com/"), null);
});

test("the snippet names our origin, checks the sender twice and sets only a number", () => {
  const snippet = embedSnippet({
    siteOrigin: "https://beavent.example",
    business: "selam-salon",
    location: "bole",
    language: "en",
    colorMode: "DARK",
    title: 'Book "Selam"',
  });
  assert.ok(
    snippet.includes(
      'src="https://beavent.example/embed/book/selam-salon/bole?lang=en&amp;mode=dark"',
    ),
  );
  assert.match(snippet, /e\.origin !== "https:\/\/beavent\.example"/);
  assert.match(snippet, /e\.source !== f\.contentWindow/);
  assert.match(snippet, /typeof m\.height === "number"/);
  assert.ok(!snippet.includes('"*"'), "no wildcard target or origin");
  assert.ok(snippet.includes('title="Book &quot;Selam&quot;"'));
});

test("the widget page gets no static framing header, every other page keeps its denial", () => {
  const keys = (list: { key: string }[]) => list.map((h) => h.key);
  assert.ok(!keys(embedSecurityHeaders).includes("X-Frame-Options"));
  assert.ok(!keys(embedSecurityHeaders).includes("Content-Security-Policy"));
  assert.ok(keys(embedSecurityHeaders).includes("Referrer-Policy"));
  assert.ok(keys(securityHeaders).includes("X-Frame-Options"));
});

test("the framing list of a widget page is the one of the slug in its address, for both widgets", () => {
  assert.equal(embedOwnerOf("/embed/book/selam-salon/bole"), "selam-salon");
  assert.equal(embedOwnerOf("/embed/tickets/selam-events/new-year-concert"), "selam-events");
  assert.equal(embedOwnerOf("/embed/tickets/selam-events/new-year-concert/"), "selam-events");
  // Anything else under /embed/ has no owner, so it is denied.
  for (const path of [
    "/embed/tickets",
    "/embed/tickets/selam-events",
    "/embed/tickets/selam-events/a/b",
    "/embed/other/selam-events/a",
    "/embed/tickets//a",
    "/embed/tickets/%E0%A4%A/a",
  ])
    assert.equal(embedOwnerOf(path), null, path);
});

test("the ticket snippet points at the tickets page and sizes only its own frame", () => {
  const snippet = embedSnippet({
    siteOrigin: "https://beavent.example",
    kind: "tickets",
    business: "selam-events",
    location: "new-year-concert",
    language: "am",
    colorMode: "AUTO",
    title: "Tickets",
  });
  assert.ok(
    snippet.includes(
      'src="https://beavent.example/embed/tickets/selam-events/new-year-concert?lang=am"',
    ),
  );
  assert.ok(snippet.includes('id="beavent-tickets"'));
  assert.ok(snippet.includes('getElementById("beavent-tickets")'));
  assert.match(snippet, /e\.origin !== "https:\/\/beavent\.example"/);
  assert.match(snippet, /e\.source !== f\.contentWindow/);
  assert.ok(!snippet.includes('"*"'));
});

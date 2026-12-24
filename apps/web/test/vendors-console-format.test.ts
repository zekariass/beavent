import assert from "node:assert/strict";
import { test } from "node:test";
import { vendorFormat } from "../src/lib/vendors-console/format.ts";

test("an instant is a day and a 24-hour time in Addis Ababa, with the Ethiopian time under it for Amharic", () => {
  // 19:01 UTC on 23 Dec 2026 is 22:01 in Addis Ababa (UTC+3).
  const en = vendorFormat("en").at("2026-12-23T19:01:00Z");
  assert.match(en.primary, /23 Dec .*22:01$/);
  const am = vendorFormat("am").at("2026-12-23T19:01:00Z");
  assert.match(am.primary, /22:01$/);
  assert.notEqual(am.secondary, am.primary);
  assert.deepEqual(vendorFormat("en").time("2026-12-23T19:01:00Z"), {
    primary: "22:01",
    secondary: null,
  });
  assert.equal(vendorFormat("am").time("2026-12-23T19:01:00Z").primary, "22:01");
  assert.ok(vendorFormat("am").time("2026-12-23T19:01:00Z").secondary);
});

test("money has no .00 in lists and a unit for the pricing", () => {
  const f = vendorFormat("en");
  assert.equal(f.money({ amountMinor: 65_000, currency: "ETB" }).replace(/\u00a0/g, " "), "Br 650");
  assert.equal(f.perUnit("PER_GUEST"), "a guest");
  assert.equal(f.perUnit("FIXED"), "for the event");
});

test("localized names fall back from the reader's language to English to anything", () => {
  const f = vendorFormat("am");
  assert.equal(f.named({ en: "Buffet", am: "ቡፌ" }), "ቡፌ");
  assert.equal(f.named({ en: "Buffet" }), "Buffet");
  assert.equal(f.named(undefined, "X"), "X");
});

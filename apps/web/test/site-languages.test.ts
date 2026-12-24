import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isSiteLanguage,
  negotiateSiteLanguage,
  SITE_LANGUAGES,
} from "../src/lib/site-languages.ts";

test("the site serves Amharic and English and not Oromo", () => {
  assert.deepEqual([...SITE_LANGUAGES], ["am", "en"]);
  assert.equal(isSiteLanguage("en"), true);
  assert.equal(isSiteLanguage("om"), false);
  assert.equal(isSiteLanguage("fr"), false);
});

test("Accept-Language picks the first served language by preference and falls back to Amharic", () => {
  assert.equal(negotiateSiteLanguage("en-GB,en;q=0.9"), "en");
  assert.equal(negotiateSiteLanguage("om,en;q=0.5"), "en");
  assert.equal(negotiateSiteLanguage("en;q=0.4,am;q=0.8"), "am");
  assert.equal(negotiateSiteLanguage("om"), "am");
  assert.equal(negotiateSiteLanguage("en;q=0"), "am");
  assert.equal(negotiateSiteLanguage(null), "am");
});

import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  SERVED_LANGUAGES,
  deviceServedLanguage,
  isServedLanguage,
  languageChoices,
  withServedLanguage,
} from "../src/served-languages.ts";

describe("the languages the apps are served in", () => {
  test("are Amharic and English", () => {
    assert.deepEqual([...SERVED_LANGUAGES], ["am", "en"]);
    assert.equal(isServedLanguage("om"), false);
    assert.equal(isServedLanguage("en"), true);
  });

  test("a stored Oromo choice is dropped and the rest is kept", () => {
    const stored = { language: "om" as const, appearance: "dark" as const };
    assert.deepEqual(withServedLanguage(stored), { appearance: "dark" });
    const kept = { language: "en" as const, calendar: "GREGORIAN" as const };
    assert.equal(withServedLanguage(kept), kept);
    assert.deepEqual(withServedLanguage({}), {});
  });

  test("an Oromo phone starts in Amharic", () => {
    assert.equal(deviceServedLanguage(["om-ET"]), "am");
    assert.equal(deviceServedLanguage(["en-US"]), "en");
    assert.equal(deviceServedLanguage(["am-ET"]), "am");
  });

  test("a list offers the served languages, and a kept one while it is chosen", () => {
    assert.deepEqual(languageChoices(), ["am", "en"]);
    assert.deepEqual(languageChoices("en"), ["am", "en"]);
    assert.deepEqual(languageChoices("om"), ["am", "en", "om"]);
    assert.deepEqual(languageChoices("xx"), ["am", "en"]);
  });
});

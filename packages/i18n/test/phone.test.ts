import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { createTranslator, isE164, missingKeys, parsePhone, toE164 } from "../src/index.ts";

describe("parsePhone", () => {
  test("Ethiopian mobile numbers in every form people write them", () => {
    for (const typed of [
      "0911234567",
      "0911 23 45 67",
      "0911-234-567",
      "0911.234.567",
      "(0911) 234 567",
      "911234567",
      "911 234 567",
      "251911234567",
      "251 911 234 567",
      "+251911234567",
      "+251 91 123 4567",
      "+251-911-234-567",
      "  +251 (911) 234 567  ",
    ]) {
      assert.deepEqual(parsePhone(typed), { ok: true, e164: "+251911234567" }, typed);
    }
    assert.equal(toE164("0711 234 567"), "+251711234567");
    assert.equal(toE164("711234567"), "+251711234567");
    assert.equal(toE164("251711234567"), "+251711234567");
    assert.equal(toE164("+251711234567"), "+251711234567");
  });

  test("numbers from other countries keep their plus and country code", () => {
    assert.equal(toE164("+1 (202) 555-0143"), "+12025550143");
    assert.equal(toE164("+44 20 7946 0958"), "+442079460958");
    assert.equal(toE164("+251 11 123 4567"), "+251111234567"); // an Addis landline
    assert.equal(toE164("00251 911 234 567"), "+251911234567"); // "00" for "+", as the API reads it
  });

  test("anything else is refused, never cleaned up", () => {
    for (const typed of [
      "=251911234567",
      "+251911234567=",
      "0911abc567",
      "0911 234 56x",
      "tel:0911234567",
      "0911#234567",
      "0911*234567",
      "0911/234567",
      "+251+911234567",
      "251+911234567",
      "++251911234567",
      "++",
      "٠٩١١٢٣٤٥٦٧",
      "፲፪፫",
    ]) {
      const checked = parsePhone(typed);
      assert.equal(checked.ok, false, typed);
      if (!checked.ok) assert.equal(checked.reason, "characters", typed);
    }
  });

  test("the right characters in the wrong shape are refused too", () => {
    for (const typed of [
      "0911",
      "09112345678",
      "091123456",
      "0811234567",
      "0111234567",
      "12025550143",
      "+0911234567",
      "+251",
      "+25191",
      "+1234567890123456",
      "0000",
    ]) {
      const checked = parsePhone(typed);
      assert.equal(checked.ok, false, typed);
      if (!checked.ok) assert.equal(checked.reason, "format", typed);
    }
    assert.deepEqual(parsePhone(""), { ok: false, reason: "empty" });
    assert.deepEqual(parsePhone("   "), { ok: false, reason: "empty" });
    assert.equal(toE164("=251911234567"), undefined);
  });

  test("isE164 is the API's shape", () => {
    assert.ok(isE164("+251911234567"));
    assert.ok(!isE164("0911234567"));
    assert.ok(!isE164("+0911234567"));
    assert.ok(!isE164("+25191"));
  });

  test("the refusal has a message in Amharic and English", () => {
    assert.deepEqual(missingKeys("am"), []);
    for (const language of ["am", "en"] as const) {
      const t = createTranslator(language);
      assert.notEqual(t("phone.invalid"), "phone.invalid");
      assert.match(t("phone.invalid"), /0911/);
    }
  });
});

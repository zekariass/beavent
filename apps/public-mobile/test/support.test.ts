import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { hoursLines, isOpenNow, outOfHoursText, parseWindow } from "../src/lib/support.ts";

const window = parseWindow("08:30-18:00", "MON-SAT")!;
const zone = "Africa/Addis_Ababa";

describe("support hours", () => {
  test("reads hours and days, and refuses other shapes", () => {
    assert.deepEqual(window, {
      fromDay: 1,
      toDay: 6,
      open: { hour: 8, minute: 30 },
      close: { hour: 18, minute: 0 },
    });
    assert.equal(parseWindow("all day", "MON-SAT"), null);
    assert.equal(parseWindow("08:30-18:00", "WEEKDAYS"), null);
    assert.equal(parseWindow("08:30-18:00", "SUN")!.fromDay, 7);
  });

  test("open on a working day inside the hours, in the zone of the hours", () => {
    // Wed 23 Dec 2026, 10:00 in Addis Ababa (UTC+3) is 07:00 UTC.
    assert.equal(isOpenNow(window, zone, new Date("2026-12-23T07:00:00Z")), true);
    assert.equal(isOpenNow(window, zone, new Date("2026-12-23T05:29:00Z")), false); // 08:29
    assert.equal(isOpenNow(window, zone, new Date("2026-12-23T15:00:00Z")), false); // 18:00 sharp: closed
    assert.equal(isOpenNow(window, zone, new Date("2026-12-27T07:00:00Z")), false); // Sunday
  });

  test("both clocks, the preferred one first", () => {
    const en = hoursLines(window, "en", "STANDARD");
    assert.equal(en.primary, "Mon–Sat, 8:30 AM – 6:00 PM");
    assert.match(en.secondary, /2:30/);
    const am = hoursLines(window, "am", "ETHIOPIAN");
    assert.match(am.primary, /^ሰኞ–ቅዳሜ, ጠዋት 2:30/);
    assert.equal(am.secondary, "8:30 AM – 6:00 PM");
  });

  test("the out-of-hours message follows the language", () => {
    const info = {
      hours: "",
      days: "",
      timezone: zone,
      outOfHoursMessage: { en: "Closed", am: "ዝግ" },
    };
    assert.equal(outOfHoursText(info, "am"), "ዝግ");
    assert.equal(outOfHoursText(info, "om"), "Closed");
    assert.equal(outOfHoursText({ ...info, outOfHoursMessage: undefined }, "en"), null);
  });
});

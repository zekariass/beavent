import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { defaultDisplayPreferences } from "@beavent/calendar";

import {
  eventWhen,
  eventWhenLine,
  momentText,
  placeText,
  shareMessage,
} from "../src/wallet/format.ts";

// 2026-12-05 16:00 UTC is 19:00 in Addis Ababa: 7:00 PM, 1 o'clock on the Ethiopian clock; the date is Hidar 26, 2019.
const event = { startsAt: "2026-12-05T16:00:00Z", timezone: "Africa/Addis_Ababa" };

describe("ticket dates and places", () => {
  test("English readers get the international calendar first and a 12-hour clock, with the other beside it", () => {
    const { date, time } = eventWhen(event, defaultDisplayPreferences("en"));
    assert.match(date.primary, /Saturday, December 5, 2026/);
    assert.match(date.secondary, /Hidar 26, 2019/);
    assert.equal(time.primary, "7:00 PM");
    assert.match(time.secondary, /1:00/);
  });

  test("Amharic readers get the Ethiopian calendar and clock first and the international ones beside them", () => {
    const { date, time } = eventWhen(event, defaultDisplayPreferences("am"));
    assert.match(date.primary, /ኅዳር 26 ቀን 2019/);
    assert.match(date.secondary, /5 ዲሴምበር 2026/);
    assert.match(time.primary, /1:00/);
    assert.equal(time.secondary, "7:00 PM");
  });

  test("the event's own zone decides the time, not the phone's", () => {
    const abroad = { ...defaultDisplayPreferences("en"), timeZone: "America/New_York" };
    assert.equal(eventWhen(event, abroad).time.primary, "7:00 PM");
    assert.match(eventWhenLine(event, abroad), /7:00 PM/);
  });

  test("a moment in the phone's own zone", () => {
    const text = momentText(Date.parse("2026-12-03T09:00:00Z"), defaultDisplayPreferences("en"));
    assert.match(text, /December 3, 2026, 12:00 PM/);
  });

  test("the landmark comes first, then the address, then the area in the reader's language", () => {
    const place = {
      name: "Fendika Cultural Center",
      landmark: "Behind the old post office",
      addressLine: "Kirkos, Bole Road",
      area: { en: "Kirkos", am: "ቂርቆስ" },
    };
    assert.deepEqual(placeText(place, "en"), {
      name: "Fendika Cultural Center",
      details: "Behind the old post office · Kirkos, Bole Road · Kirkos",
    });
    assert.equal(placeText(place, "am").details.endsWith("ቂርቆስ"), true);
    assert.deepEqual(placeText({ name: "Hall", city: "Hawassa" }, "en"), {
      name: "Hall",
      details: "Hawassa",
    });
  });
});

describe("sharing a ticket", () => {
  test("the message names the event, when it is and the page, never the QR text or the ticket code", () => {
    const message = shareMessage(
      "Addis Jazz Night on Beavent",
      event,
      defaultDisplayPreferences("en"),
      "https://beavent.test/en/e/habesha/jazz",
    );
    assert.equal(message.split("\n").length, 3);
    assert.match(message, /^Addis Jazz Night on Beavent\n/);
    assert.match(message, /December 5, 2026 · 7:00 PM/);
    assert.match(message, /\nhttps:\/\/beavent\.test\/en\/e\/habesha\/jazz$/);
    assert.doesNotMatch(message, /qr|secret|S0PX/i);
  });
});

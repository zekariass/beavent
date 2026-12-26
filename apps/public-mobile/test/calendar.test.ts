import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { eventNotes, nativeEventDetails, type CalendarEvent } from "../src/lib/calendar-event.ts";
import { calendarFileUrl, calendarUrl } from "../src/lib/calendar-link.ts";
import { placeLine } from "../src/wallet/actions.ts";

const appointment: CalendarEvent = {
  title: "Habesha Braids: Box braids, Wash",
  start: "2026-12-05T06:30:00Z",
  end: "2026-12-05T10:00:00.250Z",
  location: "Habesha Braids, Behind the old post office",
  details: "Booking reference: K7Q2XM",
  url: "https://beavent.example/am/account/bookings/0d2f",
  timeZone: "Africa/Addis_Ababa",
};

describe("the phone's add-event screen", () => {
  test("iOS gets the title, the UTC times, the place, the reference as notes, the link as its own field and the zone", () => {
    assert.deepEqual(nativeEventDetails(appointment, "ios"), {
      title: "Habesha Braids: Box braids, Wash",
      startDate: "2026-12-05T06:30:00.000Z",
      endDate: "2026-12-05T10:00:00.250Z",
      location: "Habesha Braids, Behind the old post office",
      notes: "Booking reference: K7Q2XM",
      url: "https://beavent.example/am/account/bookings/0d2f",
      timeZone: "Africa/Addis_Ababa",
    });
  });

  test("Android has no address field, so the link goes below the reference in the notes", () => {
    const details = nativeEventDetails(appointment, "android");
    assert.equal(
      details.notes,
      "Booking reference: K7Q2XM\nhttps://beavent.example/am/account/bookings/0d2f",
    );
    assert.ok(!("url" in details));
  });

  test("offsets become UTC instants, and an online event has no place", () => {
    const details = nativeEventDetails(
      { title: "Talk", start: "2026-12-05T13:00:00+03:00", end: "2026-12-05T14:00:00+03:00" },
      "android",
    );
    assert.equal(details.startDate, "2026-12-05T10:00:00.000Z");
    assert.equal(details.endDate, "2026-12-05T11:00:00.000Z");
    assert.ok(!("location" in details) && !("notes" in details) && !("timeZone" in details));
  });

  test("an end that is not after the start becomes one hour later", () => {
    const same = nativeEventDetails(
      { title: "A", start: "2026-12-05T10:00:00Z", end: "2026-12-05T10:00:00Z" },
      "ios",
    );
    assert.equal(same.endDate, "2026-12-05T11:00:00.000Z");
    const before = nativeEventDetails(
      { title: "A", start: "2026-12-05T10:00:00Z", end: "2026-12-05T09:00:00Z" },
      "ios",
    );
    assert.equal(before.endDate, "2026-12-05T11:00:00.000Z");
  });

  test("a zone the system would refuse is left out", () => {
    const details = nativeEventDetails({ ...appointment, timeZone: "Not/AZone" }, "ios");
    assert.ok(!("timeZone" in details));
  });

  test("the notes are the details and the link, whichever is there", () => {
    assert.equal(eventNotes({ details: "a", url: "b" }), "a\nb");
    assert.equal(eventNotes({ url: "b" }), "b");
    assert.equal(eventNotes({}), "");
  });

  test("a ticket's place is landmark first", () => {
    const where = placeLine({
      name: "Fendika Cultural Center",
      landmark: "Behind the old post office",
      addressLine: "Bole Road",
      city: "Addis Ababa",
    });
    assert.equal(
      where,
      "Fendika Cultural Center, Behind the old post office, Bole Road, Addis Ababa",
    );
    const details = nativeEventDetails(
      {
        title: "Jazz Night",
        start: "2026-12-05T10:00:00Z",
        end: "2026-12-05T13:00:00Z",
        location: where,
      },
      "ios",
    );
    assert.equal(details.location, where);
  });
});

describe("the Google Calendar fallback", () => {
  test("the address carries the title, the compact UTC dates, the place and the notes with the link, all encoded", () => {
    const url = new URL(calendarUrl({ ...appointment, title: "Jazz & Soul Night" }));
    assert.equal(url.origin + url.pathname, "https://calendar.google.com/calendar/render");
    assert.equal(url.searchParams.get("action"), "TEMPLATE");
    assert.equal(url.searchParams.get("text"), "Jazz & Soul Night");
    assert.equal(url.searchParams.get("dates"), "20261205T063000Z/20261205T100000Z");
    assert.equal(url.searchParams.get("location"), "Habesha Braids, Behind the old post office");
    assert.equal(
      url.searchParams.get("details"),
      "Booking reference: K7Q2XM\nhttps://beavent.example/am/account/bookings/0d2f",
    );
  });

  test("an event with no place or notes leaves those parts out", () => {
    const url = new URL(
      calendarUrl({ title: "Talk", start: "2026-12-05T10:00:00Z", end: "2026-12-05T11:00:00Z" }),
    );
    assert.ok(!url.searchParams.has("location") && !url.searchParams.has("details"));
  });

  test("the calendar file's address keeps the path, adds the reader's language and tolerates a trailing slash", () => {
    assert.equal(
      calendarFileUrl("https://api.example/", "/v1/c/abc", "am"),
      "https://api.example/v1/c/abc?lang=am",
    );
    assert.equal(
      calendarFileUrl("https://api.example", "/v1/c/abc?sig=1", "fr"),
      "https://api.example/v1/c/abc?sig=1&lang=en",
    );
  });
});

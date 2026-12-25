import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  calendarUrl,
  compactUtc,
  directionsUrl,
  entryEnd,
  placeLine,
  safeJoinUrl,
} from "../src/wallet/actions.ts";
import { appRouteForWebPath } from "../src/lib/links.ts";
import { ticket } from "./helpers.ts";

const venue = {
  name: "Fendika Cultural Center",
  landmark: "Behind the old post office",
  addressLine: "Bole Road",
  city: "Addis Ababa",
  area: { en: "Bole" },
  latitude: 9.0107,
  longitude: 38.7612,
};

describe("add to calendar", () => {
  test("times are compact UTC", () => {
    assert.equal(compactUtc("2026-12-05T10:00:00Z"), "20261205T100000Z");
    assert.equal(compactUtc("2026-12-05T13:00:00.250+03:00"), "20261205T100000Z");
  });

  test("the address carries the title, the dates, the place and the details, all encoded", () => {
    const url = new URL(
      calendarUrl({
        title: "Jazz & Soul Night",
        startsAt: "2026-12-05T10:00:00Z",
        endsAt: "2026-12-05T13:00:00Z",
        place: venue,
        details: "General. Ticket code 7KQ2-9FXD, order EV-1042.",
      }),
    );
    assert.equal(url.origin + url.pathname, "https://calendar.google.com/calendar/render");
    assert.equal(url.searchParams.get("action"), "TEMPLATE");
    assert.equal(url.searchParams.get("text"), "Jazz & Soul Night");
    assert.equal(url.searchParams.get("dates"), "20261205T100000Z/20261205T130000Z");
    assert.equal(
      url.searchParams.get("location"),
      "Fendika Cultural Center, Behind the old post office, Bole Road, Addis Ababa",
    );
    assert.match(url.searchParams.get("details") ?? "", /7KQ2-9FXD/);
  });

  test("an online event has no location, and the QR text is never part of it", () => {
    const text = calendarUrl({
      title: "Talk",
      startsAt: "2026-12-05T10:00:00Z",
      endsAt: "2026-12-05T11:00:00Z",
      place: null,
    });
    assert.ok(!new URL(text).searchParams.has("location"));
    assert.ok(!text.includes("BV1."));
  });

  test("the end is the ticket's, or three hours after the start for an older saved copy", () => {
    const t = ticket({ endsAt: "2026-12-05T13:30:00Z" });
    assert.equal(entryEnd(t), "2026-12-05T13:30:00Z");
    const old = ticket({}, 0);
    assert.equal(Date.parse(entryEnd(old)) - Date.parse(old.event.startsAt), 3 * 3_600_000);
  });
});

describe("directions", () => {
  test("with coordinates each platform gets its own address", () => {
    assert.equal(
      directionsUrl(venue, "ios"),
      "https://maps.apple.com/?daddr=9.0107%2C38.7612&q=Fendika+Cultural+Center",
    );
    assert.equal(
      directionsUrl(venue, "android"),
      "geo:0,0?q=9.0107,38.7612(Fendika%20Cultural%20Center)",
    );
    assert.equal(
      directionsUrl(venue, "other"),
      "https://www.google.com/maps/dir/?api=1&destination=9.0107%2C38.7612",
    );
  });

  test("without coordinates the map searches the landmark first", () => {
    const { latitude: _a, longitude: _b, ...plain } = venue;
    const line = placeLine(plain);
    assert.equal(
      line,
      "Fendika Cultural Center, Behind the old post office, Bole Road, Addis Ababa",
    );
    assert.equal(directionsUrl(plain, "android"), `geo:0,0?q=${encodeURIComponent(line)}`);
    assert.match(directionsUrl(plain, "ios") ?? "", /^https:\/\/maps\.apple\.com\/\?q=Fendika/);
  });

  test("an online event, or coordinates out of range with nothing else, give nothing to open", () => {
    assert.equal(directionsUrl(null, "ios"), null);
    assert.equal(directionsUrl(undefined, "android"), null);
    const odd = { name: "", area: {}, latitude: 123, longitude: 38 };
    assert.equal(directionsUrl(odd, "android"), null);
  });
});

describe("the join link", () => {
  test("only plain web addresses are opened", () => {
    assert.equal(safeJoinUrl("https://meet.example.com/room/1"), "https://meet.example.com/room/1");
    assert.equal(safeJoinUrl(" http://meet.example.com "), "http://meet.example.com/");
    assert.equal(safeJoinUrl("javascript:alert(1)"), null);
    assert.equal(safeJoinUrl("tel:+251911223344"), null);
    assert.equal(safeJoinUrl("intent://x#Intent;end"), null);
    assert.equal(safeJoinUrl("not a url"), null);
    assert.equal(safeJoinUrl(undefined), null);
  });
});

describe("links into the app", () => {
  const id = "0190a1b2-0000-7000-8000-000000000001";
  test("the web pages of a ticket, the list, an offer and a waitlist place open their screens", () => {
    assert.equal(appRouteForWebPath(`/en/account/tickets/${id}`), `/ticket/${id}`);
    assert.equal(
      appRouteForWebPath(`https://beavent.example/am/account/tickets/${id}/`),
      `/ticket/${id}`,
    );
    assert.equal(appRouteForWebPath("/en/account/tickets"), "/bookings");
    assert.equal(
      appRouteForWebPath(`https://beavent.example/en/tickets/transfer/${id}#c=abc`),
      `/ticket-offer/${id}`,
    );
    assert.equal(
      appRouteForWebPath(`https://beavent.example/am/account/event-waitlist/${id}`),
      `/event-waitlist/${id}`,
    );
  });
  test("anything else is left alone", () => {
    assert.equal(appRouteForWebPath("/en/e/org/event"), null);
    assert.equal(appRouteForWebPath(`/fr/account/tickets/${id}`), null);
    assert.equal(appRouteForWebPath("/en/tickets/open#o=1&k=2"), null);
    assert.equal(appRouteForWebPath(`/ticket/${id}`), null);
    assert.equal(appRouteForWebPath("http://[bad"), null);
  });
});

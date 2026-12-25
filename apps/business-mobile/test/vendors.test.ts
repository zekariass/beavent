import assert from "node:assert/strict";
import { describe, test } from "node:test";

import type { DisplayPreferences } from "@beavent/calendar";

import { doorDeviceMayOpen, type AccessView, type MembershipView } from "../src/logic/access.ts";
import {
  askedWhen,
  bookingActions,
  bookingStatus,
  birrToMinor,
  dayKind,
  leadStatus,
  leadTabCount,
  monthGrid,
  monthOf,
  monthTitle,
  percentOf,
  quoteBody,
  replyLabel,
  shiftMonth,
  shortDualDate,
  showsVendorEntry,
  vendorOrgs,
  vendorSections,
  weekdayHeadings,
  type QuoteDraft,
} from "../src/logic/vendors.ts";

const member = (extra: Partial<MembershipView> = {}): MembershipView => ({
  orgId: "org-1",
  orgName: "Meron Catering",
  isOwner: false,
  capabilities: ["VENDOR"],
  permissions: [],
  ...extra,
});
const access = (m: MembershipView[]): AccessView => ({ memberships: m, assignments: [] });

describe("who sees the vendor screens", () => {
  test("the VENDOR capability and a vendor permission are both needed", () => {
    assert.equal(showsVendorEntry(access([member({ permissions: ["vendor.quotes"] })])), true);
    assert.equal(showsVendorEntry(access([member({ permissions: ["vendor.manage"] })])), true);
    // the capability is off
    assert.equal(
      showsVendorEntry(
        access([member({ capabilities: ["EVENTS"], permissions: ["vendor.quotes"] })]),
      ),
      false,
    );
    // no vendor permission
    assert.equal(showsVendorEntry(access([member({ permissions: ["calendar.view_all"] })])), false);
    assert.equal(showsVendorEntry(access([])), false);
  });

  test("the owner holds every vendor right; a receptionist only the inbox", () => {
    const [owner] = vendorOrgs(access([member({ isOwner: true })]));
    assert.deepEqual(owner!.rights, { manage: true, quotes: true, cancel: true });
    const [desk] = vendorOrgs(access([member({ permissions: ["vendor.quotes"] })]));
    assert.deepEqual(desk!.rights, { manage: false, quotes: true, cancel: false });
    assert.deepEqual(vendorSections(desk!.rights), ["requests", "bookings", "availability"]);
    const [manager] = vendorOrgs(
      access([member({ permissions: ["vendor.manage", "vendor.quotes", "refunds.create"] })]),
    );
    assert.deepEqual(vendorSections(manager!.rights), [
      "requests",
      "bookings",
      "availability",
      "profile",
    ]);
    assert.deepEqual(vendorSections({ manage: true, quotes: false, cancel: false }), ["profile"]);
  });

  test("door-only staff and a signed-out door device never see them", () => {
    const door = member({
      capabilities: ["VENDOR", "EVENTS"],
      permissions: ["events.checkin", "pos.sell"],
    });
    assert.equal(showsVendorEntry(access([door])), false);
    for (const path of ["/vendors", "/vendors/requests", "/vendors/availability"])
      assert.equal(doorDeviceMayOpen(path), false, path);
  });

  test("only businesses with the capability count when a person belongs to several", () => {
    const orgs = vendorOrgs(
      access([
        member({ orgId: "a", capabilities: ["APPOINTMENTS"], isOwner: true }),
        member({ orgId: "b", permissions: ["vendor.quotes"] }),
      ]),
    );
    assert.deepEqual(
      orgs.map((o) => o.orgId),
      ["b"],
    );
  });
});

describe("the inbox", () => {
  const now = Date.parse("2026-12-23T10:00:00Z");
  test("the reply label follows the reply-by time and only for new requests", () => {
    const hours = (h: number) => new Date(now + h * 3600_000).toISOString();
    assert.equal(replyLabel({ status: "NEW", replyBy: hours(5) }, now), "today");
    assert.equal(replyLabel({ status: "NEW", replyBy: hours(24) }, now), "today");
    assert.equal(replyLabel({ status: "NEW", replyBy: hours(30) }, now), null);
    assert.equal(replyLabel({ status: "NEW", replyBy: hours(-1) }, now), "late");
    assert.equal(replyLabel({ status: "QUOTED", replyBy: hours(2) }, now), null);
  });

  test("status words: new, quoted, won, declined and why a request was lost", () => {
    assert.equal(leadStatus({ status: "QUOTED" }).key, "vendorConsole.lead.status.QUOTED");
    assert.equal(leadStatus({ status: "WON" }).tone, "success");
    assert.equal(leadStatus({ status: "DECLINED" }).key, "vendorConsole.lead.status.DECLINED");
    assert.equal(
      leadStatus({ status: "LOST", lostReason: "CHOSE_OTHER" }).key,
      "vendorConsole.lead.lost.CHOSE_OTHER",
    );
    assert.equal(leadStatus({ status: "LOST" }).key, "vendorConsole.lead.status.LOST");
  });

  test("the tab counts come from the page's counts", () => {
    const counts = { new: 4, quoted: 2, won: 1, lost: 9 };
    assert.deepEqual(
      (["NEW", "QUOTED", "WON", "LOST"] as const).map((tab) => leadTabCount(counts, tab)),
      [4, 2, 1, 9],
    );
  });

  test("when it was asked: minutes, hours, yesterday, the day (in the zone, not UTC)", () => {
    const zone = "Africa/Addis_Ababa"; // UTC+3: 10:00Z is 13:00 on 23 Dec
    const ago = (ms: number) => new Date(now - ms).toISOString();
    assert.deepEqual(askedWhen(ago(5 * 60_000), now, zone), { kind: "minutes", count: 5 });
    assert.deepEqual(askedWhen(ago(2 * 3600_000), now, zone), { kind: "hours", count: 2 });
    // 22:00 UTC on the 22nd is 01:00 on the 23rd in Addis: still today, 12 hours ago
    assert.deepEqual(askedWhen("2026-12-22T22:00:00Z", now, zone), { kind: "hours", count: 12 });
    // 20:00Z on the 22nd is 23:00 on the 22nd: yesterday
    assert.deepEqual(askedWhen("2026-12-22T20:00:00Z", now, zone), { kind: "yesterday" });
    assert.deepEqual(askedWhen("2026-12-21T09:00:00Z", now, zone), {
      kind: "date",
      iso: "2026-12-21",
    });
  });

  test("short dual dates put the person's calendar first", () => {
    const en: DisplayPreferences = {
      language: "en",
      calendar: "GREGORIAN",
      timeConvention: "STANDARD",
      timeZone: "Africa/Addis_Ababa",
    };
    const d = shortDualDate("2027-01-16", en);
    assert.match(d.primary, /^Sat 16 /);
    assert.match(d.secondary, /^Sat 8 /); // 16 Jan 2027 is Tir 8, 2019
    const am = shortDualDate("2027-01-16", { ...en, language: "am", calendar: "ETHIOPIAN" });
    assert.equal(am.primary, "ቅዳሜ 8 ጥር");
  });
});

describe("the quote form", () => {
  const draft: QuoteDraft = {
    packageId: "pkg-1",
    description: "Wedding feast",
    pricing: "PER_GUEST",
    price: "650",
    depositPercent: "30",
    validDays: 7,
    note: "  Fasting dishes.  ",
  };
  test("a price per guest is multiplied by the guests on the server: the app sends the unit and the count", () => {
    assert.deepEqual(quoteBody(draft, 150), {
      packageId: "pkg-1",
      description: "Wedding feast",
      pricing: "PER_GUEST",
      unitPriceMinor: 65000,
      quantity: 150,
      depositPercent: 30,
      validDays: 7,
      note: "Fasting dishes.",
    });
  });
  test("one price for the event has quantity 1; a custom quote has no package", () => {
    const body = quoteBody(
      { ...draft, packageId: null, pricing: "FIXED", price: "9,500", note: "" },
      150,
    );
    assert.equal(body?.quantity, 1);
    assert.equal(body?.unitPriceMinor, 950000);
    assert.equal("packageId" in body!, false);
    assert.equal("note" in body!, false);
  });
  test("an incomplete form sends nothing", () => {
    assert.equal(quoteBody({ ...draft, price: "" }, 150), null);
    assert.equal(quoteBody({ ...draft, price: "abc" }, 150), null);
    assert.equal(quoteBody({ ...draft, description: "  " }, 150), null);
    assert.equal(quoteBody({ ...draft, depositPercent: "0" }, 150), null);
    assert.equal(quoteBody({ ...draft, depositPercent: "abc" }, 150), null);
    assert.equal(quoteBody({ ...draft, depositPercent: "30.5" }, 150), null);
    assert.equal(quoteBody({ ...draft, depositPercent: "101" }, 150), null);
  });
  test("an empty deposit field leaves the percentage to the vendor's default", () => {
    const body = quoteBody({ ...draft, depositPercent: "" }, 150);
    assert.equal("depositPercent" in body!, false);
  });
  test("Birr and percent parsing", () => {
    assert.equal(birrToMinor("1,250.50"), 125050);
    assert.equal(birrToMinor("0"), 0);
    assert.equal(birrToMinor("1e3"), 0);
    assert.equal(birrToMinor("12.345"), 0);
    assert.equal(birrToMinor("-5"), 0);
    assert.equal(percentOf("100"), 100);
    assert.equal(percentOf(" 25 "), 25);
    assert.equal(percentOf(""), null);
  });
});

describe("bookings", () => {
  const base = {
    status: "CONFIRMED",
    balance: { amountMinor: 68250 },
    balanceSettled: undefined,
    eventOn: "2027-01-16",
  };
  const all = { manage: true, quotes: true, cancel: true };
  test("status words", () => {
    assert.equal(bookingStatus(base).key, "vendorConsole.booking.status.CONFIRMED");
    assert.equal(
      bookingStatus({ ...base, balanceSettled: "DIRECT" }).key,
      "vendorConsole.booking.status.PAID",
    );
    assert.equal(bookingStatus({ ...base, status: "HELD" }).tone, "warning");
    assert.equal(bookingStatus({ ...base, status: "CANCELLED" }).tone, "danger");
    assert.equal(
      bookingStatus({ ...base, status: "EXPIRED" }).key,
      "vendorConsole.booking.status.EXPIRED",
    );
  });
  test("recording the rest needs vendor.quotes, a confirmed booking and a rest left", () => {
    assert.equal(bookingActions(base, all, "2027-01-01").recordRest, true);
    assert.equal(bookingActions(base, { ...all, quotes: false }, "2027-01-01").recordRest, false);
    assert.equal(
      bookingActions({ ...base, balanceSettled: "DIRECT" }, all, "2027-01-01").recordRest,
      false,
    );
    assert.equal(
      bookingActions({ ...base, balance: { amountMinor: 0 } }, all, "2027-01-01").recordRest,
      false,
    );
    assert.equal(bookingActions({ ...base, status: "HELD" }, all, "2027-01-01").recordRest, false);
  });
  test("cancelling needs refunds.create and an event day that is not over", () => {
    assert.equal(bookingActions(base, all, "2027-01-16").cancel, true);
    assert.equal(bookingActions(base, all, "2027-01-17").cancel, false);
    assert.equal(bookingActions(base, { ...all, cancel: false }, "2027-01-01").cancel, false);
    assert.equal(bookingActions({ ...base, status: "HELD" }, all, "2027-01-01").cancel, true);
    assert.equal(bookingActions({ ...base, status: "CANCELLED" }, all, "2027-01-01").cancel, false);
    assert.equal(bookingActions({ ...base, status: "COMPLETED" }, all, "2027-01-01").cancel, false);
  });
});

describe("the availability month", () => {
  const days = [
    { date: "2027-01-01", booked: 0, closed: true, full: false, note: "Holiday" },
    { date: "2027-01-09", booked: 1, closed: false, full: false },
    { date: "2027-01-30", booked: 2, closed: false, full: true },
    { date: "2027-01-31", booked: 1, closed: true, full: false },
  ];
  const grid = monthGrid("2027-01", days, "2027-01-10");
  const cells = grid.flat().filter((c) => c !== null);

  test("weeks start on Monday: 1 Jan 2027 is a Friday", () => {
    assert.equal(grid.length, 5);
    assert.ok(grid.every((w) => w.length === 7));
    assert.deepEqual(
      grid[0]!.map((c) => c?.day ?? null),
      [null, null, null, null, 1, 2, 3],
    );
    assert.deepEqual(
      grid[4]!.map((c) => c?.day ?? null),
      [25, 26, 27, 28, 29, 30, 31],
    );
    assert.equal(cells.length, 31);
  });
  test("kinds: full over booked over closed over open", () => {
    const kind = (d: number) => cells.find((c) => c!.day === d)!.kind;
    assert.equal(kind(1), "closed");
    assert.equal(kind(9), "booked");
    assert.equal(kind(30), "full");
    assert.equal(kind(31), "booked"); // a booking stands on a day that was closed afterwards
    assert.equal(kind(15), "open");
    assert.equal(dayKind(undefined), "open");
  });
  test("today, past days, notes and booking counts", () => {
    const at = (d: number) => cells.find((c) => c!.day === d)!;
    assert.equal(at(10).today, true);
    assert.equal(at(9).past, true);
    assert.equal(at(11).past, false);
    assert.equal(at(1).note, "Holiday");
    assert.equal(at(30).booked, 2);
  });
  test("a month that starts on Monday has no padding; February 2027 has 28 days in 4 weeks", () => {
    const feb = monthGrid("2027-02", [], "2027-02-01");
    assert.equal(feb.length, 4);
    assert.equal(feb[0]![0]!.day, 1);
    const dec = monthGrid("2026-12", [], "2026-12-23");
    assert.equal(dec.flat().filter(Boolean).length, 31);
  });
  test("months shift across the year", () => {
    assert.equal(shiftMonth("2026-12", 1), "2027-01");
    assert.equal(shiftMonth("2027-01", -1), "2026-12");
    assert.equal(shiftMonth("2027-01", -13), "2025-12");
    assert.equal(monthOf("2027-01-16"), "2027-01");
  });
  test("the title is in both calendars, the person's own first", () => {
    const prefs: DisplayPreferences = {
      language: "en",
      calendar: "GREGORIAN",
      timeConvention: "STANDARD",
      timeZone: "Africa/Addis_Ababa",
    };
    assert.deepEqual(monthTitle("2027-01", prefs), {
      primary: "January 2027",
      secondary: "Tir 2019",
    });
    const am = monthTitle("2027-01", { ...prefs, language: "am", calendar: "ETHIOPIAN" });
    assert.equal(am.primary, "ጥር 2019");
  });
  test("weekday headings are one letter, Monday first", () => {
    assert.deepEqual(weekdayHeadings("en"), ["M", "T", "W", "T", "F", "S", "S"]);
    assert.equal(weekdayHeadings("am").length, 7);
  });
});

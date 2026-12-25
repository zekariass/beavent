import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createTranslator, type Translate } from "@beavent/i18n";

import {
  acceptConflict,
  addMonths,
  answerRows,
  answerState,
  askErrors,
  budgetMinor,
  canCancel,
  canPayRest,
  cancelOutcome,
  cancelOutcomeSentence,
  cancellationSentence,
  groupQuotes,
  isFreeCancelOpen,
  isUpcomingBooking,
  latestEventDay,
  monthGrid,
  packageGuestsText,
  quoteLines,
  refundSentence,
  requestBody,
  restStatusKey,
  stillToPayMinor,
  type AskForm,
  askPath,
  eventServicesPath,
  quoteRequestsPath,
  vendorBookingPath,
  vendorIdOf,
  vendorPath,
  vendorSegment,
  type Quote,
  type QuoteRequest,
  type QuoteRequestVendor,
  type VendorBooking,
  type VendorPackage,
} from "../src/vendors.ts";

// Amounts keep a no-break space after "Br" on screen; the tests compare them with an ordinary one.
const plain = (text: string) => text.replace(/\u00a0/g, " ");
const english = createTranslator("en");
const en: Translate = (key, values) => plain(english(key, values));
const etb = (amountMinor: number) => ({ amountMinor, currency: "ETB" });

// 2 Jan 2027, 13:00 in Addis Ababa (UTC+3).
const NOON = Date.parse("2027-01-02T10:00:00Z");
// The same local day, 00:30 on 3 Jan: the free cancellation day has ended.
const AFTER = Date.parse("2027-01-02T21:30:00Z");

const quote = (patch: Partial<Quote> = {}): Quote => ({
  id: "q1",
  vendorId: "v1",
  vendorName: "Yod Abyssinia Catering",
  description: "Wedding feast",
  pricing: "PER_GUEST",
  unitPrice: etb(65000),
  quantity: 150,
  total: etb(9750000),
  depositPercent: 30,
  deposit: etb(2925000),
  balance: etb(6825000),
  balanceDueOn: "2027-01-15",
  freeCancelOn: "2027-01-02",
  validUntil: "2026-12-29T20:59:59Z",
  status: "SENT",
  sentAt: "2026-12-22T08:00:00Z",
  ...patch,
});

const vendor = (patch: Partial<QuoteRequestVendor> = {}): QuoteRequestVendor => ({
  leadId: "l1",
  vendorId: "v1",
  vendorName: "Yod Abyssinia Catering",
  status: "QUOTED",
  quote: quote(),
  ...patch,
});

const request = (patch: Partial<QuoteRequest> = {}): QuoteRequest => ({
  id: "r1",
  category: { id: "c1", code: "CATERING", name: { en: "Catering" } },
  eventType: "WEDDING",
  eventOn: "2027-01-16",
  timezone: "Africa/Addis_Ababa",
  guests: 150,
  place: "Millennium Hall",
  currency: "ETB",
  status: "OPEN",
  createdAt: "2026-12-21T08:00:00Z",
  vendors: [],
  ...patch,
});

const booking = (patch: Partial<VendorBooking> = {}): VendorBooking => ({
  id: "b1",
  vendorId: "v1",
  requestId: "r1",
  quoteId: "q1",
  eventOn: "2027-01-16",
  timezone: "Africa/Addis_Ababa",
  status: "CONFIRMED",
  description: "Wedding feast",
  total: etb(9750000),
  deposit: etb(2925000),
  balance: etb(6825000),
  paid: etb(2925000),
  balanceDueOn: "2027-01-15",
  freeCancelOn: "2027-01-02",
  ...patch,
});

describe("answers to a request", () => {
  const now = Date.parse("2026-12-23T08:00:00Z");
  test("a sent quote that is still valid is a new quote; past its last day it is expired", () => {
    assert.equal(answerState(vendor(), now), "new");
    assert.equal(answerState(vendor(), Date.parse("2026-12-30T00:00:00Z")), "expired");
    assert.equal(answerState(vendor({ quote: quote({ status: "WITHDRAWN" }) }), now), "declined");
  });
  test("waiting, declined and lost vendors", () => {
    assert.equal(answerState(vendor({ status: "NEW", quote: undefined }), now), "waiting");
    assert.equal(answerState(vendor({ status: "DECLINED", quote: undefined }), now), "declined");
    assert.equal(
      answerState(vendor({ status: "LOST", lostReason: "CHOSE_OTHER" }), now),
      "choseOther",
    );
    assert.equal(answerState(vendor({ status: "LOST", lostReason: "EXPIRED" }), now), "expired");
    assert.equal(
      answerState(vendor({ status: "LOST", lostReason: "WITHDRAWN" }), now),
      "withdrawn",
    );
    assert.equal(
      answerState(vendor({ status: "WON", quote: quote({ status: "ACCEPTED" }) }), now),
      "accepted",
    );
  });
  test("quotes come first, cheapest first, then those still waiting", () => {
    const rows = answerRows(
      request({
        vendors: [
          vendor({ leadId: "a", vendorName: "Gusto", status: "NEW", quote: undefined }),
          vendor({ leadId: "b", vendorName: "Yod" }),
          vendor({
            leadId: "c",
            vendorName: "Habesha",
            quote: quote({ id: "q2", total: etb(7125000) }),
          }),
        ],
      }),
      now,
    );
    assert.deepEqual(
      rows.map((r) => [r.vendor.vendorName, r.state]),
      [
        ["Habesha", "new"],
        ["Yod", "new"],
        ["Gusto", "waiting"],
      ],
    );
  });
});

describe("quotes grouped by request", () => {
  const now = Date.parse("2026-12-23T08:00:00Z");
  test("open and accepting requests are groups, newest first; the rest are earlier", () => {
    const older = request({ id: "old", createdAt: "2026-12-01T08:00:00Z", vendors: [vendor()] });
    const newer = request({
      id: "new",
      createdAt: "2026-12-21T08:00:00Z",
      vendors: [vendor(), vendor({ leadId: "x", status: "NEW", quote: undefined })],
    });
    const booked = request({ id: "booked", status: "BOOKED" });
    const withdrawn = request({
      id: "gone",
      status: "WITHDRAWN",
      createdAt: "2026-12-10T08:00:00Z",
    });
    const result = groupQuotes([older, booked, newer, withdrawn], now);
    assert.deepEqual(
      result.groups.map((g) => g.request.id),
      ["new", "old"],
    );
    assert.deepEqual(
      result.groups.map((g) => g.quotes),
      [1, 1],
    );
    assert.deepEqual(
      result.earlier.map((r) => r.id),
      ["booked", "gone"],
    );
    // The tab's count is every vendor asked in the groups (Figma V-05: "Quotes (3)").
    assert.equal(result.count, 3);
  });
  test("nothing asked is empty", () => {
    assert.deepEqual(groupQuotes([], now), { groups: [], earlier: [], count: 0 });
  });
});

describe("money lines of a quote", () => {
  test("per guest: description, guests × price, deposit, and the rest with its day", () => {
    const lines = quoteLines(quote(), "en", en);
    assert.deepEqual(
      lines.map((l) => [l.key, plain(l.label), plain(l.value)]),
      [
        ["item", "Wedding feast, 150 × Br 650", "Br 97,500"],
        ["deposit", "Deposit now", "Br 29,250"],
        ["rest", "Rest, by Friday, January 15", "Br 68,250"],
      ],
    );
  });
  test("a fixed price is the description alone; a deposit of 100 percent has no rest line", () => {
    const lines = quoteLines(
      quote({
        pricing: "FIXED",
        description: "Coffee ceremony",
        quantity: 1,
        unitPrice: etb(950000),
        total: etb(950000),
        deposit: etb(950000),
        balance: etb(0),
        depositPercent: 100,
      }),
      "en",
      en,
    );
    assert.deepEqual(
      lines.map((l) => [l.key, plain(l.label), plain(l.value)]),
      [
        ["item", "Coffee ceremony", "Br 9,500"],
        ["deposit", "Deposit now", "Br 9,500"],
      ],
    );
  });
  test("amounts with cents keep them and whole amounts never show .00", () => {
    const [item] = quoteLines(quote({ total: etb(1234550) }), "en", en);
    assert.equal(plain(item?.value ?? ""), "Br 12,345.50");
    assert.ok(!quoteLines(quote(), "en", en).some((l) => l.value.includes(".00")));
  });
});

describe("cancellation wording and rules", () => {
  test("free until the end of the free cancellation day in the vendor's time", () => {
    assert.equal(isFreeCancelOpen("2027-01-02", "Africa/Addis_Ababa", NOON), true);
    assert.equal(isFreeCancelOpen("2027-01-02", "Africa/Addis_Ababa", AFTER), false);
  });
  test("the sentence under a quote says until when the deposit comes back", () => {
    assert.equal(
      cancellationSentence("2027-01-02", "Africa/Addis_Ababa", NOON, "en", en),
      "Cancel by Saturday, January 2 to get the deposit back. Later, the deposit is kept.",
    );
    assert.equal(
      cancellationSentence("2027-01-02", "Africa/Addis_Ababa", AFTER, "en", en),
      "The free cancellation day has passed. If you cancel, the deposit is kept.",
    );
  });
  test("the Amharic sentence names the day in the Ethiopian calendar first", () => {
    const am = createTranslator("am");
    const text = cancellationSentence("2027-01-02", "Africa/Addis_Ababa", NOON, "am", am);
    assert.match(text, /ታኅሣሥ|ጥር/);
    assert.ok(!text.includes("January"));
  });
  test("before the free day everything paid goes back", () => {
    const outcome = cancelOutcome(booking(), NOON);
    assert.deepEqual(outcome, { kind: "all", refundMinor: 2925000 });
    assert.equal(
      cancelOutcomeSentence(outcome, booking(), "en", en),
      "Everything you paid, Br 29,250, goes back to you.",
    );
  });
  test("after it the vendor keeps the deposit", () => {
    const outcome = cancelOutcome(booking(), AFTER);
    assert.deepEqual(outcome, { kind: "deposit-kept", refundMinor: 0, keptMinor: 2925000 });
    assert.equal(
      cancelOutcomeSentence(outcome, booking(), "en", en),
      "The free cancellation day passed on Saturday, January 2. The vendor keeps the deposit of Br 29,250.",
    );
  });
  test("after it, a rest paid through Beavent goes back; the deposit does not", () => {
    const paidAll = booking({ paid: etb(9750000) });
    const outcome = cancelOutcome(paidAll, AFTER);
    assert.deepEqual(outcome, { kind: "deposit-kept", refundMinor: 6825000, keptMinor: 2925000 });
    assert.equal(
      cancelOutcomeSentence(outcome, paidAll, "en", en),
      "The free cancellation day passed on Saturday, January 2. The vendor keeps the deposit of Br 29,250. The Br 68,250 you paid on top goes back to you.",
    );
  });
  test("nothing paid yet (the deposit is still being paid) returns nothing", () => {
    const held = booking({ status: "HELD", paid: etb(0) });
    assert.deepEqual(cancelOutcome(held, NOON), { kind: "nothingPaid" });
    assert.equal(
      cancelOutcomeSentence({ kind: "nothingPaid" }, held, "en", en),
      "You have not paid anything, so nothing is charged.",
    );
  });
  test("a booking can be cancelled while it is held, or confirmed before the event day ends", () => {
    assert.equal(canCancel(booking(), NOON), true);
    assert.equal(canCancel(booking({ status: "HELD" }), NOON), true);
    assert.equal(canCancel(booking({ status: "COMPLETED" }), NOON), false);
    assert.equal(canCancel(booking({ status: "CANCELLED" }), NOON), false);
    assert.equal(canCancel(booking({ eventOn: "2027-01-02" }), AFTER), false);
  });
  test("what a started refund says", () => {
    assert.equal(
      refundSentence({ amount: etb(2925000), state: "ON_THE_WAY" }, "en", en),
      "A refund of Br 29,250 is on the way.",
    );
    assert.equal(
      refundSentence({ amount: etb(0), state: "NONE" }, "en", en),
      "No refund. The deposit stays with the vendor.",
    );
    assert.equal(refundSentence(undefined, "en", en), null);
  });
});

describe("the rest of the money", () => {
  test("what is left is the total less what was paid, nothing once settled or ended", () => {
    assert.equal(stillToPayMinor(booking()), 6825000);
    assert.equal(stillToPayMinor(booking({ balanceSettled: "DIRECT" })), 0);
    assert.equal(stillToPayMinor(booking({ status: "CANCELLED" })), 0);
    assert.equal(stillToPayMinor(booking({ paid: etb(9750000) })), 0);
  });
  test("a cancelled booking's rest is said not due; one paid to the vendor stays said as paid", () => {
    assert.equal(restStatusKey(booking()), null);
    assert.equal(
      restStatusKey(booking({ balanceSettled: "ONLINE" })),
      "eventServices.booking.restPaid",
    );
    assert.equal(
      restStatusKey(booking({ status: "CANCELLED" })),
      "eventServices.booking.restCancelled",
    );
    assert.equal(
      restStatusKey(booking({ status: "CANCELLED", balanceSettled: "ONLINE" })),
      "eventServices.booking.restCancelled",
    );
    assert.equal(
      restStatusKey(booking({ status: "CANCELLED", balanceSettled: "DIRECT" })),
      "eventServices.booking.restDirect",
    );
    assert.equal(restStatusKey(booking({ status: "CANCELLED", balance: etb(0) })), null);
    assert.equal(
      en("eventServices.booking.restCancelled"),
      "The rest is not due: the booking was cancelled.",
    );
  });
  test("a link for the rest is offered on a confirmed booking with something left", () => {
    assert.equal(canPayRest(booking()), true);
    assert.equal(canPayRest(booking({ balanceSettled: "ONLINE", paid: etb(9750000) })), false);
    assert.equal(canPayRest(booking({ status: "HELD" })), false);
  });
});

describe("a 409 on accepting a quote", () => {
  const now = Date.parse("2026-12-23T08:00:00Z");
  test("an expired quote says expired", () => {
    const r = request({ vendors: [vendor({ quote: quote({ status: "EXPIRED" }) })] });
    assert.equal(acceptConflict(r, "q1", now), "expired");
    const late = request({ vendors: [vendor()] });
    assert.equal(acceptConflict(late, "q1", Date.parse("2026-12-31T00:00:00Z")), "expired");
  });
  test("another quote being paid or accepted says so", () => {
    const r = request({ status: "ACCEPTING", vendors: [vendor()] });
    assert.equal(acceptConflict(r, "q1", now), "beingPaid");
  });
  test("a still valid quote on an open request means the day went", () => {
    assert.equal(acceptConflict(request({ vendors: [vendor()] }), "q1", now), "dayTaken");
    assert.equal(acceptConflict(null, "q1", now), "dayTaken");
  });
});

describe("the request form", () => {
  const form: AskForm = {
    eventType: "WEDDING",
    eventOn: "2027-01-16",
    guests: "150",
    place: " Millennium Hall, next to Bole Medhanialem ",
    budget: "100,000",
    notes: "  Half of the guests are fasting.  ",
  };
  test("a good form has no errors", () => {
    assert.deepEqual(askErrors(form, "2026-12-23"), {});
  });
  test("each missing or wrong answer has its own message", () => {
    assert.deepEqual(
      askErrors({ ...form, eventOn: "", guests: "", place: " ", budget: "lots" }, "2026-12-23"),
      {
        eventOn: "eventServices.ask.error.date",
        guests: "eventServices.ask.error.guests",
        place: "eventServices.ask.error.where",
        budget: "eventServices.ask.error.budget",
      },
    );
    assert.deepEqual(askErrors({ ...form, eventOn: "2026-12-01" }, "2026-12-23"), {
      eventOn: "eventServices.ask.error.datePast",
    });
    assert.deepEqual(askErrors({ ...form, guests: "0", budget: "" }, "2026-12-23"), {
      guests: "eventServices.ask.error.guests",
    });
  });
  test("a day more than two years ahead is refused when the form is given a last day", () => {
    assert.equal(latestEventDay("2026-12-23"), "2028-12-23");
    assert.equal(latestEventDay("2028-02-29"), "2030-02-28");
    assert.deepEqual(askErrors({ ...form, eventOn: "2028-12-23" }, "2026-12-23", "2028-12-23"), {});
    assert.deepEqual(askErrors({ ...form, eventOn: "2028-12-24" }, "2026-12-23", "2028-12-23"), {
      eventOn: "vendorsWeb.ask.error.dateFar",
    });
    // Without a last day (the app) any later day is allowed.
    assert.deepEqual(askErrors({ ...form, eventOn: "2031-01-01" }, "2026-12-23"), {});
  });
  test("the budget is whole birr or birr and cents, in minor units; empty is no budget", () => {
    assert.equal(budgetMinor("100,000"), 10000000);
    assert.equal(budgetMinor("1250.5"), 125050);
    assert.equal(budgetMinor(""), undefined);
    assert.equal(budgetMinor("0"), null);
    assert.equal(budgetMinor("12a"), null);
  });
  test("the body sent to the API is trimmed and leaves out what was not given", () => {
    assert.deepEqual(requestBody(form, "CATERING", ["v1", "v2"], "area-1"), {
      categoryCode: "CATERING",
      eventType: "WEDDING",
      eventOn: "2027-01-16",
      guests: 150,
      place: "Millennium Hall, next to Bole Medhanialem",
      areaId: "area-1",
      budgetMinor: 10000000,
      notes: "Half of the guests are fasting.",
      vendorIds: ["v1", "v2"],
    });
    assert.deepEqual(requestBody({ ...form, budget: "", notes: " " }, "CATERING", ["v1"]), {
      categoryCode: "CATERING",
      eventType: "WEDDING",
      eventOn: "2027-01-16",
      guests: 150,
      place: "Millennium Hall, next to Bole Medhanialem",
      vendorIds: ["v1"],
    });
  });
});

describe("packages and the calendar of the date picker", () => {
  const pkg = (patch: Partial<VendorPackage>): VendorPackage => ({
    id: "p",
    categoryCode: "CATERING",
    name: { en: "Classic buffet" },
    pricing: "PER_GUEST",
    price: etb(65000),
    status: "ACTIVE",
    sortOrder: 0,
    ...patch,
  });
  test("the guests a package takes", () => {
    assert.equal(packageGuestsText(pkg({ maxGuests: 100 }), en), "For up to 100 guests");
    assert.equal(
      packageGuestsText(pkg({ minGuests: 50, maxGuests: 1000 }), en),
      "50 to 1000 guests",
    );
    assert.equal(packageGuestsText(pkg({ minGuests: 20 }), en), "For 20 or more guests");
    assert.equal(packageGuestsText(pkg({}), en), null);
  });
  test("a month is Monday-first weeks of whole days", () => {
    const weeks = monthGrid(2027, 1);
    // 1 January 2027 is a Friday: four empty cells first.
    assert.deepEqual(weeks[0]?.slice(0, 5), [null, null, null, null, "2027-01-01"]);
    assert.equal(
      weeks.every((w) => w.length === 7),
      true,
    );
    assert.equal(weeks.flat().filter(Boolean).length, 31);
    assert.equal(monthGrid(2028, 2).flat().filter(Boolean).length, 29);
  });
  test("months roll the year over", () => {
    assert.deepEqual(addMonths(2026, 12, 1), { year: 2027, month: 1 });
    assert.deepEqual(addMonths(2027, 1, -1), { year: 2026, month: 12 });
    assert.deepEqual(addMonths(2027, 6, 0), { year: 2027, month: 6 });
  });
});

describe("web addresses", () => {
  const id = "0b7c1f4e-5d2a-4c61-9a3e-1f2b3c4d5e6f";
  test("a vendor's address carries its id after its name, and the id can be read back", () => {
    assert.equal(vendorSegment({ slug: "Lalibela Catering", id }), `lalibela-catering-${id}`);
    assert.equal(vendorIdOf(`lalibela-catering-${id}`), id);
    assert.equal(vendorIdOf(id.toUpperCase()), id);
    assert.equal(vendorIdOf("lalibela-catering"), null);
    assert.equal(vendorSegment({ slug: "", id }), `vendor-${id}`);
  });
  test("the pages of event services", () => {
    assert.equal(eventServicesPath("en"), "/en/event-services");
    assert.equal(eventServicesPath("am", "PHOTO_VIDEO"), "/am/event-services/photo-video");
    assert.equal(
      vendorPath("en", "CATERING", { slug: "lalibela", id }),
      `/en/event-services/catering/lalibela-${id}`,
    );
    assert.equal(
      askPath("en", "CATERING", { slug: "lalibela", id }, { date: "2027-01-16", guests: 150 }),
      `/en/event-services/catering/lalibela-${id}/ask?date=2027-01-16&guests=150`,
    );
    assert.equal(quoteRequestsPath("en", id), `/en/account/quote-requests/${id}`);
    assert.equal(
      vendorBookingPath("am", id, "payment"),
      `/am/account/vendor-bookings/${id}/payment`,
    );
  });
  test("a booking is upcoming while it is being paid or confirmed and the day is not over", () => {
    const booking = {
      status: "CONFIRMED" as const,
      eventOn: "2027-01-16",
      timezone: "Africa/Addis_Ababa",
    };
    const before = Date.parse("2027-01-16T10:00:00Z");
    const after = Date.parse("2027-01-16T21:30:00Z");
    assert.equal(isUpcomingBooking(booking, before), true);
    assert.equal(isUpcomingBooking(booking, after), false);
    assert.equal(isUpcomingBooking({ ...booking, status: "CANCELLED" }, before), false);
    assert.equal(isUpcomingBooking({ ...booking, status: "HELD" }, before), true);
  });
});

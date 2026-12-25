import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { birrToMinor, dayKind, restLineKey, vendorRightsOf } from "../src/vendors-console.ts";

describe("the rights of an event-services member", () => {
  test("an owner holds every right; others only the permissions their role has", () => {
    assert.deepEqual(vendorRightsOf({ isOwner: true, permissions: [] }), {
      manage: true,
      quotes: true,
      cancel: true,
    });
    assert.deepEqual(vendorRightsOf({ isOwner: false, permissions: ["vendor.quotes"] }), {
      manage: false,
      quotes: true,
      cancel: false,
    });
    assert.deepEqual(
      vendorRightsOf({ isOwner: false, permissions: ["vendor.manage", "refunds.create"] }),
      { manage: true, quotes: false, cancel: true },
    );
  });
});

describe("a price as typed", () => {
  test("is read exactly, never through floating point", () => {
    assert.equal(birrToMinor("1,250.50"), 125_050);
    assert.equal(birrToMinor("0.29"), 29);
    assert.equal(birrToMinor("650"), 65_000);
  });
  test("an empty, negative or unreadable field is 0", () => {
    for (const bad of ["", "  ", "-5", "12.345", "1e3", "abc"]) assert.equal(birrToMinor(bad), 0);
  });
});

describe("a day of the availability month", () => {
  test("a closed day with nothing booked is closed, although the API also calls it full", () => {
    assert.equal(dayKind({ booked: 0, closed: true, full: true }), "closed");
  });
  test("a booking stands on a day closed afterwards; capacity reached is full", () => {
    assert.equal(dayKind({ booked: 1, closed: true, full: true }), "full");
    assert.equal(dayKind({ booked: 1, closed: false, full: false }), "booked");
    assert.equal(dayKind({ booked: 2, closed: false, full: true }), "full");
    assert.equal(dayKind({ booked: 0, closed: false, full: false }), "open");
  });
});

describe("the line about the rest", () => {
  const b = (over: Partial<Parameters<typeof restLineKey>[0]> = {}) => ({
    status: "CONFIRMED",
    balance: { amountMinor: 6825000 },
    eventOn: "2027-01-16",
    ...over,
  });
  test("due by a day while the booking stands, settled once paid, none when there is no rest", () => {
    assert.equal(restLineKey(b()), "vendorConsole.rest.due");
    assert.equal(restLineKey(b({ balanceSettled: "ONLINE" })), "vendorConsole.rest.settled.ONLINE");
    assert.equal(restLineKey(b({ balance: { amountMinor: 0 } })), "vendorConsole.rest.none");
  });
  test("not due once the booking is cancelled, unless it was paid to the vendor directly", () => {
    assert.equal(restLineKey(b({ status: "CANCELLED" })), "vendorConsole.rest.cancelled");
    assert.equal(
      restLineKey(b({ status: "CANCELLED", balanceSettled: "ONLINE" })),
      "vendorConsole.rest.cancelled",
    );
    assert.equal(
      restLineKey(b({ status: "CANCELLED", balanceSettled: "DIRECT" })),
      "vendorConsole.rest.settled.DIRECT",
    );
    assert.equal(
      restLineKey(b({ status: "CANCELLED", balance: { amountMinor: 0 } })),
      "vendorConsole.rest.none",
    );
  });
});

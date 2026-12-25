import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  canAtEvent,
  canSeeClients,
  canSeePayouts,
  canSeeReviews,
  reviewMemberships,
  canSeeWaitlist,
  canOfferFromWaitlist,
  dateToWork,
  doorDeviceMayOpen,
  homeTab,
  isDoorOnly,
  organizerRights,
  visibleTabs,
  type AccessView,
  type MembershipView,
} from "../src/logic/access.ts";

const member = (extra: Partial<MembershipView> = {}): MembershipView => ({
  orgId: "org-1",
  orgName: "Salon",
  isOwner: false,
  capabilities: ["APPOINTMENTS", "EVENTS"],
  permissions: [],
  ...extra,
});
const access = (m: MembershipView[], assignments: AccessView["assignments"] = []): AccessView => ({
  memberships: m,
  assignments,
});
const checkIn = {
  orgId: "org-1",
  eventId: "ev-1",
  role: "CHECK_IN",
  permissions: ["events.checkin"],
} as const;

describe("a phone paired as a door device (DD13)", () => {
  test("a paired phone whose account holds no business role sees only Check-in and More", () => {
    assert.deepEqual(visibleTabs(access([]), { paired: true }), ["checkin", "more"]);
    assert.deepEqual(visibleTabs(access([]), { paired: false }), ["index", "more"]);
  });

  test("a signed-out door device opens the door screens and nothing else", () => {
    for (const open of [
      "/checkin",
      "/more",
      "/door/scan",
      "/door/lookup",
      "/door/sell",
      "/event/o/e",
    ])
      assert.equal(doorDeviceMayOpen(open), true, open);
    for (const shut of [
      "/",
      "/calendar",
      "/sales",
      "/sell",
      "/cash",
      "/events",
      "/schedule",
      "/walk-in",
      "/refund-requests",
      "/visit/1",
      "/receipt/1",
      "/client/1",
      "/checkout/1",
      "/refund/1",
    ])
      assert.equal(doorDeviceMayOpen(shut), false, shut);
  });
});

describe("which tabs a person sees", () => {
  test("an owner sees every tab", () => {
    const owner = access([member({ isOwner: true })]);
    assert.deepEqual(visibleTabs(owner, { paired: false }), [
      "index",
      "calendar",
      "checkin",
      "sales",
      "more",
    ]);
  });

  test("door staff with an assignment and no organization permission see Check-in and More only", () => {
    const door = access([member()], [checkIn]);
    assert.equal(isDoorOnly(door), true);
    const tabs = visibleTabs(door, { paired: false });
    assert.deepEqual(tabs, ["checkin", "more"]);
    assert.equal(homeTab(tabs), "checkin");
  });

  test("check-in staff and the box office role of the organization are door-only too, and keep Check-in", () => {
    const scanner = access([member({ permissions: ["events.checkin"] })]);
    assert.equal(isDoorOnly(scanner), true);
    assert.deepEqual(visibleTabs(scanner, { paired: false }), ["checkin", "more"]);
    const box = access([
      member({ permissions: ["events.checkin", "pos.sell", "pos.cash_drawer"] }),
    ]);
    assert.equal(isDoorOnly(box), true);
    assert.deepEqual(visibleTabs(box, { paired: false }), ["checkin", "more"]);
    // A cashier also works the calendar and customers: not door-only.
    const cashier = access([
      member({
        permissions: ["calendar.view_all", "customers.view", "pos.sell", "pos.cash_drawer"],
      }),
    ]);
    assert.equal(isDoorOnly(cashier), false);
  });

  test("an EVENT_STAFF member with nothing assigned yet sees only More (and pairing works with a paired phone)", () => {
    const idle = access([member()]);
    assert.deepEqual(visibleTabs(idle, { paired: false }), ["more"]);
    assert.deepEqual(visibleTabs(idle, { paired: true }), ["checkin", "more"]);
  });

  test("a receptionist sees the calendar and the till, not the door; a cashier no calendar capability filter beyond permissions", () => {
    const reception = access([
      member({ permissions: ["calendar.view_all", "appointments.manage", "pos.sell"] }),
    ]);
    // pos.sell with the EVENTS capability opens Check-in (the box office), as the role allows selling tickets.
    assert.deepEqual(visibleTabs(reception, { paired: false }), [
      "index",
      "calendar",
      "checkin",
      "sales",
      "more",
    ]);
    const noEvents = access([
      member({ capabilities: ["APPOINTMENTS"], permissions: ["calendar.view_all", "pos.sell"] }),
    ]);
    assert.deepEqual(visibleTabs(noEvents, { paired: false }), [
      "index",
      "calendar",
      "sales",
      "more",
    ]);
  });

  test("the calendar needs the appointments capability as well as a calendar permission", () => {
    const eventsOnly = access([
      member({ capabilities: ["EVENTS"], permissions: ["events.manage", "calendar.view_all"] }),
    ]);
    assert.equal(visibleTabs(eventsOnly, { paired: false }).includes("calendar"), false);
    assert.equal(visibleTabs(eventsOnly, { paired: false }).includes("checkin"), true);
  });

  test("a person in no business is not door-only and gets the neutral tabs", () => {
    const nobody = access([]);
    assert.equal(isDoorOnly(nobody), false);
    assert.deepEqual(visibleTabs(nobody, { paired: false }), ["index", "more"]);
  });

  test("with several businesses, one real role is enough to show Today", () => {
    const both = access([member(), member({ orgId: "org-2", permissions: ["calendar.view_own"] })]);
    assert.equal(isDoorOnly(both), false);
    assert.deepEqual(visibleTabs(both, { paired: false }), ["index", "calendar", "more"]);
  });
});

describe("rights at one event", () => {
  const door = access([member()], [checkIn, { ...checkIn, eventId: "ev-2", occurrenceId: "d-9" }]);
  test("an assignment to the whole event, or to the date asked about, grants; another date does not", () => {
    assert.equal(
      canAtEvent(door, { orgId: "org-1", eventId: "ev-1", occurrenceId: "d-1" }, "events.checkin"),
      true,
    );
    assert.equal(
      canAtEvent(door, { orgId: "org-1", eventId: "ev-2", occurrenceId: "d-9" }, "events.checkin"),
      true,
    );
    assert.equal(
      canAtEvent(door, { orgId: "org-1", eventId: "ev-2", occurrenceId: "d-8" }, "events.checkin"),
      false,
    );
    assert.equal(canAtEvent(door, { orgId: "org-1", eventId: "ev-1" }, "pos.sell"), false);
    assert.equal(canAtEvent(door, { orgId: "org-2", eventId: "ev-1" }, "events.checkin"), false);
  });
  test("the organization role grants for every event of that business", () => {
    const manager = access([member({ permissions: ["events.manage"] })]);
    assert.equal(canAtEvent(manager, { orgId: "org-1", eventId: "any" }, "events.manage"), true);
    assert.equal(canAtEvent(manager, { orgId: "org-2", eventId: "any" }, "events.manage"), false);
  });
});

describe("what an organizer may do", () => {
  test("lists need events.manage; lifecycle events.publish; refunds refunds.create; owners may all", () => {
    assert.deepEqual(organizerRights(undefined), {
      list: false,
      attendees: false,
      sales: false,
      lifecycle: false,
      voidTicket: false,
      refunds: false,
    });
    const manager = organizerRights(member({ permissions: ["events.manage", "reports.view"] }));
    assert.equal(manager.list, true);
    assert.equal(manager.sales, true);
    assert.equal(manager.lifecycle, false);
    assert.equal(manager.refunds, false);
    assert.equal(organizerRights(member({ isOwner: true })).lifecycle, true);
    assert.equal(organizerRights(member({ permissions: ["reports.view"] })).list, false);
    assert.equal(organizerRights(member({ permissions: ["reports.view"] })).sales, true);
  });
});

describe("which date to work", () => {
  const T = Date.parse("2026-12-06T12:00:00Z");
  const d = (id: string, from: number, to: number) => ({
    id,
    startsAt: new Date(T + from * 3_600_000).toISOString(),
    endsAt: new Date(T + to * 3_600_000).toISOString(),
  });
  test("the one under way, else the next, else the last", () => {
    assert.equal(dateToWork([d("a", -5, -2), d("b", -1, 2), d("c", 20, 22)], T)?.id, "b");
    assert.equal(dateToWork([d("a", -5, -2), d("c", 20, 22), d("e", 40, 42)], T)?.id, "c");
    assert.equal(dateToWork([d("a", -9, -7), d("b", -5, -2)], T)?.id, "b");
    assert.equal(dateToWork([], T), undefined);
  });
});

describe("what the owner's tools show (clients, waitlist)", () => {
  test("clients need customers.view and the appointments capability; the owner holds every right", () => {
    assert.equal(canSeeClients(access([member({ permissions: ["customers.view"] })])), true);
    assert.equal(canSeeClients(access([member({ isOwner: true })])), true);
    assert.equal(canSeeClients(access([member({ permissions: ["calendar.view_all"] })])), false);
    assert.equal(
      canSeeClients(access([member({ isOwner: true, capabilities: ["EVENTS"] })])),
      false,
    );
    assert.equal(canSeeClients(access([])), false);
  });

  test("the waitlist needs the whole calendar (calendar.view_all)", () => {
    assert.equal(canSeeWaitlist(access([member({ permissions: ["calendar.view_all"] })])), true);
    assert.equal(canSeeWaitlist(access([member({ permissions: ["calendar.view_own"] })])), false);
    assert.equal(canSeeWaitlist(access([member({ isOwner: true })])), true);
  });

  test("offering a waiting person a time needs booking at the desk, in that business", () => {
    const desk = access([member({ permissions: ["calendar.view_all", "appointments.manage"] })]);
    assert.equal(canOfferFromWaitlist(desk, "org-1"), true);
    assert.equal(canOfferFromWaitlist(desk, "org-2"), false);
    const own = access([member({ permissions: ["appointments.manage_own"] })]);
    assert.equal(canOfferFromWaitlist(own, "org-1"), true);
    const viewer = access([member({ permissions: ["calendar.view_all"] })]);
    assert.equal(canOfferFromWaitlist(viewer, "org-1"), false);
    assert.equal(canOfferFromWaitlist(access([member({ isOwner: true })]), "org-1"), true);
  });

  test("reviews need reviews.respond; payouts need payouts.view; the owner has both", () => {
    const manager = access([member({ permissions: ["reviews.respond", "payouts.view"] })]);
    assert.equal(canSeeReviews(manager), true);
    assert.equal(canSeePayouts(manager), true);
    const cashier = access([member({ permissions: ["pos.sell", "calendar.view_all"] })]);
    assert.equal(canSeeReviews(cashier), false);
    assert.equal(canSeePayouts(cashier), false);
    const finance = access([member({ permissions: ["payouts.view"] })]);
    assert.equal(canSeeReviews(finance), false);
    assert.equal(canSeePayouts(finance), true);
    assert.equal(canSeeReviews(access([member({ isOwner: true })])), true);
    assert.equal(canSeePayouts(access([member({ isOwner: true })])), true);
    assert.equal(canSeeReviews(access([])), false);
  });

  test("an events-only organizer with reviews.respond has the reviews of its events", () => {
    const organizer = access([
      member({ orgId: "o1", capabilities: ["EVENTS"], permissions: ["reviews.respond"] }),
    ]);
    assert.equal(canSeeReviews(organizer), true);
    assert.deepEqual(
      reviewMemberships(
        access([
          member({ orgId: "o1", permissions: ["reviews.respond"] }),
          member({ orgId: "o2", permissions: ["pos.sell"] }),
          member({ orgId: "o3", isOwner: true, capabilities: ["EVENTS"] }),
        ]),
      ).map((m) => m.orgId),
      ["o1", "o3"],
    );
  });
});

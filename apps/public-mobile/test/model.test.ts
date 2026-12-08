import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  FRESH_MS,
  OLD_MS,
  OVER_AFTER_MS,
  canJoin,
  groupByDate,
  hasCode,
  isFresh,
  isLive,
  isTicketCode,
  passKind,
  passUntil,
  splitTickets,
  stepsOf,
  staleNotice,
  stateKey,
  type WalletEntry,
} from "../src/wallet/model.ts";
import { DAY, HOUR, NOW, qrText, ticket } from "./helpers.ts";

const entry = (extra: Parameters<typeof ticket>[0] = {}, startsIn = 2 * DAY, code = true) => {
  const t = ticket(extra, startsIn);
  const { qrSecret: _q, ...rest } = t;
  return { ticket: rest, ...(code ? { qrSecret: qrText() } : {}) } satisfies WalletEntry;
};

describe("the state of a ticket", () => {
  test("a good ticket is valid, a given-away one is away, anything else taken back is taken", () => {
    assert.equal(passKind(ticket(), NOW), "valid");
    assert.equal(
      passKind(ticket({ transferredAway: { at: new Date(NOW).toISOString() } }), NOW),
      "away",
    );
    for (const status of ["REFUNDED", "CANCELLED", "VOID"] as const)
      assert.equal(passKind(ticket({ status }), NOW), "taken");
    // Given away wins over the status: the code is the other person's now.
    assert.equal(
      passKind(
        ticket({ status: "VOID", transferredAway: { at: new Date(NOW).toISOString() } }),
        NOW,
      ),
      "away",
    );
  });

  test("a code is not shown once the event is over, but is for a date that started hours ago", () => {
    assert.equal(passKind(ticket({}, -6 * HOUR), NOW), "valid");
    assert.equal(passKind(ticket({}, -(OVER_AFTER_MS - HOUR)), NOW), "valid");
    assert.equal(passKind(ticket({}, -(OVER_AFTER_MS + HOUR)), NOW), "over");
  });

  test("a ticket that carries the end of its date keeps its code until then, whatever the date's length", () => {
    const longRun = (endsInMs: number) =>
      ticket({ endsAt: new Date(NOW + endsInMs).toISOString() }, -20 * DAY);
    // A date that started 20 days ago and ends in an hour is still a way in (past the old 14-day cutoff).
    assert.equal(passKind(longRun(HOUR), NOW), "valid");
    assert.equal(passKind(longRun(-HOUR), NOW), "over");
    // A short evening is over when it ends, not 14 days later.
    const evening = ticket({ endsAt: new Date(NOW - HOUR).toISOString() }, -4 * HOUR);
    assert.equal(passKind(evening, NOW), "over");
    assert.equal(passUntil(evening), NOW - HOUR);
    // It also stops being "upcoming" at its end, not half a day after its start.
    const today = entry({ endsAt: new Date(NOW + 6 * HOUR).toISOString() }, -2 * 12 * HOUR);
    assert.equal(isLive(today.ticket, NOW), true);
    const done = entry({ endsAt: new Date(NOW - 1000).toISOString() }, -2 * HOUR);
    assert.equal(isLive(done.ticket, NOW), false);
    // A copy saved before the answer had the end falls back to the old rules.
    assert.equal(passUntil(ticket({}, 0)), NOW + OVER_AFTER_MS);
    // Rubbish in the end is no end.
    assert.equal(passKind(ticket({ endsAt: "not a time" }, -6 * HOUR), NOW), "valid");
  });

  test("Join is offered for an online or hybrid event to the holder of a good ticket, until the date ends", () => {
    assert.equal(canJoin(ticket({ format: "ONLINE" }), NOW), true);
    assert.equal(canJoin(ticket({ format: "HYBRID" }), NOW), true);
    assert.equal(canJoin(ticket({ format: "IN_PERSON" }), NOW), false);
    assert.equal(canJoin(ticket({}), NOW), false, "no format: in person");
    assert.equal(canJoin(ticket({ format: "SOMETHING_NEW" }), NOW), false, "an unknown format");
    assert.equal(canJoin(ticket({ format: "ONLINE", status: "REFUNDED" }), NOW), false);
    assert.equal(
      canJoin(ticket({ format: "ONLINE", transferredAway: { at: "2026-12-03T00:00:00Z" } }), NOW),
      false,
    );
    assert.equal(
      canJoin(ticket({ format: "ONLINE", endsAt: new Date(NOW - 1).toISOString() }, -HOUR), NOW),
      false,
    );
  });

  test("tickets bought together can be stepped through in the order they were issued", () => {
    const order = "33333333-3333-4333-8333-333333333333";
    const make = (unit: number, adm: number, extra = {}) =>
      entry({ orderId: order, unitIndex: unit, admissionIndex: adm, ...extra });
    const a = make(1, 1);
    const b = make(1, 2);
    const c = make(2, 1);
    const entries = [c, a, b];
    assert.deepEqual(stepsOf(entries, a.ticket.id, NOW), {
      position: 1,
      total: 3,
      previous: null,
      next: b.ticket.id,
    });
    assert.deepEqual(stepsOf(entries, c.ticket.id, NOW), {
      position: 3,
      total: 3,
      previous: b.ticket.id,
      next: null,
    });
    // Another order, a ticket given away, and a taken-back one are not in the group.
    const other = entry({ orderId: "44444444-4444-4444-8444-444444444444" });
    const gone = make(3, 1, { status: "REFUNDED" });
    assert.equal(stepsOf([a, other], a.ticket.id, NOW), null, "alone");
    assert.deepEqual(stepsOf([...entries, other, gone], b.ticket.id, NOW)?.total, 3);
    assert.equal(stepsOf(entries, "99999999-9999-4999-8999-999999999999", NOW), null);
  });

  test("the QR text must be a BV1 text of 47 characters", () => {
    assert.equal(isTicketCode(qrText()), true);
    assert.equal(isTicketCode(`BV1.${"a".repeat(42)}`), false);
    assert.equal(isTicketCode(`BV2.${"a".repeat(43)}`), false);
    assert.equal(isTicketCode(undefined), false);
    assert.equal(isTicketCode("BV1.<script>alert(1)</script>aaaaaaaaaaaaaaaaaaaaaaaaaa"), false);
  });

  test("a code is drawn only for a valid ticket that has its text on the phone", () => {
    assert.equal(hasCode(entry(), NOW), true);
    assert.equal(hasCode(entry({}, 2 * DAY, false), NOW), false);
    assert.equal(hasCode(entry({ status: "REFUNDED" }), NOW), false);
    assert.equal(
      hasCode(entry({ transferredAway: { at: new Date(NOW).toISOString() } }), NOW),
      false,
    );
    assert.equal(hasCode(entry({}, -(OVER_AFTER_MS + HOUR)), NOW), false);
    assert.equal(hasCode({ ...entry(), qrSecret: "not a code" }, NOW), false);
  });

  test("the word for each state, in the order the person would think of it", () => {
    assert.equal(stateKey(ticket(), NOW), "events.ticket.status.VALID");
    assert.equal(stateKey(ticket({ used: true }), NOW), "events.ticket.status.used");
    assert.equal(
      stateKey(
        ticket({ transfer: { id: "x", to: "+251••••567", expiresAt: "2026-12-04T00:00:00Z" } }),
        NOW,
      ),
      "events.ticket.status.pending",
    );
    assert.equal(stateKey(ticket({ status: "CANCELLED" }), NOW), "events.ticket.status.CANCELLED");
    assert.equal(stateKey(ticket({ status: "VOID" }), NOW), "events.ticket.status.VOID");
    assert.equal(
      stateKey(ticket({ transferredAway: { at: "2026-12-03T00:00:00Z" } }), NOW),
      "events.ticket.status.away",
    );
    assert.equal(stateKey(ticket({}, -(OVER_AFTER_MS + HOUR)), NOW), "wallet.status.over");
  });
});

describe("upcoming and past", () => {
  test("upcoming until twelve hours after the start, soonest first; past latest first", () => {
    const soon = entry({}, 3 * HOUR);
    const later = entry({}, 5 * DAY);
    const started = entry({}, -2 * HOUR); // still upcoming: the grace period
    const gone = entry({}, -13 * HOUR);
    const voided = entry({ status: "REFUNDED" }, 3 * DAY); // never upcoming
    const away = entry({ transferredAway: { at: "2026-12-03T00:00:00Z" } }, 3 * DAY);
    const all = [later, gone, soon, voided, started, away];
    assert.deepEqual(
      splitTickets(all, false, NOW).map((e) => e.ticket.id),
      [started, soon, later].map((e) => e.ticket.id),
    );
    assert.deepEqual(
      splitTickets(all, true, NOW).map((e) => e.ticket.id),
      [voided, away, gone].map((e) => e.ticket.id),
    );
    assert.equal(isLive(started.ticket, NOW), true);
    assert.equal(isLive(gone.ticket, NOW), false);
  });

  test("tickets of one date sit together", () => {
    const a = entry();
    const b = entry();
    const other = entry();
    other.ticket.event = {
      ...other.ticket.event,
      occurrenceId: "33333333-3333-4333-8333-333333333333",
    };
    const groups = groupByDate([a, other, b]);
    assert.equal(groups.length, 2);
    assert.deepEqual(
      groups[0]!.map((e) => e.ticket.id),
      [a.ticket.id, b.ticket.id],
    );
  });
});

describe("how old saved data may be", () => {
  test("nothing to say after a refresh or when nothing is saved", () => {
    assert.equal(staleNotice({ refreshed: true, savedAt: NOW - 3 * DAY }, NOW), null);
    assert.equal(staleNotice({ refreshed: false, savedAt: null }, NOW), null);
  });

  test("saved data that could not be refreshed says so; after a day it says it may be out of date", () => {
    assert.equal(staleNotice({ refreshed: false, savedAt: NOW - HOUR }, NOW), "saved");
    assert.equal(staleNotice({ refreshed: false, savedAt: NOW - (OLD_MS - 1) }, NOW), "saved");
    assert.equal(staleNotice({ refreshed: false, savedAt: NOW - OLD_MS }, NOW), "old");
  });

  test("fresh means refreshed within five minutes", () => {
    assert.equal(isFresh(NOW - FRESH_MS + 1, NOW), true);
    assert.equal(isFresh(NOW - FRESH_MS, NOW), false);
    assert.equal(isFresh(null, NOW), false);
    assert.equal(isFresh(NOW + 1000, NOW), false); // a clock set back never counts as fresh
  });
});

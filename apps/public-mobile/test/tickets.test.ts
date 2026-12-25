import assert from "node:assert/strict";
import { describe, test } from "node:test";

import {
  amountToMinor,
  answersOf,
  capOf,
  checkoutHref,
  clampOfferSelection,
  clampSelection,
  decodeSelection,
  emptyForms,
  encodeSelection,
  firstSaleAt,
  formsComplete,
  holdClock,
  holderSlots,
  holdersOf,
  isOfferExpired,
  itemsOf,
  needsDetails,
  orderPhase,
  refusalKey,
  saleState,
  stepQuantity,
  type AskedQuestion,
  type TicketOption,
} from "../src/tickets/model.ts";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

const option = (extra: Partial<TicketOption> = {}): TicketOption => ({
  id: A,
  name: { en: "General" },
  description: {},
  pricing: "PAID",
  priceMinor: 50000,
  currency: "ETB",
  state: "ON_SALE",
  minPerOrder: 1,
  maxPerOrder: 10,
  admissionsPerUnit: 1,
  transferable: true,
  feeHandling: "PASS_TO_BUYER",
  requiresAttendeeDetails: false,
  unlocked: false,
  validity: "SINGLE_OCCURRENCE",
  ...extra,
});

describe("the ticket stepper", () => {
  test("the first tap goes to the type's minimum, the last tap back to nothing", () => {
    const pair = option({ minPerOrder: 2 });
    assert.equal(stepQuantity(pair, 0, "more", 10), 2);
    assert.equal(stepQuantity(pair, 2, "fewer", 10), 0);
    assert.equal(stepQuantity(pair, 3, "fewer", 10), 2);
  });

  test("stops at what is left, at the type's limit, and at the room of the order", () => {
    assert.equal(stepQuantity(option({ left: 2 }), 2, "more", 10), 2);
    assert.equal(stepQuantity(option({ maxPerOrder: 3 }), 3, "more", 10), 3);
    assert.equal(stepQuantity(option(), 1, "more", 0), 1);
    assert.equal(stepQuantity(option({ minPerOrder: 2 }), 0, "more", 1), 0);
    assert.equal(capOf(option({ left: 4, maxPerOrder: 10 })), 4);
  });

  test("a type that is not on sale cannot go up", () => {
    assert.equal(stepQuantity(option({ state: "SOLD_OUT" }), 0, "more", 10), 0);
    assert.equal(stepQuantity(option({ left: 0 }), 0, "more", 10), 0);
  });
});

describe("the selection", () => {
  test("travels in a route and back, and drops what is not an id and a count", () => {
    const text = encodeSelection({ [A]: 2, [B]: 1 });
    assert.deepEqual(decodeSelection(text), { [A]: 2, [B]: 1 });
    assert.deepEqual(decodeSelection(`bad:2,${A}:0,${B}:x,${A}:3`), { [A]: 3 });
    assert.deepEqual(decodeSelection(undefined), {});
  });

  test("the checkout route carries the items, the date and the access code", () => {
    const href = checkoutHref({
      organizer: "habesha",
      event: "jazz night",
      selection: { [A]: 2 },
      occurrenceId: B,
      accessCode: "VIP 1",
    });
    assert.equal(
      href,
      `/checkout/habesha/jazz%20night?items=${encodeURIComponent(`${A}:2`)}&occurrence=${B}&access=VIP%201`,
    );
  });

  test("from a waitlist offer carries the place on the waitlist", () => {
    const href = checkoutHref({
      organizer: "habesha",
      event: "jazz",
      selection: { [A]: 2 },
      occurrenceId: B,
      waitlistEntryId: B,
    });
    assert.equal(
      href,
      `/checkout/habesha/jazz?items=${encodeURIComponent(`${A}:2`)}&occurrence=${B}&entry=${B}`,
    );
  });

  test("from a waitlist offer is the offered type only, sold out or not, up to what it holds", () => {
    const options = [option({ state: "SOLD_OUT", left: 0 }), option({ id: B })];
    const offer = { id: "o", ticketTypeId: A, quantity: 2, expiresAt: "2026-12-25T10:00:00Z" };
    assert.deepEqual(clampOfferSelection({ [A]: 5, [B]: 1 }, options, offer), { [A]: 2 });
    assert.deepEqual(clampOfferSelection({ [A]: 1 }, options, offer), { [A]: 1 });
    // Nothing chosen: what the offer holds.
    assert.deepEqual(clampOfferSelection({}, options, offer), { [A]: 2 });
    // The type is not on the list (withdrawn): nothing.
    assert.deepEqual(clampOfferSelection({}, [option({ id: B })], offer), {});
    assert.equal(isOfferExpired({ code: "HOLD_EXPIRED", status: 409, message: "x" }), true);
    assert.equal(isOfferExpired({ code: "SOLD_OUT", status: 409, message: "x" }), false);
  });

  test("is clamped to what can be bought now", () => {
    const options = [option({ left: 2 }), option({ id: B, state: "SOLD_OUT" })];
    assert.deepEqual(clampSelection({ [A]: 5, [B]: 1 }, options), { [A]: 2 });
    assert.deepEqual(clampSelection({ [A]: 1 }, [option({ minPerOrder: 2 })]), {});
  });

  test("becomes the order's items, with what is given for a donation", () => {
    const options = [option(), option({ id: B, pricing: "DONATION" })];
    assert.deepEqual(itemsOf({ [A]: 2, [B]: 1 }, options, { [B]: 20000, [A]: 1 }), [
      { ticketTypeId: A, quantity: 2 },
      { ticketTypeId: B, quantity: 1, amountMinor: 20000 },
    ]);
  });

  test("an amount in birr becomes minor units", () => {
    assert.equal(amountToMinor("250"), 25000);
    assert.equal(amountToMinor("1,250.50"), 125050);
    assert.equal(amountToMinor("abc"), null);
    assert.equal(amountToMinor(""), null);
  });
});

describe("the sale state of an event", () => {
  test("follows the event's status first", () => {
    assert.equal(saleState("CANCELLED", [option()]), "cancelled");
    assert.equal(saleState("POSTPONED", [option()]), "postponed");
    assert.equal(saleState("COMPLETED", [option()]), "over");
    assert.equal(saleState("SALES_PAUSED", [option()]), "paused");
    assert.equal(saleState("DRAFT", [option()]), "closed");
  });

  test("a published event reads its ticket types", () => {
    assert.equal(saleState("PUBLISHED", null), "open");
    assert.equal(saleState("PUBLISHED", []), "closed");
    assert.equal(saleState("PUBLISHED", [option()]), "open");
    assert.equal(
      saleState("PUBLISHED", [option({ state: "SOLD_OUT" }), option({ id: B })]),
      "open",
    );
    assert.equal(saleState("PUBLISHED", [option({ state: "SOLD_OUT" })]), "soldOut");
    assert.equal(saleState("PUBLISHED", [option({ left: 0 })]), "soldOut");
    assert.equal(
      saleState("PUBLISHED", [option({ state: "NOT_YET" }), option({ id: B, state: "SOLD_OUT" })]),
      "notYet",
    );
    assert.equal(saleState("PUBLISHED", [option({ state: "ENDED" })]), "ended");
    assert.equal(saleState("PUBLISHED", [option({ state: "PAUSED" })]), "paused");
  });

  test("says when sales open: the earliest date of the types that wait", () => {
    const options = [
      option({ state: "NOT_YET", salesStartAt: "2026-12-14T07:00:00Z" }),
      option({ id: B, state: "NOT_YET", salesStartAt: "2026-12-10T07:00:00Z" }),
      option({ id: "x", state: "SOLD_OUT" }),
    ];
    assert.equal(firstSaleAt(options), "2026-12-10T07:00:00Z");
    assert.equal(firstSaleAt([option()]), undefined);
  });
});

describe("the checkout forms", () => {
  const named = option({ requiresAttendeeDetails: true });
  const orderQuestion: AskedQuestion = {
    id: "q1",
    label: { en: "Dietary needs" },
    scope: "ORDER",
    kind: "TEXT",
    required: true,
    choices: [],
  };
  const ticketQuestion: AskedQuestion = {
    id: "q2",
    label: { en: "T-shirt" },
    scope: "ATTENDEE",
    kind: "CHOICE",
    required: false,
    choices: [{ key: "m", label: { en: "M" } }],
  };

  test("asks for a name for each ticket of a type that needs one", () => {
    const slots = holderSlots({ [A]: 2, [B]: 3 }, [named, option({ id: B })]);
    assert.deepEqual(slots, [
      { ticketTypeId: A, unit: 1 },
      { ticketTypeId: A, unit: 2 },
    ]);
  });

  test("is complete when every name and every required answer is given", () => {
    const slots = holderSlots({ [A]: 2 }, [named]);
    const forms = emptyForms();
    assert.equal(formsComplete([orderQuestion], slots, forms), false);
    forms.names[`${A}:1`] = "Hana";
    forms.names[`${A}:2`] = " Meron ";
    assert.equal(formsComplete([ticketQuestion], slots, forms), true);
    assert.equal(formsComplete([orderQuestion, ticketQuestion], slots, forms), false);
    forms.answers.q1 = "None";
    assert.equal(formsComplete([orderQuestion, ticketQuestion], slots, forms), true);
  });

  test("builds the holders and the answers of the order", () => {
    const slots = holderSlots({ [A]: 2 }, [named]);
    const forms = emptyForms();
    forms.names[`${A}:1`] = "  Hana ";
    forms.answers.q1 = "None";
    forms.answers[`q2|${A}:2`] = "m";
    assert.deepEqual(holdersOf(slots, forms), [{ ticketTypeId: A, unit: 1, name: "Hana" }]);
    assert.deepEqual(answersOf([orderQuestion, ticketQuestion], slots, forms), [
      { questionId: "q1", text: "None" },
      { questionId: "q2", ticketTypeId: A, unit: 2, choiceKey: "m" },
    ]);
  });

  test("the details step only opens when there is something to ask", () => {
    assert.equal(needsDetails({ [A]: 1 }, [option()], [], []), false);
    assert.equal(needsDetails({ [A]: 1 }, [named], [], []), true);
    assert.equal(needsDetails({ [A]: 1 }, [option()], [orderQuestion], []), true);
    assert.equal(needsDetails({ [A]: 1 }, [option()], [ticketQuestion], []), false);
    assert.equal(needsDetails({ [A]: 1 }, [option({ pricing: "DONATION" })], [], []), true);
  });
});

describe("what a refusal is called", () => {
  const problem = (code: string, reason?: string) => ({
    type: "urn:x",
    title: "x",
    status: 409,
    code,
    ...(reason ? { reason } : {}),
  });
  test("maps the codes to translated sentences", () => {
    assert.equal(refusalKey(problem("SOLD_OUT")), "events.checkout.error.soldOut");
    assert.equal(refusalKey(problem("CONFLICT", "PRE_EVENT_SALES_CAP")), "events.checkout.paused");
    assert.equal(refusalKey(problem("VALIDATION_FAILED")), "events.checkout.quoteLimit");
    assert.equal(refusalKey(problem("PAYMENT_UNAVAILABLE")), "events.checkout.error.payment");
    assert.equal(refusalKey(problem("RATE_LIMITED")), "events.checkout.error.rate");
    assert.equal(refusalKey(null), "events.checkout.error.generic");
  });
});

describe("the order", () => {
  test("reads the phase from the status and the payment", () => {
    assert.equal(orderPhase({ status: "CONFIRMED" }), "confirmed");
    assert.equal(orderPhase({ status: "EXPIRED" }), "expired");
    assert.equal(orderPhase({ status: "CANCELLED" }), "cancelled");
    assert.equal(orderPhase({ status: "PENDING_PAYMENT" }), "pay");
    assert.equal(
      orderPhase({
        status: "PENDING_PAYMENT",
        payment: {
          state: "FAILED",
          dueNowMinor: 1,
          paidMinor: 0,
          atVenueMinor: 0,
          currency: "ETB",
        },
      }),
      "failed",
    );
  });

  test("shows the time left as minutes and seconds", () => {
    assert.equal(holdClock(14 * 60_000 + 32_000), "14:32");
    assert.equal(holdClock(-5), "0:00");
    assert.equal(holdClock(61_000), "1:01");
  });
});

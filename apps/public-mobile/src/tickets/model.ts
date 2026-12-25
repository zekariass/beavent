// Buying tickets: the pure rules behind the ticket selector, the event's sale state, the checkout forms and the order
// screen. No React, no storage and no network here, so all of it runs in unit tests (test/tickets.test.ts).
import { isProblem } from "@beavent/api-client";
import type { Schemas } from "@beavent/api-client";
import type { MessageKey } from "@beavent/i18n";
import { minorFromInput } from "@beavent/money";

export type TicketOption = Schemas["TicketOption"];
export type TicketOptions = Schemas["TicketOptions"];
export type AskedQuestion = Schemas["AskedQuestion"];
export type ExtraOffer = Schemas["ExtraOffer"];
export type EventQuote = Schemas["EventQuote"];
export type EventOrder = Schemas["EventOrder"];
export type CheckoutItem = Schemas["CheckoutItem"];
export type EventStatus = Schemas["EventStatus"];

/** How many of each ticket type the person wants, by ticket type id. Types at 0 are absent. */
export type Selection = Record<string, number>;

/** Whether a ticket type can be bought right now. */
export const sellable = (o: TicketOption): boolean =>
  o.state === "ON_SALE" && (o.left === undefined || o.left > 0);

/** The most of one type an order can take: its own limit and what is left. */
export const capOf = (o: TicketOption): number =>
  Math.max(0, Math.min(o.maxPerOrder, o.left ?? Number.POSITIVE_INFINITY));

/** The fewest of one type an order can take (a type may need two or more together). */
export const minOf = (o: TicketOption): number => Math.max(1, o.minPerOrder);

export const selectedCount = (selection: Selection): number =>
  Object.values(selection).reduce((sum, n) => sum + n, 0);

/**
 * What a tap on "more" or "fewer" does to the quantity of one type. From 0 the first tap goes to the type's minimum;
 * from the minimum "fewer" goes back to 0. `room` is how many more tickets the whole order may still take (the event's
 * limit for one order); more is refused when the type is at its cap or the order is full.
 */
export function stepQuantity(
  option: TicketOption,
  current: number,
  direction: "more" | "fewer",
  room: number,
): number {
  const min = minOf(option);
  if (direction === "fewer") return current <= min ? 0 : current - 1;
  if (!sellable(option)) return current;
  const next = current === 0 ? min : current + 1;
  if (next > capOf(option) || next - current > room) return current;
  return next;
}

/** The selection with sold-out or withdrawn types, and quantities over what is possible, taken out. */
export function clampSelection(selection: Selection, options: TicketOption[]): Selection {
  const out: Selection = {};
  for (const o of options) {
    const wanted = selection[o.id] ?? 0;
    if (wanted <= 0 || !sellable(o)) continue;
    const cap = capOf(o);
    const n = Math.min(wanted, cap);
    if (n >= minOf(o)) out[o.id] = n;
  }
  return out;
}

/** What a waitlist offer holds for the person: tickets of one type, so many, until a time. */
export interface HeldOffer {
  id: string;
  ticketTypeId: string;
  quantity: number;
  expiresAt: string;
}

/**
 * The selection when buying from a waitlist offer: only the offered type, at most what the offer holds (at least one).
 * The type shows as sold out to everyone else, so the usual rules of `clampSelection` do not apply to it.
 */
export function clampOfferSelection(
  selection: Selection,
  options: TicketOption[],
  offer: HeldOffer,
): Selection {
  if (!options.some((o) => o.id === offer.ticketTypeId)) return {};
  const wanted = selection[offer.ticketTypeId] ?? offer.quantity;
  const n = Math.min(Math.max(wanted, 1), offer.quantity);
  return n > 0 ? { [offer.ticketTypeId]: n } : {};
}

/** The order's items. A donation or pay-what-you-want type sends what the person gives for each ticket. */
export function itemsOf(
  selection: Selection,
  options: TicketOption[],
  amountsMinor: Record<string, number> = {},
): CheckoutItem[] {
  return options.flatMap((o) => {
    const quantity = selection[o.id] ?? 0;
    if (quantity <= 0) return [];
    const amount = amountsMinor[o.id];
    return [
      {
        ticketTypeId: o.id,
        quantity,
        ...((o.pricing === "DONATION" || o.pricing === "PAY_WHAT_YOU_WANT") && amount !== undefined
          ? { amountMinor: amount }
          : {}),
      },
    ];
  });
}

const UUID = /^[0-9a-fA-F-]{36}$/;

/** The selection as it travels in a route: `typeId:quantity,typeId:quantity`. */
export const encodeSelection = (selection: Selection): string =>
  Object.entries(selection)
    .filter(([, n]) => n > 0)
    .map(([id, n]) => `${id}:${n}`)
    .join(",");

/** The selection from a route; anything that is not an id and a whole number from 1 to 500 is dropped. */
export function decodeSelection(text: string | undefined): Selection {
  const out: Selection = {};
  for (const part of (text ?? "").split(",")) {
    const [id, n] = part.split(":");
    const count = Number(n);
    if (id && UUID.test(id) && Number.isInteger(count) && count >= 1 && count <= 500)
      out[id] = count;
  }
  return out;
}

export interface CheckoutLink {
  organizer: string;
  event: string;
  selection: Selection;
  occurrenceId?: string | undefined;
  /** An access code the buyer typed; sent again at checkout so hidden types stay unlocked. */
  accessCode?: string | undefined;
  /** The person's place on the waitlist whose offer holds the tickets: the checkout buys them from the offer. */
  waitlistEntryId?: string | undefined;
}

/** The route of the ticket checkout for a selection (the event page links here from its sticky bar). */
export function checkoutHref(link: CheckoutLink): string {
  const query = [
    `items=${encodeURIComponent(encodeSelection(link.selection))}`,
    link.occurrenceId ? `occurrence=${encodeURIComponent(link.occurrenceId)}` : null,
    link.accessCode ? `access=${encodeURIComponent(link.accessCode)}` : null,
    link.waitlistEntryId ? `entry=${encodeURIComponent(link.waitlistEntryId)}` : null,
  ]
    .filter(Boolean)
    .join("&");
  return `/checkout/${encodeURIComponent(link.organizer)}/${encodeURIComponent(link.event)}?${query}`;
}

// --- the event's sale state ---------------------------------------------------------------------------------------------------

/** What the event page says about buying: the frames EV1 to EV4 of the design, plus the plain "buy now". */
export type SaleState =
  | "open"
  | "soldOut"
  | "notYet"
  | "ended"
  | "paused"
  | "postponed"
  | "cancelled"
  | "over"
  | "closed";

/**
 * The sale state from the event's status and its ticket types for the date. `options` is `null` before they loaded:
 * then a published event is `open` so the page does not flash a banner.
 */
export function saleState(status: EventStatus, options: TicketOption[] | null): SaleState {
  switch (status) {
    case "CANCELLED":
      return "cancelled";
    case "POSTPONED":
      return "postponed";
    case "COMPLETED":
    case "ARCHIVED":
      return "over";
    case "SALES_PAUSED":
      return "paused";
    case "SCHEDULED":
      return "notYet";
    case "PUBLISHED":
      break;
    default:
      return "closed";
  }
  if (options === null) return "open";
  if (options.length === 0) return "closed";
  if (options.some(sellable)) return "open";
  if (options.some((o) => o.state === "NOT_YET")) return "notYet";
  if (options.every((o) => o.state === "SOLD_OUT" || o.left === 0)) return "soldOut";
  if (options.some((o) => o.state === "SOLD_OUT")) return "soldOut";
  if (options.every((o) => o.state === "ENDED")) return "ended";
  return "paused";
}

/** When the first ticket type goes on sale, for "Tickets go on sale on …"; absent when no date is known. */
export function firstSaleAt(options: TicketOption[]): string | undefined {
  const dates = options
    .filter((o) => o.state === "NOT_YET" && o.salesStartAt)
    .map((o) => o.salesStartAt as string)
    .sort();
  return dates[0];
}

// --- checkout forms: names, answers, add-ons ------------------------------------------------------------------------------------

/** One ticket whose holder's name the buyer gives. */
export interface HolderSlot {
  ticketTypeId: string;
  unit: number;
}

export const holderKey = (slot: HolderSlot): string => `${slot.ticketTypeId}:${slot.unit}`;

/** Every ticket of a type that asks for the holder's name, in the order of the list. */
export function holderSlots(selection: Selection, options: TicketOption[]): HolderSlot[] {
  return options.flatMap((o) =>
    o.requiresAttendeeDetails
      ? Array.from({ length: selection[o.id] ?? 0 }, (_, i) => ({
          ticketTypeId: o.id,
          unit: i + 1,
        }))
      : [],
  );
}

/** The key of an answer: a question of the order, or a question of one ticket. */
export const answerKey = (questionId: string, slot?: HolderSlot): string =>
  slot ? `${questionId}|${holderKey(slot)}` : questionId;

export interface Forms {
  /** Names by `holderKey`. */
  names: Record<string, string>;
  /** Text typed, or the `key` of the choice picked, by `answerKey`. */
  answers: Record<string, string>;
  /** Add-ons by id. */
  extras: Record<string, number>;
}

export const emptyForms = (): Forms => ({ names: {}, answers: {}, extras: {} });

/** The ticket questions are asked for each ticket of a type that needs names, the order's once. */
export function questionSlots(
  question: AskedQuestion,
  slots: HolderSlot[],
): (HolderSlot | undefined)[] {
  return question.scope === "ATTENDEE" ? slots : [undefined];
}

/** The names the order carries (only filled-in ones). */
export function holdersOf(slots: HolderSlot[], forms: Forms) {
  return slots.flatMap((s) => {
    const name = forms.names[holderKey(s)]?.trim();
    return name ? [{ ticketTypeId: s.ticketTypeId, unit: s.unit, name }] : [];
  });
}

/** The answers the order carries (only filled-in ones). */
export function answersOf(questions: AskedQuestion[], slots: HolderSlot[], forms: Forms) {
  return questions.flatMap((q) =>
    questionSlots(q, slots).flatMap((slot) => {
      const value = forms.answers[answerKey(q.id, slot)]?.trim();
      if (!value) return [];
      return [
        {
          questionId: q.id,
          ...(slot ? { ticketTypeId: slot.ticketTypeId, unit: slot.unit } : {}),
          ...(q.kind === "CHOICE" ? { choiceKey: value } : { text: value }),
        },
      ];
    }),
  );
}

/** Whether every name and every required answer is given. */
export function formsComplete(
  questions: AskedQuestion[],
  slots: HolderSlot[],
  forms: Forms,
): boolean {
  if (slots.some((s) => !forms.names[holderKey(s)]?.trim())) return false;
  return questions.every(
    (q) =>
      !q.required ||
      questionSlots(q, slots).every((slot) => !!forms.answers[answerKey(q.id, slot)]?.trim()),
  );
}

/** The add-ons the order carries. */
export const extrasOf = (forms: Forms) =>
  Object.entries(forms.extras)
    .filter(([, n]) => n > 0)
    .map(([extraId, quantity]) => ({ extraId, quantity }));

/** Whether anything needs the buyer's input before the review: names, questions, add-ons, an amount to give. */
export function needsDetails(
  selection: Selection,
  options: TicketOption[],
  questions: AskedQuestion[],
  extras: ExtraOffer[],
): boolean {
  const asked = options.some(
    (o) =>
      (selection[o.id] ?? 0) > 0 &&
      (o.requiresAttendeeDetails || o.pricing === "DONATION" || o.pricing === "PAY_WHAT_YOU_WANT"),
  );
  return (
    asked || questions.some((q) => q.scope === "ORDER") || extras.some((x) => x.state === "ON_SALE")
  );
}

/** What a person typed as an amount to minor units of the currency, exactly; `null` when it is not an amount. */
export function amountToMinor(text: string, currency = "ETB"): number | null {
  return minorFromInput(text, currency);
}

// --- what a refusal is called ---------------------------------------------------------------------------------------------------

/** The message for a refused price or order: a translated sentence, never the server's text. */
export function refusalKey(problem: unknown): MessageKey {
  if (!isProblem(problem)) return "events.checkout.error.generic";
  if (problem.code === "CONFLICT" && problem.reason === "PRE_EVENT_SALES_CAP")
    return "events.checkout.paused";
  switch (problem.code) {
    case "SOLD_OUT":
      return "events.checkout.error.soldOut";
    case "VALIDATION_FAILED":
    case "CONFLICT":
      return "events.checkout.quoteLimit";
    case "PAYMENT_UNAVAILABLE":
      return "events.checkout.error.payment";
    case "RATE_LIMITED":
      return "events.checkout.error.rate";
    default:
      return "events.checkout.error.generic";
  }
}

/** The tickets went to someone else while the person was choosing: the screen shows the "just taken" state (ST8). */
export const isSoldOut = (problem: unknown): boolean =>
  isProblem(problem) && problem.code === "SOLD_OUT";

/** The waitlist offer the order was to buy from ran out (its tickets went to the next person). */
export const isOfferExpired = (problem: unknown): boolean =>
  isProblem(problem) && problem.code === "HOLD_EXPIRED";

// --- the order ----------------------------------------------------------------------------------------------------------------

/** Where an order stands, for the order screen (and the frames B11 and ST7). */
export type OrderPhase = "confirmed" | "pay" | "failed" | "expired" | "cancelled";

export function orderPhase(order: Pick<EventOrder, "status" | "payment">): OrderPhase {
  switch (order.status) {
    case "CONFIRMED":
    case "COMPLETED":
      return "confirmed";
    case "EXPIRED":
      return "expired";
    case "CANCELLED":
      return "cancelled";
    default:
      if (order.payment?.state === "FAILED") return "failed";
      if (order.payment?.state === "EXPIRED") return "expired";
      return "pay";
  }
}

/** "14:32" for the time left of the reservation; 0:00 when it ran out. */
export function holdClock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** The order's money lines without the tickets themselves: add-ons, the buyer's fee, a discount. */
export function feeLines(order: Pick<EventOrder, "lines">) {
  return order.lines.filter((l) => l.type !== "TICKET");
}

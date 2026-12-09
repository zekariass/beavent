// The pure rules of the public event page (E-05): which events ask for ticket types, which orders count as "yours",
// when reviews are shown, what the map link is. No React and no network, so it runs in unit tests (test/event-page.test.ts).
import type { Schemas } from "@beavent/api-client";

import type { EventStatus } from "./model.ts";

type OrderSummary = Schemas["EventOrderSummary"];
type SavedList = Pick<Schemas["SavedList"], "events">;
type Place = Pick<Schemas["PublicEventPlace"], "latitude" | "longitude">;

/**
 * Statuses of an event for which the page asks the ticket types. A cancelled, postponed or finished event is not sold,
 * so the page does not ask (and has no ticket list to show).
 */
const ASKS_TICKETS: readonly EventStatus[] = ["PUBLISHED", "SALES_PAUSED", "SCHEDULED"];

export const asksTickets = (status: EventStatus): boolean => ASKS_TICKETS.includes(status);

/** Orders in these states hold tickets that work (or worked, for a cancelled event). */
const HOLDING = ["CONFIRMED", "COMPLETED"];
/** What a cancelled event did to a paid order: the order was cancelled with it, and the money is on its way back. */
const CANCELLED_WITH_EVENT = [...HOLDING, "CANCELLED"];

/**
 * The person's orders for one event, newest first as the API sends them. `valid` are orders whose tickets work (what a
 * postponed event asks about); `affected` also include orders cancelled with the event (what a cancelled event tells
 * about the refund). Orders still waiting for payment, expired or drafts never count.
 */
export function ordersForEvent(
  orders: readonly OrderSummary[],
  eventId: string,
  which: "valid" | "affected",
): OrderSummary[] {
  const states = which === "valid" ? HOLDING : CANCELLED_WITH_EVENT;
  return orders.filter((o) => o.event?.eventId === eventId && states.includes(o.status));
}

/** Reviews are shown once the event is over, and before that as soon as it has one (an empty list before is noise). */
export function showReviews(status: EventStatus, ratingCount: number | undefined): boolean {
  return status === "COMPLETED" || status === "ARCHIVED" || (ratingCount ?? 0) > 0;
}

/** The ids of the events the person saved, for the heart (the same list the Saved tab reads). */
export const savedEventIds = (list: SavedList): Set<string> =>
  new Set((list.events ?? []).map((x) => x.event.eventId).filter((id): id is string => !!id));

/** Where "See on the map" goes (OpenStreetMap, which phones hand to their maps app), or `null` without a pin. */
export const mapUrl = (place: Place | undefined): string | null =>
  place?.latitude !== undefined && place.longitude !== undefined
    ? `https://www.openstreetmap.org/?mlat=${place.latitude}&mlon=${place.longitude}#map=17/${place.latitude}/${place.longitude}`
    : null;

/** A description as paragraphs: blank lines separate them. */
export const paragraphsOf = (text: string | undefined): string[] =>
  (text ?? "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

/** How many dates the page lists before "and N more". */
export const MAX_DATES = 12;

/** The dates to list and how many more there are. */
export function datesToList<T>(
  occurrences: readonly T[],
  occurrenceCount: number,
): { shown: T[]; more: number } {
  const shown = occurrences.slice(0, MAX_DATES);
  return { shown, more: Math.max(0, occurrenceCount - shown.length) };
}

// Dates, times and places of a ticket for display. Dates go through @beavent/calendar in the event's own time zone, so a
// phone abroad still shows when the doors open where the event is.
import {
  formatDualDate,
  formatDualTime,
  type DisplayPreferences,
  type DualText,
} from "@beavent/calendar";

import type { Place, Ticket } from "./model.ts";

type EventTime = Pick<Ticket["event"], "startsAt" | "timezone">;

/** The day and the time of an event in the person's calendar and clock, each with the other convention beside it. */
export function eventWhen(
  event: EventTime,
  display: DisplayPreferences,
): { date: DualText; time: DualText } {
  const prefs = { ...display, timeZone: event.timezone };
  return {
    date: formatDualDate(event.startsAt, prefs, { weekday: true }),
    time: formatDualTime(event.startsAt, prefs),
  };
}

/** One line for a list: "Sat, December 5 · 1:00 PM (7:00 in the morning)". */
export function eventWhenLine(event: EventTime, display: DisplayPreferences): string {
  const { date, time } = eventWhen(event, display);
  return `${date.primary} · ${time.primary} (${time.secondary})`;
}

/** A row's date and time in both calendars and clocks (DD7): "Sat, Dec 5 · 1:00 PM" over "ታኅሣሥ 26 · ጠዋት 7:00". */
export function eventWhenLines(event: EventTime, display: DisplayPreferences): DualText {
  const { date, time } = eventWhen(event, display);
  return {
    primary: `${date.primary} · ${time.primary}`,
    secondary: `${date.secondary} · ${time.secondary}`,
  };
}

/**
 * What the share sheet gets from a ticket pass: the event, when it is and where to read about it. Never the QR text or the
 * ticket code: anybody who receives the message could use them at the door.
 */
export function shareMessage(
  heading: string,
  event: EventTime,
  display: DisplayPreferences,
  link: string,
): string {
  return `${heading}\n${eventWhenLine(event, display)}\n${link}`;
}

/** "December 5, 2026, 1:00 PM": when something happened, in the person's own zone (last updated, offer runs out). */
export function momentText(instant: number | string, display: DisplayPreferences): string {
  return `${formatDualDate(instant, display).primary}, ${formatDualTime(instant, display).primary}`;
}

/** The place as a name and, under it, the landmark first and then the address and area. */
export function placeText(place: Place, language: string): { name: string; details: string } {
  const area = place.area?.[language] ?? place.area?.en ?? Object.values(place.area ?? {})[0];
  return {
    name: place.name,
    details: [place.landmark, place.addressLine, area || place.city].filter(Boolean).join(" · "),
  };
}

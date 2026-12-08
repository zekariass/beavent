// What the pass offers besides the code: a calendar entry, directions and the link of an online event. Pure functions that
// build the addresses the phone opens (no React, no `Linking`), so they run in unit tests. No dependency is needed: the
// calendar is the web template of Google Calendar (which also opens its app), the maps are the platform's own address
// formats, and the join link is checked here before the app opens it.
import type { Place, Ticket } from "./model.ts";

/** `20261205T100000Z`: the compact UTC form calendar addresses use. */
export function compactUtc(instant: string | number): string {
  return new Date(instant)
    .toISOString()
    .replace(/[-:]/g, "")
    .replace(/\.\d{3}/, "");
}

/** The place as one line for a calendar entry or a map search: the name, the landmark first, then address and city. */
export function placeLine(place: Place | null | undefined): string {
  if (!place) return "";
  return [place.name, place.landmark, place.addressLine, place.city].filter(Boolean).join(", ");
}

export interface CalendarEntry {
  title: string;
  startsAt: string;
  endsAt: string;
  place?: Place | null;
  /** A line or two for the entry (the kind of ticket and its code; never the QR text). */
  details?: string;
}

/** A Google Calendar "new event" address, filled in. Times are UTC, so the entry lands right in any calendar zone. */
export function calendarUrl(entry: CalendarEntry): string {
  const query = new URLSearchParams({
    action: "TEMPLATE",
    text: entry.title,
    dates: `${compactUtc(entry.startsAt)}/${compactUtc(entry.endsAt)}`,
  });
  const where = placeLine(entry.place);
  if (where) query.set("location", where);
  if (entry.details) query.set("details", entry.details);
  return `https://calendar.google.com/calendar/render?${query.toString()}`;
}

/** Where the date ends for a calendar entry: the ticket's end, or (a saved copy without it) three hours after the start. */
export function entryEnd(ticket: Pick<Ticket, "endsAt" | "event">): string {
  return ticket.endsAt ?? new Date(Date.parse(ticket.event.startsAt) + 3 * 3_600_000).toISOString();
}

export type MapsPlatform = "ios" | "android" | "other";

const hasCoordinates = (place: Place): place is Place & { latitude: number; longitude: number } =>
  typeof place.latitude === "number" &&
  typeof place.longitude === "number" &&
  Math.abs(place.latitude) <= 90 &&
  Math.abs(place.longitude) <= 180;

/**
 * The address that opens the platform's maps app with the venue: Apple Maps on iOS, a `geo:` address on Android (any maps
 * app takes it), the Google Maps directions address elsewhere. With coordinates the pin is exact; without them the map
 * searches the venue's name and landmark. `null` when there is nothing to look for.
 */
export function directionsUrl(
  place: Place | null | undefined,
  platform: MapsPlatform,
): string | null {
  if (!place) return null;
  if (hasCoordinates(place)) {
    const at = `${place.latitude},${place.longitude}`;
    if (platform === "ios")
      return `https://maps.apple.com/?${new URLSearchParams({ daddr: at, q: place.name }).toString()}`;
    if (platform === "android") return `geo:0,0?q=${at}(${encodeURIComponent(place.name)})`;
    return `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", destination: at }).toString()}`;
  }
  const label = placeLine(place);
  if (!label) return null;
  if (platform === "ios")
    return `https://maps.apple.com/?${new URLSearchParams({ q: label }).toString()}`;
  if (platform === "android") return `geo:0,0?q=${encodeURIComponent(label)}`;
  return `https://www.google.com/maps/search/?${new URLSearchParams({ api: "1", query: label }).toString()}`;
}

/** The join link of an online event, only when it is a plain web address: the app never opens another kind of link. */
export function safeJoinUrl(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const parsed = new URL(url.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.toString() : null;
  } catch {
    return null;
  }
}

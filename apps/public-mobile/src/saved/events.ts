// How the Saved tab orders the events a person saved: what is still to come first (soonest first), what is over in a
// "Past" group at the end (most recent first). Pure, so it is tested without a phone.
import type { SearchItem } from "@beavent/venue";

export interface SavedEventLike {
  savedAt: string;
  event: Pick<SearchItem, "nextStartsAt" | "lastEndsAt">;
}

const ms = (instant: string | undefined): number | null => {
  if (!instant) return null;
  const value = Date.parse(instant);
  return Number.isNaN(value) ? null : value;
};

/** When the event is over: its last date's end, else its start. `null` when the answer carries neither. */
export const eventEndMs = (event: SavedEventLike["event"]): number | null =>
  ms(event.lastEndsAt) ?? ms(event.nextStartsAt);

/** An event with a known end that has gone by. An event with no dates at all is not called past. */
export function isPastEvent(event: SavedEventLike["event"], now: number): boolean {
  const end = eventEndMs(event);
  return end !== null && end < now;
}

/** Upcoming by next date (dateless ones last, newest save first among equals); past by end, most recent first. */
export function splitSavedEvents<T extends SavedEventLike>(
  entries: readonly T[],
  now: number,
): { upcoming: T[]; past: T[] } {
  const upcoming: T[] = [];
  const past: T[] = [];
  for (const entry of entries) (isPastEvent(entry.event, now) ? past : upcoming).push(entry);
  const savedAt = (e: T) => ms(e.savedAt) ?? 0;
  upcoming.sort((a, b) => {
    const x = ms(a.event.nextStartsAt) ?? ms(a.event.lastEndsAt);
    const y = ms(b.event.nextStartsAt) ?? ms(b.event.lastEndsAt);
    if (x !== y) return x === null ? 1 : y === null ? -1 : x - y;
    return savedAt(b) - savedAt(a);
  });
  past.sort((a, b) => (eventEndMs(b.event) ?? 0) - (eventEndMs(a.event) ?? 0));
  return { upcoming, past };
}

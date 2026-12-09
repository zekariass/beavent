/**
 * Class dates on the business calendar (plan 6.7), worked out from the calendar answer: which dates fall on a local day,
 * how they interleave with the day's visits, and the two facts a row shows that need a rule (places, state). Pure, so
 * the rules are testable without a screen.
 */

/** The parts of a class date this module reads (`CalendarClass`). */
export interface ClassView {
  occurrenceId: string;
  start: string;
  end: string;
  eventStatus: string;
  /** This date's own state (`SCHEDULED`, `POSTPONED`, `CANCELLED`, `COMPLETED`, an open text); older servers do not send it. */
  state?: string;
  capacity?: number | null;
  placesLeft?: number | null;
}

/** The parts of a visit this module reads (`CalendarAppointment`). */
export interface TimedView {
  id: string;
  start: string;
}

export type DayEntry<V extends TimedView, C extends ClassView> =
  | { kind: "visit"; id: string; start: string; visit: V }
  | { kind: "class"; id: string; start: string; cls: C };

/**
 * The visits and class dates that start on the local `date`, in one list by start time (at the same minute a visit comes
 * before a class, then by id, so the order never flickers between two refreshes). A class date with no start on that day
 * is left out, like a visit.
 */
export function entriesOfDay<V extends TimedView, C extends ClassView>(
  visits: readonly V[],
  classes: readonly C[] | undefined,
  date: string,
  zone: string,
  localDateOf: (instant: string, zone: string) => string,
): DayEntry<V, C>[] {
  const entries: DayEntry<V, C>[] = [
    ...visits
      .filter((v) => localDateOf(v.start, zone) === date)
      .map((visit): DayEntry<V, C> => ({ kind: "visit", id: visit.id, start: visit.start, visit })),
    ...(classes ?? [])
      .filter((c) => localDateOf(c.start, zone) === date)
      .map((cls): DayEntry<V, C> => ({
        kind: "class",
        id: cls.occurrenceId,
        start: cls.start,
        cls,
      })),
  ];
  const order = (e: DayEntry<V, C>) => (e.kind === "visit" ? 0 : 1);
  return entries.sort(
    (a, b) =>
      Date.parse(a.start) - Date.parse(b.start) || order(a) - order(b) || a.id.localeCompare(b.id),
  );
}

/** "6 of 12 places left": the places a buyer can still take and the places of the date; null when the date has no inventory yet. */
export function placesOf(cls: Pick<ClassView, "capacity" | "placesLeft">): {
  left: number;
  capacity: number;
} | null {
  if (cls.capacity === null || cls.capacity === undefined) return null;
  const left = cls.placesLeft ?? cls.capacity;
  return { left: Math.min(Math.max(left, 0), cls.capacity), capacity: cls.capacity };
}

/** The class event's states that are worth saying on a row. A published or finished class needs no word. */
const STATES = ["DRAFT", "SALES_PAUSED", "POSTPONED", "CANCELLED"] as const;
export type ClassState = (typeof STATES)[number];

/**
 * The state to name on a row (both are open texts: an unknown one is not named), or null for a normal date. The date's own
 * state wins, since one cancelled or postponed date of a series says more than the event's status; the event's status
 * (draft, sales paused, or all of it cancelled) is the fallback, and what older servers send.
 */
export function stateOf(cls: Pick<ClassView, "eventStatus" | "state">): ClassState | null {
  if (cls.state === "CANCELLED" || cls.state === "POSTPONED") return cls.state;
  return (STATES as readonly string[]).includes(cls.eventStatus)
    ? (cls.eventStatus as ClassState)
    : null;
}

/** A cancelled or postponed date takes no places: its row shows the state and no count. */
export const takesPlaces = (cls: Pick<ClassView, "eventStatus" | "state">): boolean => {
  const state = stateOf(cls);
  return state !== "CANCELLED" && state !== "POSTPONED";
};

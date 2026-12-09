/**
 * What the Today and Calendar screens work out from a location's visits (BZ1, BZ2). Pure: the visits of the calendar
 * answer and the clock go in, the groups and counts come out, so the rules are testable without a screen.
 */

/** The parts of a visit this module reads. */
export interface VisitView {
  id: string;
  status:
    | "PENDING_PAYMENT"
    | "REQUESTED"
    | "CONFIRMED"
    | "ARRIVED"
    | "IN_PROGRESS"
    | "COMPLETED"
    | "NO_SHOW";
  start: string;
  end: string;
}

/** A visit that still needs the team: not finished, not a no-show, not waiting for a deposit. */
const OPEN = new Set(["REQUESTED", "CONFIRMED", "ARRIVED", "IN_PROGRESS"]);

export const isOpen = (visit: Pick<VisitView, "status">): boolean => OPEN.has(visit.status);

export interface DayGroups<V extends VisitView> {
  /** The visit to serve next: one under way, else the first that has not ended yet. */
  next: V | null;
  /** The open visits after `next`, in time order. */
  later: V[];
  /** Everything that is over (completed, no-show) or ended without being closed, in time order. */
  earlier: V[];
}

/**
 * Splits a day's visits (any order) into the next one, the ones after it and the ones that are over. A visit under
 * way (arrived, in progress) is the next one even when its slot started earlier; otherwise it is the open visit with
 * the earliest start that has not ended at `now`.
 */
export function groupDay<V extends VisitView>(visits: readonly V[], now: number): DayGroups<V> {
  const sorted = [...visits].sort((a, b) => a.start.localeCompare(b.start));
  const upcoming = sorted.filter((v) => isOpen(v) && Date.parse(v.end) > now);
  const underWay = upcoming.find((v) => v.status === "ARRIVED" || v.status === "IN_PROGRESS");
  const next = underWay ?? upcoming[0] ?? null;
  return {
    next,
    later: upcoming.filter((v) => v !== next),
    earlier: sorted.filter((v) => !upcoming.includes(v)),
  };
}

/** The counts under the day's title. */
export function summarise(visits: readonly VisitView[], now: number) {
  return {
    visits: visits.filter((v) => v.status !== "PENDING_PAYMENT").length,
    stillToCome: visits.filter((v) => isOpen(v) && Date.parse(v.end) > now).length,
    waiting: visits.filter((v) => v.status === "REQUESTED").length,
  };
}

/** Whole minutes from `now` to `start`, never below zero (a visit that has begun is 0). */
export const minutesUntil = (start: string, now: number): number =>
  Math.max(0, Math.round((Date.parse(start) - now) / 60_000));

/** The seven local dates centred on `date`, as the day strip of the calendar shows them. */
export function stripDays(date: string, addDays: (d: string, n: number) => string): string[] {
  return [-3, -2, -1, 0, 1, 2, 3].map((n) => addDays(date, n));
}

/** The Monday on or before a local date (ISO weeks), for the week view. */
export function mondayOf(date: string, addDays: (d: string, n: number) => string): string {
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const weekday = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0 = Sunday
  return addDays(date, -((weekday + 6) % 7));
}

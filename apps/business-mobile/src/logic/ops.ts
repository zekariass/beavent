import { localToInstant } from "@beavent/venue";

/** What the organizer typed to move a date, in the event's own time zone (Gregorian numbers: `2026-12-24`, `18:30`). */
export interface PostponeFields {
  startDate: string;
  startTime: string;
  /** Empty = the same day as it starts. */
  endDate: string;
  endTime: string;
  /** Doors open (optional), on the start day. */
  doorsTime: string;
  /** Days holders may ask for their money back: empty = the default, 0 for none. */
  refundWindowDays: string;
  reason: string;
}

export type PostponeProblem = "start" | "end" | "doors" | "window" | "past";

export type PostponeParse =
  | {
      ok: true;
      body: {
        startsAt: string;
        endsAt: string;
        doorsOpenAt?: string;
        refundWindowDays?: number;
        reason?: string;
      };
    }
  | { ok: false; problem: PostponeProblem };

const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Turns the typed fields into the request: both times are instants (typed in `zone`), the end is after the start, the new
 * start is still to come, doors open at or before the start, and the refund window is a whole number of days from 0 to
 * 60. Anything else names the field to fix; the server checks again (a single event up to 24 hours, never beyond a
 * refund window's limit).
 */
export function parsePostpone(fields: PostponeFields, zone: string, now: number): PostponeParse {
  const startDate = fields.startDate.trim();
  const startTime = fields.startTime.trim();
  const endDate = fields.endDate.trim() || startDate;
  const endTime = fields.endTime.trim();
  const doorsTime = fields.doorsTime.trim();
  if (!DATE.test(startDate) || !TIME.test(startTime)) return { ok: false, problem: "start" };
  if (!DATE.test(endDate) || !TIME.test(endTime)) return { ok: false, problem: "end" };
  if (doorsTime && !TIME.test(doorsTime)) return { ok: false, problem: "doors" };
  const window = fields.refundWindowDays.trim();
  const days = window === "" ? undefined : Number(window);
  if (days !== undefined && (!Number.isInteger(days) || days < 0 || days > 60))
    return { ok: false, problem: "window" };
  const startsAt = localToInstant(startDate, startTime, zone);
  const endsAt = localToInstant(endDate, endTime, zone);
  if (Date.parse(startsAt) <= now) return { ok: false, problem: "past" };
  if (Date.parse(endsAt) <= Date.parse(startsAt)) return { ok: false, problem: "end" };
  const doorsOpenAt = doorsTime ? localToInstant(startDate, doorsTime, zone) : undefined;
  if (doorsOpenAt && Date.parse(doorsOpenAt) > Date.parse(startsAt))
    return { ok: false, problem: "doors" };
  const reason = fields.reason.trim();
  return {
    ok: true,
    body: {
      startsAt,
      endsAt,
      ...(doorsOpenAt ? { doorsOpenAt } : {}),
      ...(days !== undefined ? { refundWindowDays: days } : {}),
      ...(reason ? { reason } : {}),
    },
  };
}

/** Which dates of an event can still be moved or cancelled: not over, not already cancelled. */
export function datesToCome<T extends { endsAt: string; status?: string | undefined }>(
  dates: readonly T[],
  now: number,
): T[] {
  return dates.filter((d) => Date.parse(d.endsAt) > now && d.status !== "CANCELLED");
}

/** What the cancel question says in numbers: the tickets good now and what would go back to payers. */
export function cancelNumbers(
  money: { grossMinor: number; refundedMinor: number },
  tickets: number,
) {
  return { tickets, refundMinor: Math.max(0, money.grossMinor - money.refundedMinor) };
}

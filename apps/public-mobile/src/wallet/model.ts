// The ticket wallet's pure rules: what state a ticket is in, which tickets are upcoming, how old saved data may be before
// the person is told. No React, no storage and no network here, so all of it runs in unit tests.
import type { Schemas } from "@beavent/api-client";

export type Ticket = Schemas["Ticket"];
export type TicketTransfer = Schemas["TicketTransfer"];

/** The venue of an event as the ticket carries it (landmark first), so the pass shows it offline and can give directions. */
export interface Place {
  name: string;
  landmark?: string;
  addressLine?: string;
  city?: string;
  /** Area by language; the screen picks the one the person reads. */
  area?: Record<string, string>;
  latitude?: number;
  longitude?: number;
}

/**
 * One ticket as the wallet keeps it. `qrSecret` is the text of the entry QR code: a bearer secret, so it only ever lives
 * in the keystore (see store.ts), is never logged and is dropped the moment the ticket stops being usable.
 */
export interface WalletEntry {
  ticket: Omit<Ticket, "qrSecret">;
  qrSecret?: string;
  /** When the server last confirmed this ticket (epoch ms): the "last updated" of its pass. */
  checkedAt?: number;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** A ticket saved before the answer carried the end of the date: upcoming until half a day after the start. */
export const UPCOMING_GRACE_MS = 12 * HOUR;
/**
 * Only for such a saved ticket (no `endsAt`): past this long after the start the pass stops showing a code. A single
 * event runs at most 14 days (doc 07, 6.1), so this is the earliest point at which it is certain the event is over.
 */
export const OVER_AFTER_MS = 14 * DAY;

type Dated = Pick<Ticket, "event" | "endsAt">;

/** When the pass stops being a way in: the end of the date, or (a copy without it) 14 days after the start. */
export function passUntil(ticket: Dated): number {
  const ends = ticket.endsAt ? Date.parse(ticket.endsAt) : Number.NaN;
  return Number.isFinite(ends) ? ends : Date.parse(ticket.event.startsAt) + OVER_AFTER_MS;
}

/** When a date stops counting as upcoming: its end, or half a day after the start for a copy without the end. */
export function upcomingUntil(ticket: Dated): number {
  const ends = ticket.endsAt ? Date.parse(ticket.endsAt) : Number.NaN;
  return Number.isFinite(ends) ? ends : Date.parse(ticket.event.startsAt) + UPCOMING_GRACE_MS;
}
/** How long saved tickets count as recently refreshed, and when the person is warned they may be out of date. */
export const FRESH_MS = 5 * 60_000;
export const OLD_MS = DAY;

/** What the pass shows in place of (or around) the QR code. */
export type PassKind = "valid" | "away" | "taken" | "over";

export function passKind(
  ticket: Pick<Ticket, "status" | "transferredAway" | "event" | "endsAt">,
  now: number,
): PassKind {
  if (ticket.transferredAway) return "away";
  if (ticket.status !== "VALID") return "taken";
  if (passUntil(ticket) < now) return "over";
  return "valid";
}

/** The QR text format of the credential contract (docs/09 §3): `BV1.` and 43 base64url characters. */
export const isTicketCode = (text: string | undefined): text is string =>
  text !== undefined && /^BV1\.[A-Za-z0-9_-]{43}$/.test(text);

/** Whether the QR code can be drawn: a good ticket that is still the person's, with its text on this phone. */
export const hasCode = (entry: WalletEntry, now: number): boolean =>
  passKind(entry.ticket, now) === "valid" && isTicketCode(entry.qrSecret);

/** Whether a ticket still has a door to go through: good, still the person's, and not long past. */
export const isLive = (ticket: WalletEntry["ticket"], now: number): boolean =>
  ticket.status === "VALID" && !ticket.transferredAway && upcomingUntil(ticket) > now;

/** Upcoming (soonest first) or past (latest first). */
export function splitTickets(entries: WalletEntry[], past: boolean, now: number): WalletEntry[] {
  const shown = entries.filter((e) => isLive(e.ticket, now) !== past);
  return shown.sort((a, b) =>
    past
      ? b.ticket.event.startsAt.localeCompare(a.ticket.event.startsAt)
      : a.ticket.event.startsAt.localeCompare(b.ticket.event.startsAt),
  );
}

/** Tickets of one event date together, in the order the dates come. */
export function groupByDate(entries: WalletEntry[]): WalletEntry[][] {
  const groups = new Map<string, WalletEntry[]>();
  for (const e of entries) {
    const key = e.ticket.event.occurrenceId;
    groups.set(key, [...(groups.get(key) ?? []), e]);
  }
  return [...groups.values()];
}

/** The translation key of the word for a ticket's state; never colour alone. */
export type StateKey =
  | "events.ticket.status.away"
  | "events.ticket.status.REFUNDED"
  | "events.ticket.status.CANCELLED"
  | "events.ticket.status.VOID"
  | "events.ticket.status.pending"
  | "events.ticket.status.used"
  | "events.ticket.status.VALID"
  | "wallet.status.over";

export function stateKey(ticket: WalletEntry["ticket"], now: number): StateKey {
  const kind = passKind(ticket, now);
  if (kind === "away") return "events.ticket.status.away";
  if (kind === "taken")
    return `events.ticket.status.${ticket.status as "REFUNDED" | "CANCELLED" | "VOID"}`;
  if (ticket.transfer) return "events.ticket.status.pending";
  if (ticket.used) return "events.ticket.status.used";
  if (kind === "over") return "wallet.status.over";
  return "events.ticket.status.VALID";
}

/**
 * What the person is told about the age of what they see. `null` when it was just refreshed. Otherwise "saved" (we
 * could not reach the server, the data is recent) or "old" (it may be out of date: a ticket given away or taken back
 * since is corrected only on the next successful refresh).
 */
export type StaleNotice = null | "saved" | "old";

export function staleNotice(
  state: { refreshed: boolean; savedAt: number | null },
  now: number,
): StaleNotice {
  if (state.refreshed || state.savedAt === null) return null;
  return now - state.savedAt >= OLD_MS ? "old" : "saved";
}

/** Whether saved data is new enough that a screen need not ask the server again as soon as it opens. */
export const isFresh = (savedAt: number | null, now: number): boolean =>
  savedAt !== null && now - savedAt < FRESH_MS && now >= savedAt;

/** The place the pass shows, when the event has one (an online-only event has none). */
export const placeOf = (ticket: WalletEntry["ticket"]): Place | null => ticket.place ?? null;

/** Whether the event has an online part, so the pass can offer to join. An unknown format counts as in person. */
export const isOnline = (ticket: Pick<Ticket, "format">): boolean =>
  ticket.format === "ONLINE" || ticket.format === "HYBRID";

/** Whether the pass offers "Join": an online or hybrid event, a good ticket the person still holds, the date not over. */
export const canJoin = (ticket: WalletEntry["ticket"], now: number): boolean =>
  isOnline(ticket) && passKind(ticket, now) === "valid";

/** One ticket among the tickets of the same order and date, for stepping between them. */
export interface Step {
  /** 1-based position and the count. */
  position: number;
  total: number;
  previous: string | null;
  next: string | null;
}

/**
 * The tickets bought together (same order, same date) that are still the person's and good, in the order they were
 * issued, and where `ticketId` sits among them. `null` when it is alone (nothing to step to).
 */
export function stepsOf(entries: WalletEntry[], ticketId: string, now: number): Step | null {
  const mine = entries.find((e) => e.ticket.id === ticketId)?.ticket;
  if (!mine) return null;
  const group = entries
    .map((e) => e.ticket)
    .filter(
      (t) =>
        t.orderId === mine.orderId &&
        t.event.occurrenceId === mine.event.occurrenceId &&
        isLive(t, now),
    )
    .sort((a, b) => a.unitIndex - b.unitIndex || a.admissionIndex - b.admissionIndex);
  const at = group.findIndex((t) => t.id === ticketId);
  if (at < 0 || group.length < 2) return null;
  return {
    position: at + 1,
    total: group.length,
    previous: group[at - 1]?.id ?? null,
    next: group[at + 1]?.id ?? null,
  };
}

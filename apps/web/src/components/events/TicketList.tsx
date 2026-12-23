import type { Language } from "@beavent/i18n";
import { localized } from "@beavent/i18n";
import { eventStartText } from "@beavent/venue";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import type { Ticket } from "@/lib/events/tickets";
import { translator } from "@/lib/i18n";

/** A date is "upcoming" until half a day after it starts (the ticket carries the start, not the end). */
const GRACE_MS = 12 * 60 * 60 * 1000;

/** Whether a ticket still has a door to go through: good, still the person's, and not long past. */
export const isLive = (ticket: Ticket, now: number): boolean =>
  ticket.status === "VALID" &&
  !ticket.transferredAway &&
  Date.parse(ticket.event.startsAt) + GRACE_MS > now;

/** Splits into upcoming (soonest first) and past (latest first). */
export function splitTickets(all: Ticket[], past: boolean, now = Date.now()): Ticket[] {
  const shown = all.filter((x) => isLive(x, now) !== past);
  return shown.sort((a, b) =>
    past
      ? b.event.startsAt.localeCompare(a.event.startsAt)
      : a.event.startsAt.localeCompare(b.event.startsAt),
  );
}

/** The word for the state of a ticket, never colour alone. */
export function stateText(ticket: Ticket, t: ReturnType<typeof translator>): string {
  if (ticket.transferredAway) return t("events.ticket.status.away");
  if (ticket.status !== "VALID") return t(`events.ticket.status.${ticket.status}`);
  if (ticket.transfer) return t("events.ticket.status.pending");
  if (ticket.used) return t("events.ticket.status.used");
  return t("events.ticket.status.VALID");
}

/**
 * Tickets grouped by event date: the event and when, then one row for each ticket (type, code, state) opening the
 * ticket page. Rows with dividers, not cards: a ticket is a thing you open, not an image to browse.
 */
export function TicketList({
  language,
  tickets,
  href,
}: {
  language: Language;
  tickets: Ticket[];
  /** Where a ticket opens. */
  href: (ticket: Ticket) => string;
}) {
  const t = translator(language);
  const groups = new Map<string, Ticket[]>();
  for (const ticket of tickets) {
    groups.set(ticket.event.occurrenceId, [
      ...(groups.get(ticket.event.occurrenceId) ?? []),
      ticket,
    ]);
  }
  return (
    <>
      {[...groups.values()].map((group) => {
        const event = group[0]!.event;
        return (
          <section key={event.occurrenceId} className="flex flex-col gap-2">
            <h2 className="bv-type-title1 text-fg">{event.title}</h2>
            <p className="bv-type-caption text-fg-muted">
              {eventStartText(event.startsAt, event.timezone, language)}
            </p>
            <ul className="divide-y divide-border border-y border-border">
              {group.map((ticket) => (
                <li key={ticket.id}>
                  <Link
                    href={href(ticket)}
                    className="flex min-h-16 items-center gap-3 py-3 focus-visible:outline-2 focus-visible:outline-focus"
                  >
                    <span
                      aria-hidden="true"
                      className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-primary"
                    >
                      <Icon name="ticket" size={18} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-1">
                      <span className="bv-type-body text-fg">
                        {localized(ticket.ticketType.name, language)}
                      </span>
                      <span className="bv-type-caption text-fg-muted">
                        <span className="tabular-nums">{ticket.serial}</span>
                        {" · "}
                        {stateText(ticket, t)}
                      </span>
                    </span>
                    <span className="shrink-0 text-fg-muted">
                      <Icon name="chevronRight" size={18} />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

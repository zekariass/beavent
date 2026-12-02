import { api, query, sql } from "./seed.ts";
import {
  guestOrderViaApi,
  seedPublishedEvent,
  ticketsOf,
  type SeededEvent,
} from "./events-support.ts";

const API = process.env.API_URL ?? "http://localhost:8080";

export interface DoorTicket {
  id: string;
  serial: string;
  qr: string;
  holder: string;
}

export interface DoorEvent {
  event: SeededEvent;
  orgId: string;
  eventId: string;
  occurrenceId: string;
  token: string;
  tickets: DoorTicket[];
  /** Registers a device and answers its pairing code. */
  pairingCode: (name: string, options?: { offlineEnabled?: boolean }) => Promise<string>;
  /** Issues more free tickets (a new order). */
  moreTickets: (holder: string, quantity?: number) => Promise<DoorTicket[]>;
}

/**
 * A published event with free tickets for a date that is open now, and guest orders whose QR texts the test holds, so
 * a phone paired as a door device can be shown real tickets (plan 7.3). The occurrence is moved to "now" in the
 * database (the API only schedules ahead).
 */
export async function seedDoorEvent(name: string, holders: string[]): Promise<DoorEvent> {
  const event = await seedPublishedEvent(name, [
    { name: "General", pricing: "FREE", quantity: 500 },
  ]);
  const listed = await ticketsOf(event);
  const occurrenceId = listed.occurrenceId as string;
  sql(
    `update events.occurrences set starts_at = now() - interval '1 hour', ends_at = now() + interval '3 hours' where id = '${occurrenceId}'`,
  );
  const issue = async (holder: string, quantity = 1): Promise<DoorTicket[]> => {
    const order = await guestOrderViaApi(
      event,
      [{ ticketTypeId: event.types.General!, quantity }],
      holder,
    );
    const response = await fetch(`${API}/v1/public/event-orders/${order.id}/tickets`, {
      headers: { "X-Order-Key": order.key },
    });
    if (!response.ok) throw new Error(`tickets of ${order.id}: ${response.status}`);
    const body = (await response.json()) as {
      items: { id: string; serial: string; qrSecret: string }[];
    };
    return body.items.map((t) => ({ id: t.id, serial: t.serial, qr: t.qrSecret, holder }));
  };
  const tickets: DoorTicket[] = [];
  for (const holder of holders) tickets.push(...(await issue(holder, 1)));
  return {
    event,
    orgId: event.salon.orgId,
    eventId: event.eventId,
    occurrenceId,
    token: event.salon.token,
    tickets,
    pairingCode: async (deviceName, options = {}) => {
      const registered = await api(
        "POST",
        `/v1/orgs/${event.salon.orgId}/events/${event.eventId}/devices`,
        { name: deviceName, ...options },
        event.salon.token,
      );
      return registered.pairingCode as string;
    },
    moreTickets: issue,
  };
}

/** Takes a ticket back by hand (what the organizer's "void" will do; 6.6). */
export function voidTicket(id: string) {
  sql(
    `update events.tickets set status = 'VOID', voided_at = now(), void_reason = 'test' where id = '${id}'`,
  );
}

/** What the server recorded for a ticket, as `RESULT` lines (newest first). */
export function scanResults(ticketId: string): string[] {
  return query(
    `select result || coalesce(':' || detail, '') from events.scans where ticket_id = '${ticketId}' order by received_at desc`,
  );
}

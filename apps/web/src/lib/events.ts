import { createApiClient, type Schemas } from "@beavent/api-client";

/** Server-side client: the API's internal address when set (containers), otherwise the public one. */
const server = createApiClient({
  baseUrl:
    process.env.BEAVENT_API_URL ?? process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8080",
});

export type PublicEvent = Schemas["PublicEvent"];
export type TicketOptions = Schemas["TicketOptions"];

/** The event page's data, `null` when there is no such public event; throws for any other failure. */
export async function loadEvent(organizer: string, event: string): Promise<PublicEvent | null> {
  const { data, response } = await server.GET("/v1/public/events/{organizerSlug}/{eventSlug}", {
    params: { path: { organizerSlug: organizer, eventSlug: event } },
    cache: "no-store",
  });
  if (response.status === 404) return null;
  if (!data) throw new Error(`event: ${response.status}`);
  return data;
}

export { eventText } from "@/lib/event-text";

/** The ticket types of one date of an event (the next date when none is given), or `null` when there is none to show. */
export async function loadTickets(
  organizer: string,
  event: string,
  occurrenceId?: string,
): Promise<TicketOptions | null> {
  const { data, response } = await server.GET(
    "/v1/public/events/{organizerSlug}/{eventSlug}/tickets",
    {
      params: {
        path: { organizerSlug: organizer, eventSlug: event },
        query: occurrenceId ? { occurrenceId } : {},
      },
      cache: "no-store",
    },
  );
  if (response.status === 404) return null;
  if (!data) throw new Error(`tickets: ${response.status}`);
  return data;
}

/**
 * What one ticket costs a buyer all in (fees and tax), for each paid ticket type that is on sale: the price endpoint
 * asked for one of each (DD6: the price on the page is the price that is paid). A type whose answer fails, or that
 * needs several tickets in an order, simply keeps its listed price; the order summary has the exact total anyway.
 */
export async function loadAllInPrices(
  organizer: string,
  event: string,
  tickets: TicketOptions,
): Promise<Record<string, { totalMinor: number; feesMinor: number }>> {
  const paid = tickets.items
    .filter((x) => x.state === "ON_SALE" && x.pricing === "PAID" && x.minPerOrder <= 1)
    .slice(0, 12);
  const answers = await Promise.all(
    paid.map(async (x) => {
      try {
        const { data } = await server.POST("/v1/public/events/{organizerSlug}/{eventSlug}/quote", {
          params: { path: { organizerSlug: organizer, eventSlug: event } },
          body: {
            occurrenceId: tickets.occurrenceId,
            items: [{ ticketTypeId: x.id, quantity: 1 }],
          },
          cache: "no-store",
        });
        return data
          ? ([x.id, { totalMinor: data.totalMinor, feesMinor: data.feesMinor }] as const)
          : null;
      } catch {
        return null;
      }
    }),
  );
  return Object.fromEntries(answers.filter((a) => a !== null));
}

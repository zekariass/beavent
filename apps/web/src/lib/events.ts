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

/** The event's text in the reader's language, else the one it was written in, else any. */
export function eventText<T>(
  texts: Record<string, T> | undefined,
  language: string,
  source: string,
): T | undefined {
  if (!texts) return undefined;
  return texts[language] ?? texts[source] ?? Object.values(texts)[0];
}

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

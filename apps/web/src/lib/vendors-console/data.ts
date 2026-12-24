// Server-only: reads of the event-services API shared by several pages of the console.
import type { ApiClient, Schemas } from "@beavent/api-client";

export type Lead = Schemas["Lead"];
export type VendorBooking = Schemas["VendorBooking"];

/** How many pages of 50 are read when a booking is looked for by its id (the console API has no single-booking call). */
const PAGES = 4;

/**
 * A booking of the business by its id: the API lists bookings (upcoming, then past) but has no call for one, so the
 * lists are read until it turns up (recorded gap, as in the Business app).
 */
export async function findBooking(
  api: ApiClient,
  orgId: string,
  bookingId: string,
): Promise<VendorBooking | null> {
  for (const when of ["upcoming", "past"] as const) {
    let cursor: string | undefined;
    for (let page = 0; page < PAGES; page += 1) {
      const { data } = await api.GET("/v1/orgs/{orgId}/vendor-bookings", {
        params: { path: { orgId }, query: { when, limit: 50, ...(cursor ? { cursor } : {}) } },
      });
      if (!data) return null;
      const found = data.items.find((b) => b.id === bookingId);
      if (found) return found;
      cursor = data.page.nextCursor ?? undefined;
      if (!cursor) break;
    }
  }
  return null;
}

import type { HolderEventState } from "@/components/events/EventStateBanner";
import { loadEvent } from "@/lib/events";

/**
 * How the event of a ticket or order stands today: postponed (with the new start and whether the time to ask for the
 * money back is still open), cancelled, or as planned. Read from the public event, because the ticket and the order
 * carry only the date they were bought for. A postponement leaves the event's status at `PUBLISHED`: the page's
 * `postponement` says the date moved (an event status of `POSTPONED` is read as well). A failed or missing answer is "as
 * planned": the page still shows the ticket; the banner is an addition.
 */
export async function holderEventState(
  organizerSlug: string,
  eventSlug: string,
): Promise<{ state: HolderEventState; newStartsAt?: string; refundOpen?: boolean }> {
  const event = await loadEvent(organizerSlug, eventSlug).catch(() => null);
  if (event?.status === "CANCELLED") return { state: "cancelled" };
  if (event?.status === "POSTPONED" || event?.postponement) {
    const ends = event.postponement?.refundWindowEndsAt;
    return {
      state: "postponed",
      newStartsAt: event.schedule?.startsAt,
      refundOpen: ends ? new Date(ends).getTime() > Date.now() : false,
    };
  }
  return { state: "open" };
}

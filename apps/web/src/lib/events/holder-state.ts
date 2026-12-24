import type { HolderEventState } from "@/components/events/EventStateBanner";
import { loadEvent } from "@/lib/events";

/**
 * How the event of a ticket or order stands today: postponed (with the new start), cancelled, or as planned. Read from
 * the public event, because the ticket and the order carry only the date they were bought for. A failed or missing
 * answer is "as planned": the page still shows the ticket; the banner is an addition.
 */
export async function holderEventState(
  organizerSlug: string,
  eventSlug: string,
): Promise<{ state: HolderEventState; newStartsAt?: string }> {
  const event = await loadEvent(organizerSlug, eventSlug).catch(() => null);
  if (event?.status === "CANCELLED") return { state: "cancelled" };
  if (event?.status === "POSTPONED")
    return { state: "postponed", newStartsAt: event.schedule?.startsAt };
  return { state: "open" };
}

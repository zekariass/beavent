import { useApp } from "@beavent/native";
import { useEffect, useState } from "react";

import { eventStanding, type EventStanding } from "@/tickets/event-page.ts";

/**
 * How the event of a ticket or an order stands today (moved, cancelled or as planned). The order and the ticket carry only
 * the date they were bought for, so the public event is asked. A failed answer is "as planned": the screen still shows
 * the ticket, and the notice is an addition. `null` until it is known or when `enabled` is false.
 */
export function useEventStanding(
  organizerSlug: string | undefined,
  eventSlug: string | undefined,
  enabled: boolean,
  version: string | undefined = undefined,
): EventStanding | null {
  const { api } = useApp();
  const [standing, setStanding] = useState<EventStanding | null>(null);

  useEffect(() => {
    if (!enabled || !organizerSlug || !eventSlug) return;
    let cancelled = false;
    api
      .GET("/v1/public/events/{organizerSlug}/{eventSlug}", {
        params: { path: { organizerSlug, eventSlug } },
      })
      .then(({ data }) => {
        if (!cancelled && data) setStanding(eventStanding(data));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, enabled, organizerSlug, eventSlug, version]);

  return enabled ? standing : null;
}

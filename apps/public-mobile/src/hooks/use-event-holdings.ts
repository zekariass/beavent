import { useApp } from "@beavent/native";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

import { ordersForEvent } from "@/tickets/event-page.ts";
import type { Schemas } from "@beavent/api-client";

/**
 * The person's own orders for one event (`GET /v1/me/event-orders`), so a cancelled or postponed event can tell a holder
 * what happened to their tickets. Only asked when `enabled` (those two states) and signed in; reloads when the page comes
 * into view. A failed request shows nothing extra: the page then reads as it does for a person without tickets.
 */
export function useEventHoldings(
  eventId: string,
  which: "valid" | "affected",
  enabled: boolean,
): Schemas["EventOrderSummary"][] {
  const { api, signedIn } = useApp();
  const [orders, setOrders] = useState<Schemas["EventOrderSummary"][]>([]);

  useFocusEffect(
    useCallback(() => {
      if (!enabled || !signedIn) return;
      let cancelled = false;
      api
        .GET("/v1/me/event-orders")
        .then(({ data }) => {
          if (!cancelled && data) setOrders(ordersForEvent(data.items, eventId, which));
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [api, signedIn, enabled, eventId, which]),
  );

  return enabled && signedIn ? orders : [];
}

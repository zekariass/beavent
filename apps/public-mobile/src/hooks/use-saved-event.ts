import { useApp } from "@beavent/native";
import { useFocusEffect, useRouter } from "expo-router";
import { useCallback, useState } from "react";

import { savedEventIds } from "@/tickets/event-page.ts";

/**
 * Whether the person saved one event, for the heart on the event page (`GET /v1/me/saved` lists saved events in `events`;
 * `PUT` and `DELETE /v1/me/saved/events/{eventId}` change it). Reloads when the page comes into view. Signed out, the
 * heart opens the sign-in (DD10); the person taps it again once they are in. The change shows at once and goes back if
 * the request failed.
 */
export function useSavedEvent(eventId: string | undefined) {
  const { api, signedIn } = useApp();
  const router = useRouter();
  const [saved, setSaved] = useState(false);

  useFocusEffect(
    useCallback(() => {
      if (!signedIn || !eventId) return;
      let cancelled = false;
      api
        .GET("/v1/me/saved")
        .then(({ data }) => {
          if (!cancelled && data) setSaved(savedEventIds(data).has(eventId));
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [api, signedIn, eventId]),
  );

  const toggle = () => {
    if (!eventId) return;
    if (!signedIn) {
      router.push("/sign-in");
      return;
    }
    const next = !saved;
    setSaved(next);
    const params = { params: { path: { eventId } } };
    (next
      ? api.PUT("/v1/me/saved/events/{eventId}", params)
      : api.DELETE("/v1/me/saved/events/{eventId}", params)
    )
      .then(({ response }) => !response.ok && setSaved(!next))
      .catch(() => setSaved(!next));
  };

  return { saved, toggle };
}

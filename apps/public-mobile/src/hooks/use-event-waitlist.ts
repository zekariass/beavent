import type { Schemas } from "@beavent/api-client";
import { useApp } from "@beavent/native";
import { useCallback, useEffect, useState } from "react";

export type EventWaitlistEntry = Schemas["EventWaitlistEntry"];
export type EventReminder = Schemas["EventReminder"];

/** A place on the waitlist that still counts: waiting, or tickets held for the person. */
export const activeEntry = (e: EventWaitlistEntry): boolean =>
  e.status === "WAITING" || e.status === "OFFERED";

export interface EventWaitlistState {
  /** The person's places on this event's waitlists that still count (signed in only; empty until loaded). */
  entries: EventWaitlistEntry[];
  /** The person's "remind me" for this event that is still to be sent, or `null`. */
  reminder: EventReminder | null;
  refresh: () => void;
}

/**
 * The person's standing on one event (the event page): their waitlist places and their "remind me". Asked only when
 * signed in and when `enabled` (the page asks it while the event is sold out or not on sale yet).
 */
export function useEventWaitlist(eventId: string, enabled: boolean): EventWaitlistState {
  const { api, signedIn } = useApp();
  const [entries, setEntries] = useState<EventWaitlistEntry[]>([]);
  const [reminder, setReminder] = useState<EventReminder | null>(null);
  const [again, setAgain] = useState(0);
  const asks = enabled && signedIn === true;

  useEffect(() => {
    void again; // asking again after a change is the point of this dependency
    if (!asks) return;
    let cancelled = false;
    api
      .GET("/v1/me/event-waitlist", { params: { query: { eventId } } })
      .then(({ data }) => !cancelled && data && setEntries(data.items.filter(activeEntry)))
      .catch(() => undefined);
    api
      .GET("/v1/me/event-reminders", { params: { query: { eventId } } })
      .then(
        ({ data }) =>
          !cancelled && data && setReminder(data.items.find((r) => r.status === "ACTIVE") ?? null),
      )
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [api, eventId, asks, again]);

  const refresh = useCallback(() => setAgain((n) => n + 1), []);
  return { entries: asks ? entries : [], reminder: asks ? reminder : null, refresh };
}

import { useApp } from "@beavent/native";
import { useEffect, useState } from "react";

import { useAccess } from "./provider";

/**
 * The business an event belongs to, for a phone that knows only the event (a paired door device does not know its
 * business, G15): from the person's assignments, else by asking the businesses they manage. `null` while unknown or
 * when the signed-in person has no access to the event.
 */
export function useEventOrg(eventId: string | undefined): string | null {
  const { api } = useApp();
  const { value } = useAccess();
  const [found, setFound] = useState<{ eventId: string; orgId: string } | null>(null);
  const fromAssignment =
    value.state === "ready" && eventId
      ? (value.assignments.find((a) => a.eventId === eventId)?.orgId ?? null)
      : null;
  useEffect(() => {
    if (!eventId || fromAssignment || value.state !== "ready") return;
    let cancelled = false;
    void (async () => {
      for (const m of value.access.memberships) {
        if (!(m.isOwner || m.permissions.includes("events.manage"))) continue;
        try {
          const { data } = await api.GET("/v1/orgs/{orgId}/events/{eventId}", {
            params: { path: { orgId: m.orgId, eventId } },
          });
          if (cancelled) return;
          if (data) return setFound({ eventId, orgId: m.orgId });
        } catch {
          return;
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, eventId, fromAssignment, value]);
  return fromAssignment ?? (found && found.eventId === eventId ? found.orgId : null);
}

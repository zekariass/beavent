import { useApp } from "@beavent/native";
import { useEffect, useMemo, useState } from "react";

import { canAtEvent } from "@/logic/access";

import { useAccess } from "./provider";

export interface EventDate {
  id: string;
  startsAt: string;
  endsAt: string;
  timezone: string | undefined;
}

export interface EventInfo {
  title: string;
  status: string | undefined;
  dates: EventDate[];
}

export type EventState =
  | { state: "loading" }
  | { state: "error" }
  | { state: "notFound" }
  | { state: "ready"; info: EventInfo };

/**
 * What the app knows of one event: from the person's own assignment when they have one (title, dates, the zone), else
 * from the organizer's event (`events.manage` for the business). `can` says what the person may do there, for the date
 * being worked.
 */
export function useEvent(orgId: string, eventId: string) {
  const { api, language } = useApp();
  const { value } = useAccess();
  const [fetched, setFetched] = useState<EventState>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);

  const assigned = useMemo(
    () =>
      value.state === "ready"
        ? value.assignments.filter((a) => a.orgId === orgId && a.eventId === eventId)
        : [],
    [value, orgId, eventId],
  );
  // The door's own list (also for door staff with no assignment, who may not read the event itself). A manager of the
  // business reads the whole event instead: the list holds only the dates still to work.
  const listed = useMemo(() => {
    if (value.state !== "ready") return undefined;
    const member = value.access.memberships.find((m) => m.orgId === orgId);
    if (member && (member.isOwner || member.permissions.includes("events.manage")))
      return undefined;
    return value.doorEvents.find((r) => r.orgId === orgId && r.event.id === eventId)?.event;
  }, [value, orgId, eventId]);
  const accessLoading = value.state === "loading";

  useEffect(() => {
    if (accessLoading) return;
    if (assigned.length > 0 || listed) return;
    let cancelled = false;
    void (async () => {
      try {
        const { data, response } = await api.GET("/v1/orgs/{orgId}/events/{eventId}", {
          params: { path: { orgId, eventId } },
        });
        if (cancelled) return;
        if (!data) return setFetched({ state: response.status === 404 ? "notFound" : "error" });
        const zone = data.schedule?.timezone;
        setFetched({
          state: "ready",
          info: {
            title:
              data.translations[language]?.title ??
              data.translations[data.sourceLanguage]?.title ??
              Object.values(data.translations)[0]?.title ??
              "",
            status: data.status,
            dates: data.occurrences.map((o) => ({
              id: o.id,
              startsAt: o.startsAt,
              endsAt: o.endsAt,
              timezone: zone,
            })),
          },
        });
      } catch {
        if (!cancelled) setFetched({ state: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, language, orgId, eventId, accessLoading, assigned.length, listed, attempt]);

  const state: EventState = useMemo(() => {
    if (assigned.length > 0) {
      const first = assigned[0]!;
      // Several assignments of one event (a role for the whole event and one for a date): the union of their dates.
      const dates = new Map<string, EventDate>();
      for (const a of assigned)
        for (const d of a.dates)
          dates.set(d.occurrenceId, {
            id: d.occurrenceId,
            startsAt: d.startsAt,
            endsAt: d.endsAt,
            timezone: d.timezone,
          });
      return {
        state: "ready",
        info: {
          title: first.eventTitle ?? "",
          status: first.eventStatus,
          dates: [...dates.values()].sort((a, b) => a.startsAt.localeCompare(b.startsAt)),
        },
      };
    }
    if (listed)
      return {
        state: "ready",
        info: {
          title: listed.title ?? "",
          status: listed.status,
          dates: listed.dates.map((d) => ({
            id: d.occurrenceId,
            startsAt: d.startsAt,
            endsAt: d.endsAt,
            timezone: d.timezone,
          })),
        },
      };
    return accessLoading ? { state: "loading" } : fetched;
  }, [assigned, listed, accessLoading, fetched]);

  const can = (permission: string, occurrenceId?: string) =>
    value.state === "ready" &&
    canAtEvent(value.access, { orgId, eventId, occurrenceId }, permission);
  const orgLevel = (permission: string) =>
    value.state === "ready" &&
    (value.access.memberships.find((m) => m.orgId === orgId)?.isOwner === true ||
      value.access.memberships.find((m) => m.orgId === orgId)?.permissions.includes(permission) ===
        true);

  return {
    state,
    can,
    orgLevel,
    rightsKnown: value.state === "ready",
    reload: () => setAttempt((n) => n + 1),
  };
}

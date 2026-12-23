import type { Schemas } from "@beavent/api-client";
import { useApp } from "@beavent/native";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { useDoor } from "@/door/provider";
import {
  visibleTabs,
  ALL_TABS,
  DOOR_TABS,
  type AccessView,
  type MembershipView,
  type TabName,
} from "@/logic/access";

export type DoorAssignment = Schemas["MyDoorAssignment"];

/** One event the person may run the door for in one of their businesses (`GET /v1/orgs/{orgId}/door-events`). */
export interface DoorEventRow {
  orgId: string;
  orgName: string;
  event: Schemas["DoorEvent"];
}

/** Pages of door events asked for per business (50 each): a business with more than 200 live events is not a door's job. */
const DOOR_EVENT_PAGES = 4;

export type AccessState =
  | { state: "signed-out" }
  | { state: "loading" }
  | { state: "error" }
  | {
      state: "ready";
      access: AccessView;
      assignments: readonly DoorAssignment[];
      /** The events the person may run the door for, by role or by assignment, soonest first (all their businesses). */
      doorEvents: readonly DoorEventRow[];
      /** At least one business's list could not be loaded (the rows of the others are shown). */
      doorEventsFailed: boolean;
    };

interface AccessValue {
  value: AccessState;
  /** Asks again (after an assignment changed, or a failed load). */
  reload: () => void;
}

const AccessContext = createContext<AccessValue | null>(null);

/**
 * What the signed-in person may use: their organization-level permissions (`/v1/me`) and the events they are assigned to
 * (`/v1/me/door-assignments`), loaded together when they sign in. Signed out there is nothing to know (the door phone
 * works with its own credential). The tabs and the event screens read it; the server checks every right again.
 */
export function AccessProvider({ children }: { children: ReactNode }) {
  const { api, signedIn } = useApp();
  const [loaded, setLoaded] = useState<
    | {
        for: number;
        kind: "ready";
        access: AccessView;
        assignments: readonly DoorAssignment[];
        doorEvents: readonly DoorEventRow[];
        doorEventsFailed: boolean;
      }
    | { for: number; kind: "error" }
    | null
  >(null);
  const [attempt, setAttempt] = useState(0);
  // Signing in or out starts from nothing of the last person's rights (state reset while rendering, as React advises).
  const [lastSignedIn, setLastSignedIn] = useState(signedIn);
  if (lastSignedIn !== signedIn) {
    setLastSignedIn(signedIn);
    setLoaded(null);
  }
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void (async () => {
      try {
        const [me, mine] = await Promise.all([
          api.GET("/v1/me"),
          api.GET("/v1/me/door-assignments"),
        ]);
        if (cancelled) return;
        if (!me.data || !mine.data) return setLoaded({ for: attempt, kind: "error" });
        const memberships: MembershipView[] = me.data.memberships.map((m) => ({
          orgId: m.orgId,
          orgName: m.orgName,
          isOwner: m.isOwner,
          capabilities: m.capabilities,
          permissions: m.permissions,
        }));
        // The events each business lets this person work the door of, by role or by assignment (also for door staff
        // with no assignment, who cannot list the business's events). A business whose list fails is reported.
        let doorEventsFailed = false;
        const lists = await Promise.all(
          me.data.memberships
            .filter((m) => m.capabilities.includes("EVENTS"))
            .map(async (m): Promise<DoorEventRow[]> => {
              const rows: DoorEventRow[] = [];
              let cursor: string | undefined;
              try {
                for (let page = 0; page < DOOR_EVENT_PAGES; page += 1) {
                  const { data } = await api.GET("/v1/orgs/{orgId}/door-events", {
                    params: {
                      path: { orgId: m.orgId },
                      query: { limit: 50, ...(cursor ? { cursor } : {}) },
                    },
                  });
                  if (!data) {
                    doorEventsFailed = true;
                    break;
                  }
                  for (const event of data.items)
                    rows.push({ orgId: m.orgId, orgName: m.orgName, event });
                  cursor = data.nextCursor ?? undefined;
                  if (!cursor) break;
                }
              } catch {
                doorEventsFailed = true;
              }
              return rows;
            }),
        );
        if (cancelled) return;
        const doorEvents = lists
          .flat()
          .sort((a, b) =>
            (a.event.dates[0]?.startsAt ?? "9").localeCompare(b.event.dates[0]?.startsAt ?? "9"),
          );
        setLoaded({
          for: attempt,
          kind: "ready",
          doorEvents,
          doorEventsFailed,
          assignments: mine.data.items,
          access: {
            memberships,
            assignments: mine.data.items.map((a) => ({
              orgId: a.orgId,
              eventId: a.eventId,
              occurrenceId: a.occurrenceId,
              role: a.role,
              permissions: a.permissions,
            })),
          },
        });
      } catch {
        if (!cancelled) setLoaded({ for: attempt, kind: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, signedIn, attempt]);

  const reload = useCallback(() => setAttempt((n) => n + 1), []);
  const value = useMemo<AccessValue>(() => {
    const state: AccessState =
      signedIn === false
        ? { state: "signed-out" }
        : !loaded
          ? { state: "loading" }
          : loaded.kind === "error"
            ? { state: "error" }
            : {
                state: "ready",
                access: loaded.access,
                assignments: loaded.assignments,
                doorEvents: loaded.doorEvents,
                doorEventsFailed: loaded.doorEventsFailed,
              };
    return { value: state, reload };
  }, [signedIn, loaded, reload]);
  return <AccessContext.Provider value={value}>{children}</AccessContext.Provider>;
}

/** What the person may use, and a way to load it again. */
export function useAccess(): AccessValue {
  const value = useContext(AccessContext);
  if (!value) throw new Error("useAccess needs <AccessProvider>");
  return value;
}

/**
 * The tabs this person may use now (all of them until their rights are known). A paired door phone never shows more than
 * the door set (DD13) until a signed-in person's rights say otherwise: signed out, loading or unreadable rights all
 * leave it on Check-in and More.
 */
export function useVisibleTabs(): { tabs: readonly TabName[]; known: boolean } {
  const { value } = useAccess();
  const paired = useDoor().phase === "paired";
  if (value.state === "ready") return { tabs: visibleTabs(value.access, { paired }), known: true };
  return { tabs: paired ? DOOR_TABS : ALL_TABS, known: false };
}

/**
 * True for a phone paired as a door device with nobody signed in: it is the device, not a person's workspace, so only
 * the door screens are open to it (`doorDeviceMayOpen`).
 */
export function useIsDoorDevice(): boolean {
  const { signedIn } = useApp();
  return useDoor().phase === "paired" && signedIn === false;
}

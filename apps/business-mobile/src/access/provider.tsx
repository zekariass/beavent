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
  type AccessView,
  type MembershipView,
  type TabName,
} from "@/logic/access";

export type DoorAssignment = Schemas["MyDoorAssignment"];

export type AccessState =
  | { state: "signed-out" }
  | { state: "loading" }
  | { state: "error" }
  | { state: "ready"; access: AccessView; assignments: readonly DoorAssignment[] };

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
    | { for: number; kind: "ready"; access: AccessView; assignments: readonly DoorAssignment[] }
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
        setLoaded({
          for: attempt,
          kind: "ready",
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
            : { state: "ready", access: loaded.access, assignments: loaded.assignments };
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

/** The tabs this person may use now (all of them until their rights are known). */
export function useVisibleTabs(): { tabs: readonly TabName[]; known: boolean } {
  const { value } = useAccess();
  const paired = useDoor().phase === "paired";
  return value.state === "ready"
    ? { tabs: visibleTabs(value.access, { paired }), known: true }
    : { tabs: ALL_TABS, known: false };
}

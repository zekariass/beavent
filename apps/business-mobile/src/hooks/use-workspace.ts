import type { Schemas } from "@beavent/api-client";
import { useApp } from "@beavent/native";
import * as SecureStore from "expo-secure-store";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { pickPlace } from "@/logic/workspace";

export type Workspace =
  | { state: "signed-out" }
  | { state: "loading" }
  | { state: "error" }
  | { state: "no-businesses" }
  | {
      state: "ready";
      orgId: string;
      orgName: string;
      orgSlug: string;
      /** The place the app works in: the one the person chose (More or any counter screen), else the first active. */
      location: Schemas["Location"];
      /** All the business's active places. */
      locations: Schemas["Location"][];
    };

// The place the person chose, kept on the phone so it is the same on every screen and after a restart. It is a plain
// preference (an id), not a secret; the keystore is simply what the apps already use for small values.
const KEY = "beavent.business.place";
let chosen: string | null = null;
let restored = false;
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((l) => l());

async function restore() {
  if (restored) return;
  restored = true;
  try {
    const saved =
      Platform.OS === "web"
        ? (globalThis.localStorage?.getItem(KEY) ?? null)
        : await SecureStore.getItemAsync(KEY);
    if (saved && chosen === null) {
      chosen = saved;
      notify();
    }
  } catch {
    // Nothing saved or unreadable: the first place it is.
  }
}

/** The place chosen last (not yet checked against the business's active places), or null. */
export const chosenLocationId = (): string | null => chosen;

/** Works in another place from now on, on every screen. */
export function chooseLocation(id: string) {
  chosen = id;
  notify();
  if (Platform.OS === "web") globalThis.localStorage?.setItem(KEY, id);
  else void SecureStore.setItemAsync(KEY, id).catch(() => undefined);
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  void restore();
  return () => void listeners.delete(listener);
};

/**
 * The business and place the app works in: the member's first business, and in it the place they chose (or the first
 * active one) with the list of all active places for the screens that offer the choice. `attempt` reloads.
 */
export function useWorkspace(attempt = 0): Workspace {
  const { api, signedIn } = useApp();
  const [loaded, setLoaded] = useState<Workspace>({ state: "loading" });
  const choice = useSyncExternalStore(
    subscribe,
    () => chosen,
    () => null,
  );
  useEffect(() => {
    if (!signedIn) return;
    let cancelled = false;
    void (async () => {
      try {
        const { data: me } = await api.GET("/v1/me");
        if (!me) throw new Error("profile unavailable");
        const org = me.memberships[0];
        if (!org) {
          if (!cancelled) setLoaded({ state: "no-businesses" });
          return;
        }
        const { data } = await api.GET("/v1/orgs/{orgId}/locations", {
          params: { path: { orgId: org.orgId } },
        });
        const locations = (data?.items ?? []).filter((l) => l.status === "ACTIVE");
        const location = pickPlace(locations, chosen);
        if (!location) throw new Error("no location");
        if (!cancelled)
          setLoaded({
            state: "ready",
            orgId: org.orgId,
            orgName: org.orgName,
            orgSlug: org.orgSlug,
            location,
            locations,
          });
      } catch {
        if (!cancelled) setLoaded({ state: "error" });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [api, signedIn, attempt]);
  // The choice changes `location` without asking the server again; the object stays the same while nothing changes.
  const workspace = useMemo<Workspace>(() => {
    if (loaded.state !== "ready") return loaded;
    const location = pickPlace(loaded.locations, choice) ?? loaded.location;
    return location === loaded.location ? loaded : { ...loaded, location };
  }, [loaded, choice]);
  if (signedIn === false) return { state: "signed-out" };
  return workspace;
}

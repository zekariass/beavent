import { useEffect, useSyncExternalStore } from "react";

import { DEFAULT_SCOPE, rememberScope, rememberedScope, type Scope } from "../lib/places";

// One value for the whole app session, shared by Explore, Search and Saved: switching on one is switching on all
// (MARKETPLACE_NAVIGATION §4). The last choice is kept on the device.
let current: Scope = DEFAULT_SCOPE;
let loaded = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The scope the person is browsing (Beauty first on a fresh install) and a way to change it. */
export function useScope(): [Scope, (scope: Scope) => void] {
  const scope = useSyncExternalStore(
    subscribe,
    () => current,
    () => DEFAULT_SCOPE,
  );
  useEffect(() => {
    if (loaded) return;
    loaded = true;
    void rememberedScope().then((stored) => {
      if (stored !== current) {
        current = stored;
        emit();
      }
    });
  }, []);
  const set = (next: Scope) => {
    if (next === current) return;
    current = next;
    emit();
    void rememberScope(next);
  };
  return [scope, set];
}

// The vendor endpoints are shared with the web (@beavent/venue); this file adds the hook that loads one of them.
import type { ApiClient } from "@beavent/api-client";
import { useApp } from "@beavent/native";
import { useCallback, useEffect, useRef, useState } from "react";

import { HttpError, isOffline } from "@beavent/venue/vendors-api";

export * from "@beavent/venue/vendors-api";

export type Resource<T> =
  | { status: "loading" }
  | {
      status: "ready";
      data: T;
      /** When it was read (ms), so "has it expired" is not decided during render. */ at: number;
    }
  | { status: "error"; offline: boolean; notFound: boolean };

/**
 * Loads something when the screen mounts and again on `reload()`: loading (skeleton), ready, or an error that says
 * whether the phone is offline or the thing is gone. `enabled` false keeps it idle (signed out).
 */
export function useResource<T>(
  load: (api: ApiClient) => Promise<T>,
  deps: readonly unknown[],
  enabled = true,
): { state: Resource<T>; reload: () => void; set: (data: T) => void } {
  const { api } = useApp();
  const [state, setState] = useState<Resource<T>>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const loader = useRef(load);
  useEffect(() => {
    loader.current = load;
  });
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    void attempt;
    loader
      .current(api)
      .then((data) => !cancelled && setState({ status: "ready", data, at: Date.now() }))
      .catch(
        (error: unknown) =>
          !cancelled &&
          setState((was) =>
            // Keep what is on screen when only a refresh failed.
            was.status === "ready"
              ? was
              : {
                  status: "error",
                  offline: isOffline(error),
                  notFound: error instanceof HttpError && error.status === 404,
                },
          ),
      );
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [api, attempt, enabled, ...deps]);
  const reload = useCallback(() => {
    setState({ status: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  const set = useCallback((data: T) => setState({ status: "ready", data, at: Date.now() }), []);
  return { state, reload, set };
}

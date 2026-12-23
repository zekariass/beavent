import { useApp } from "@beavent/native";
import { useFocusEffect } from "expo-router";
import { useCallback, useMemo, useRef, useState } from "react";

import { useAccess } from "@/access/provider";
import { vendorOrgs, type VendorOrg } from "@/logic/vendors";

export type VendorWorkspace =
  | { state: "signed-out" }
  | { state: "loading" }
  | { state: "error" }
  /** Signed in, but no business offers event services to this person: the screens say so. */
  | { state: "denied" }
  | ({ state: "ready" } & VendorOrg);

/** The event-services business the person works for (the first that qualifies) and what they may do in it. */
export function useVendorWorkspace(): VendorWorkspace {
  const { value } = useAccess();
  return useMemo<VendorWorkspace>(() => {
    if (value.state === "signed-out") return { state: "signed-out" };
    if (value.state === "loading") return { state: "loading" };
    if (value.state === "error") return { state: "error" };
    const org = vendorOrgs(value.access)[0];
    return org ? { state: "ready", ...org } : { state: "denied" };
  }, [value]);
}

/** Why a load failed: no connection, a right the person lacks, or the server. */
export type Failure = "offline" | "forbidden" | "error";

export type Remote<T> =
  | { state: "loading" }
  | { state: "ready"; data: T }
  | { state: "failed"; why: Failure };

/** What an API call gives back (the shape `openapi-fetch` returns). */
interface Answer<T> {
  data?: T | undefined;
  response: { status: number };
}

/**
 * Loads from the vendor API when the screen comes into view (so a list is fresh after a quote was sent on the screen
 * above) and on `reload`. A later failure keeps what was loaded and says nothing: only a first load shows a problem.
 * `fetcher` must be stable (wrap it in `useCallback`); it returns null while it cannot run yet.
 */
export function useRemote<T>(
  fetcher: () => Promise<Answer<T> | null>,
): [Remote<T>, () => void, (data: T) => void] {
  const { signedIn } = useApp();
  const [state, setState] = useState<Remote<T>>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const loaded = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      let cancelled = false;
      void (async () => {
        try {
          const answer = await fetcher();
          if (cancelled || !answer) return;
          if (answer.data !== undefined) {
            loaded.current = true;
            setState({ state: "ready", data: answer.data });
          } else if (!loaded.current)
            setState({
              state: "failed",
              why: answer.response.status === 403 ? "forbidden" : "error",
            });
        } catch {
          if (!cancelled && !loaded.current) setState({ state: "failed", why: "offline" });
        }
      })();
      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps -- `attempt` re-runs the load on `reload`
    }, [fetcher, signedIn, attempt]),
  );
  const reload = useCallback(() => {
    loaded.current = false;
    setState({ state: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  const set = useCallback((data: T) => {
    loaded.current = true;
    setState({ state: "ready", data });
  }, []);
  return [state, reload, set];
}

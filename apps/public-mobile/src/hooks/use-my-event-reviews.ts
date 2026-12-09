import { useApp } from "@beavent/native";
import type { Schemas } from "@beavent/api-client";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

import { outcome } from "@/wallet/api.ts";

export type MyEventReviews = Schemas["MyEventReviews"];

/** Where the person's event reviews stand: asked, answered, or why not (no connection is told apart from a failure). */
export type MyEventReviewsState =
  | { kind: "loading" }
  | { kind: "offline" }
  | { kind: "error" }
  | { kind: "ready"; data: MyEventReviews };

/**
 * `GET /v1/me/event-reviews`: events the person was admitted to that wait for a review, and the reviews they wrote.
 * Asks again whenever the screen gains focus and when `refresh` is called (after a change). Does nothing signed out.
 */
export function useMyEventReviews(): { state: MyEventReviewsState; refresh: () => void } {
  const { api, signedIn } = useApp();
  const [state, setState] = useState<MyEventReviewsState>({ kind: "loading" });
  const [round, setRound] = useState(0);

  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      void round; // asking again after a change is the point of this dependency
      let cancelled = false;
      void outcome(() => api.GET("/v1/me/event-reviews")).then((r) => {
        if (cancelled) return;
        if (r.ok) setState({ kind: "ready", data: r.value });
        else
          setState((old) =>
            old.kind === "ready" ? old : { kind: r.kind === "offline" ? "offline" : "error" },
          );
      });
      return () => {
        cancelled = true;
      };
    }, [api, signedIn, round]),
  );

  return { state, refresh: () => setRound((n) => n + 1) };
}

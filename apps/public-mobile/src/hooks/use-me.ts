import type { Schemas } from "@beavent/api-client";
import { useApp } from "@beavent/native";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

export type MeState =
  | { status: "loading" }
  | { status: "ready"; me: Schemas["Me"] }
  | { status: "offline" }
  | { status: "error" };

/**
 * The signed-in person (`GET /v1/me`), asked again whenever the screen is shown (so a number or email changed on
 * another screen shows at once). A request that never reached the API is `offline`; an answer that is not a person is `error`.
 */
export function useMe(): { state: MeState; retry: () => void } {
  const { api, signedIn } = useApp();
  const [state, setState] = useState<MeState>({ status: "loading" });

  const load = useCallback(() => {
    let cancelled = false;
    api
      .GET("/v1/me")
      .then(({ data }) => {
        if (!cancelled) setState(data ? { status: "ready", me: data } : { status: "error" });
      })
      .catch(() => {
        if (!cancelled) setState({ status: "offline" });
      });
    return () => {
      cancelled = true;
    };
  }, [api]);

  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      return load();
    }, [signedIn, load]),
  );

  const retry = () => {
    setState({ status: "loading" });
    load();
  };
  return { state, retry };
}

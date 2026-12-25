import { useApp } from "@beavent/native";
import type { MyGiftCard } from "@beavent/venue/gift-cards";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

export type MyGiftCardsState =
  | { status: "loading" }
  | { status: "ready"; cards: MyGiftCard[] }
  | { status: "offline" }
  | { status: "error" };

/**
 * The gift cards the signed-in person bought or was sent (`GET /v1/me/gift-cards`), asked again whenever the screen is
 * shown (a card that was just paid for or spent from shows at once). A request that never reached the API is `offline`;
 * an answer that is not a list is `error`.
 */
export function useMyGiftCards(): { state: MyGiftCardsState; retry: () => void } {
  const { api, signedIn } = useApp();
  const [state, setState] = useState<MyGiftCardsState>({ status: "loading" });

  const load = useCallback(() => {
    let cancelled = false;
    api
      .GET("/v1/me/gift-cards")
      .then(({ data }) => {
        if (!cancelled)
          setState(data ? { status: "ready", cards: data.items } : { status: "error" });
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

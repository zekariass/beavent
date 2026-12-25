import { useApp } from "@beavent/native";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

/** How many messages of the signed-in person's inbox are not read yet; asked again whenever the screen is shown. */
export function useUnread(): number {
  const { api, signedIn } = useApp();
  const [unread, setUnread] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      let cancelled = false;
      api
        .GET("/v1/me/inbox/unread")
        .then(({ data }) => !cancelled && data && setUnread(data.unread))
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [api, signedIn]),
  );
  return signedIn ? unread : 0;
}

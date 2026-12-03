import { useFocusEffect } from "expo-router";
import { useCallback } from "react";
import { AppState } from "react-native";

import { brighten } from "./brightness.ts";

/**
 * Brightens the screen while the screen is in front and the app is active, and restores it when the person leaves the
 * screen or the app goes to the background.
 */
export function useBrightScreen(active: boolean): void {
  useFocusEffect(
    useCallback(() => {
      if (!active) return;
      let restore: (() => Promise<void>) | null = null;
      let stopped = false;
      const raise = () => {
        void brighten().then((undo) => {
          if (stopped) void undo();
          else restore = undo;
        });
      };
      const lower = () => {
        const undo = restore;
        restore = null;
        if (undo) void undo();
      };
      if (AppState.currentState === "active") raise();
      const watch = AppState.addEventListener("change", (state) => {
        if (state === "active") {
          if (!restore) raise();
        } else lower();
      });
      return () => {
        stopped = true;
        watch.remove();
        lower();
      };
    }, [active]),
  );
}

import { randomId } from "@beavent/api-client";
import Constants from "expo-constants";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import { AppState, Platform } from "react-native";

import { createDoorApi } from "./api.ts";
import { DoorEngine, type DoorSnapshot } from "./engine.ts";
import { doorStorage } from "./storage.ts";

const API_URL = process.env.EXPO_PUBLIC_API_URL ?? "http://localhost:8080";
const TICK_MS = 5_000;

const DoorContext = createContext<DoorEngine | null>(null);

/**
 * The door engine for the whole app: it loads what the phone kept when the app starts, and while the app is in the
 * foreground it sends waiting scans and keeps the manifest fresh. Mounted once under the app provider.
 */
export function DoorProvider({ children }: { children: ReactNode }) {
  const [engine] = useState(
    () =>
      new DoorEngine({
        api: createDoorApi(API_URL),
        storage: doorStorage,
        now: Date.now,
        newId: randomId,
        platform: Platform.OS === "ios" ? "IOS" : Platform.OS === "android" ? "ANDROID" : "WEB",
        appVersion: Constants.expoConfig?.version,
      }),
  );
  useEffect(() => {
    void engine.start();
    let timer: ReturnType<typeof setInterval> | undefined;
    const run = () => {
      timer ??= setInterval(() => void engine.tick().catch(() => undefined), TICK_MS);
    };
    const stop = () => {
      if (timer) clearInterval(timer);
      timer = undefined;
    };
    if (AppState.currentState === "active") run();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        run();
        void engine.syncNow().catch(() => undefined);
      } else stop();
    });
    return () => {
      stop();
      subscription.remove();
    };
  }, [engine]);
  return <DoorContext.Provider value={engine}>{children}</DoorContext.Provider>;
}

export function useDoorEngine(): DoorEngine {
  const engine = useContext(DoorContext);
  if (!engine) throw new Error("useDoorEngine needs <DoorProvider>");
  return engine;
}

/** The door's state, re-rendering when it changes. */
export function useDoor(): DoorSnapshot {
  const engine = useDoorEngine();
  return useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);
}

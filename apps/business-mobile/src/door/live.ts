import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";

import { useDoor, useDoorEngine } from "./provider.tsx";
import type { DoorCountersSnapshot } from "./types.ts";

const EVERY_MS = 5_000;

export type LiveCounters =
  | { state: "loading" }
  | { state: "ready"; data: DoorCountersSnapshot; at: number; stale: boolean }
  | { state: "error" };

/**
 * The door counters of this phone's event or date (plan 7.4), asked for again every few seconds while the app is in the
 * foreground and the phone is online. The server's live channel needs a person's sign-in and a phone that is a gate has
 * none, so the phone polls its own snapshot endpoint (refetch, never deltas). Offline it keeps the last numbers and says
 * they are old; before the first answer it is `loading`.
 */
export function useLiveCounters(): { counters: LiveCounters; reload: () => void } {
  const engine = useDoorEngine();
  const door = useDoor();
  const [counters, setCounters] = useState<LiveCounters>({ state: "loading" });
  const [attempt, setAttempt] = useState(0);
  const last = useRef<{ data: DoorCountersSnapshot; at: number } | null>(null);
  const paired = door.phase === "paired";

  useEffect(() => {
    if (!paired) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      if (cancelled) return;
      if (AppState.currentState === "active") {
        try {
          const data = await engine.liveCounters();
          if (cancelled) return;
          last.current = { data, at: Date.now() };
          setCounters({ state: "ready", data, at: last.current.at, stale: false });
        } catch {
          if (cancelled) return;
          setCounters(
            last.current ? { state: "ready", ...last.current, stale: true } : { state: "error" },
          );
        }
      }
      timer = setTimeout(() => void run(), EVERY_MS);
    };
    void run();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [engine, paired, attempt]);

  const reload = useCallback(() => {
    setCounters({ state: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  return { counters, reload };
}

import type { Schemas } from "@beavent/api-client";
import { useApp } from "@beavent/native";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

import type { Workspace } from "@/hooks/use-workspace";

export type CalendarData = Schemas["Calendar"];
/** Why the calendar could not be had: the phone has no connection, the server said no or failed, or the role has no calendar. */
export type CalendarProblem = "offline" | "error" | "forbidden";

export interface CalendarState {
  /** The answer for the dates asked for; null until the first one. */
  data: CalendarData | null;
  /** The last good answer for any dates, kept while a later one fails (the "saved view"). */
  saved: { data: CalendarData; at: number } | null;
  /** When `data` was loaded (epoch ms). */
  at: number | null;
  /** The last try failed; `data` may still hold an older answer for the same dates. */
  problem: CalendarProblem | null;
  reload: () => void;
}

/**
 * The location's calendar from `from` to `to` (local dates, inclusive), loaded when the screen comes into view, again
 * every 15 seconds while it is open (the console streams; the phone checks), and on `reload`. A failed check keeps what
 * was loaded and says why (`problem`); a fetch that throws is a missing connection (`offline`).
 */
export function useCalendar(workspace: Workspace, from: string, to: string = from): CalendarState {
  const { api } = useApp();
  const key = workspace.state === "ready" ? `${workspace.location.id}|${from}|${to}` : "";
  const [loaded, setLoaded] = useState<{ key: string; data: CalendarData; at: number } | null>(
    null,
  );
  const [saved, setSaved] = useState<{ place: string; data: CalendarData; at: number } | null>(
    null,
  );
  const [failed, setFailed] = useState<{ key: string; why: CalendarProblem } | null>(null);
  const [tick, setTick] = useState(0);

  useFocusEffect(
    useCallback(() => {
      const timer = setInterval(() => setTick((n) => n + 1), 15_000);
      return () => clearInterval(timer);
    }, []),
  );

  useFocusEffect(
    useCallback(() => {
      if (workspace.state !== "ready") return;
      let cancelled = false;
      api
        .GET("/v1/orgs/{orgId}/calendar", {
          params: {
            path: { orgId: workspace.orgId },
            query: { locationId: workspace.location.id, from, to },
          },
        })
        .then(({ data, response }) => {
          if (cancelled) return;
          if (data) {
            const now = Date.now();
            setLoaded({ key, data, at: now });
            setSaved({ place: workspace.location.id, data, at: now });
            setFailed(null);
          } else setFailed({ key, why: response.status === 403 ? "forbidden" : "error" });
        })
        .catch(() => !cancelled && setFailed({ key, why: "offline" }));
      return () => {
        cancelled = true;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps -- `tick` re-runs the fetch on each poll
    }, [api, workspace, from, to, key, tick]),
  );

  const current = loaded && loaded.key === key ? loaded : null;
  return {
    data: current?.data ?? null,
    // The saved view is the same place's, never another place's calendar.
    saved:
      saved && workspace.state === "ready" && saved.place === workspace.location.id ? saved : null,
    at: current?.at ?? null,
    problem: failed && failed.key === key ? failed.why : null,
    reload: () => {
      setFailed(null);
      setTick((n) => n + 1);
    },
  };
}

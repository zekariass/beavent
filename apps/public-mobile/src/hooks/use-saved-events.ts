import type { Schemas } from "@beavent/api-client";
import { useApp } from "@beavent/native";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

import { KEEP } from "../lib/offline-cache.ts";
import { offlineCache } from "../lib/offline.ts";

/** What the person saved: places and events, and how fresh that is. */
export interface SavedList {
  places: Schemas["SavedEntry"][];
  events: Schemas["SavedEventEntry"][];
}

export type SavedLoad =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; list: SavedList; stale: "offline" | "failed" | null; at: number };

// The last answer, so the tab opens at once, and still shows something when there is no connection. In memory for the
// session, and in the keystore (a few dozen rows, emptied at sign-out) for the next start of the app.
let cache: { list: SavedList; at: number } | null = null;

/**
 * The whole saved list in one request (places and events), reloaded when the tab comes into view. When the request
 * fails and an earlier answer is at hand, that is shown as stale (`offline` when there was no connection at all).
 */
export function useSavedList() {
  const { api, signedIn } = useApp();
  const [load, setLoad] = useState<SavedLoad>(() =>
    cache
      ? { status: "ready", list: cache.list, stale: null, at: cache.at }
      : { status: "loading" },
  );

  const reload = useCallback(
    (isCurrent: () => boolean = () => true) => {
      const fail = async (stale: "offline" | "failed") => {
        // After a restart there is no copy in memory yet: the one on the phone is read.
        if (!cache) {
          const kept = await offlineCache.read<SavedList>("saved");
          if (kept) cache = { list: kept.value, at: kept.savedAt };
        }
        if (!isCurrent()) return;
        setLoad(
          cache ? { status: "ready", list: cache.list, stale, at: cache.at } : { status: "error" },
        );
      };
      api
        .GET("/v1/me/saved")
        .then(({ data }) => {
          if (!isCurrent()) return;
          if (!data) return void fail("failed");
          const list = { places: data.items, events: data.events ?? [] };
          cache = { list, at: Date.now() };
          void offlineCache.write(
            "saved",
            { places: list.places.slice(0, KEEP), events: list.events.slice(0, KEEP) },
            cache.at,
          );
          setLoad({ status: "ready", list, stale: null, at: cache.at });
        })
        .catch(() => void fail("offline"));
    },
    [api],
  );

  useFocusEffect(
    useCallback(() => {
      if (!signedIn) {
        cache = null;
        return;
      }
      let cancelled = false;
      reload(() => !cancelled);
      return () => {
        cancelled = true;
      };
    }, [reload, signedIn]),
  );

  const retry = () => {
    setLoad({ status: "loading" });
    reload();
  };
  return { load, retry };
}

/**
 * Saves or unsaves one event at once and puts it back if the request failed. `removed` is the events taken off since the
 * list was loaded: their rows stay (with Undo) until the person leaves the tab and it reloads.
 */
export function useEventSaving() {
  const { api } = useApp();
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const [failed, setFailed] = useState(false);

  const mark = (eventId: string, off: boolean) =>
    setRemoved((current) => {
      const copy = new Set(current);
      if (off) copy.add(eventId);
      else copy.delete(eventId);
      return copy;
    });

  const toggle = (eventId: string) => {
    const off = !removed.has(eventId);
    setFailed(false);
    mark(eventId, off);
    const params = { params: { path: { eventId } } };
    const undo = () => {
      mark(eventId, !off);
      setFailed(true);
    };
    (off
      ? api.DELETE("/v1/me/saved/events/{eventId}", params)
      : api.PUT("/v1/me/saved/events/{eventId}", params)
    )
      .then(({ response }) => !response.ok && undo())
      .catch(undo);
  };

  // Leaving the tab ends the Undo window: the next visit reloads the list without them.
  useFocusEffect(
    useCallback(
      () => () => {
        setRemoved(new Set());
        setFailed(false);
      },
      [],
    ),
  );

  return { removed, failed, toggle };
}

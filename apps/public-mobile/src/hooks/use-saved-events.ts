import type { Schemas } from "@beavent/api-client";
import { useApp } from "@beavent/native";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

/** What the person saved: places and events, and how fresh that is. */
export interface SavedList {
  places: Schemas["SavedEntry"][];
  events: Schemas["SavedEventEntry"][];
}

export type SavedLoad =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; list: SavedList; stale: "offline" | "failed" | null; at: number };

// The last answer in this session, so the tab opens at once, and still shows something when there is no connection.
// Kept in memory only: nothing about a person's saved list is written to the phone.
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
      const fail = (stale: "offline" | "failed") => {
        if (!isCurrent()) return;
        setLoad(
          cache ? { status: "ready", list: cache.list, stale, at: cache.at } : { status: "error" },
        );
      };
      api
        .GET("/v1/me/saved")
        .then(({ data }) => {
          if (!isCurrent()) return;
          if (!data) return fail("failed");
          const list = { places: data.items, events: data.events ?? [] };
          cache = { list, at: Date.now() };
          setLoad({ status: "ready", list, stale: null, at: cache.at });
        })
        .catch(() => fail("offline"));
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

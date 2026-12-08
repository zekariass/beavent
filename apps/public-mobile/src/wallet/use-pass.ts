import { useApp } from "@beavent/native";
import { useFocusEffect } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { walletApi } from "./api.ts";
import { walletStore } from "./kv.ts";
import { stepsOf, type Step, type WalletEntry } from "./model.ts";
import { syncOne } from "./sync.ts";

export interface Pass {
  /** What is on the phone for this ticket (or just fetched); null until known. */
  entry: WalletEntry | null;
  /** Reading the phone and asking the server: nothing to show yet. */
  loading: boolean;
  /** The server no longer knows this ticket for this person. */
  gone: boolean;
  /** The last refresh did not happen: no connection, or the server failed. */
  offline: boolean;
  error: boolean;
  /** The pass was confirmed by the server just now. */
  refreshed: boolean;
  now: number;
  refresh: () => void;
}

/**
 * One ticket for the pass screen: the saved copy at once, then confirmed by the API whenever the screen comes into view.
 * With no connection the saved copy is the pass; a ticket that was given away or taken back is corrected here as soon as
 * the phone can ask.
 */
export function usePass(id: string): Pass {
  const { api, signedIn } = useApp();
  const calls = useMemo(() => walletApi(api), [api]);
  const [entry, setEntry] = useState<WalletEntry | null>(null);
  const [loading, setLoading] = useState(true);
  const [gone, setGone] = useState(false);
  const [offline, setOffline] = useState(false);
  const [error, setError] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const [now, setNow] = useState(0);
  const token = useRef(0);

  const refresh = useCallback(() => {
    if (!signedIn) return;
    const mine = ++token.current;
    void (async () => {
      const saved = await walletStore.get(id);
      if (mine !== token.current) return;
      if (saved) {
        setEntry(saved);
        setNow(Date.now());
        setLoading(false);
      }
      const result = await syncOne(calls, walletStore, id, Date.now());
      if (mine !== token.current) return;
      setNow(Date.now());
      setLoading(false);
      if (result.status === "ok") {
        setEntry(result.entry);
        setGone(false);
        setOffline(false);
        setError(false);
        setRefreshed(true);
      } else if (result.status === "gone") {
        setEntry(null);
        setGone(true);
      } else {
        setRefreshed(false);
        setOffline(result.status === "offline");
        setError(result.status === "error" || result.status === "unauthorized");
      }
    })();
  }, [calls, id, signedIn]);

  useFocusEffect(
    useCallback(() => {
      refresh();
      return () => {
        token.current += 1; // an answer that arrives after leaving is of no use
      };
    }, [refresh]),
  );

  return { entry, loading, gone, offline, error, refreshed, now, refresh };
}

/**
 * Where a ticket sits among the others bought with it (same order and date), from the copy on the phone: no request, so
 * it works offline. `null` when it is the only one still good. Read again whenever the pass is refreshed.
 */
export function useSteps(ticketId: string, refreshedAt: number): Step | null {
  const [step, setStep] = useState<Step | null>(null);
  useEffect(() => {
    let live = true;
    void walletStore
      .load()
      .then((saved) => {
        if (live) setStep(saved ? stepsOf(saved.entries, ticketId, Date.now()) : null);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [ticketId, refreshedAt]);
  return step;
}

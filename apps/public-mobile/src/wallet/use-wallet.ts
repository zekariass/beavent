import { useApp } from "@beavent/native";
import { useCallback, useMemo, useRef, useState } from "react";

import { walletApi, outcome } from "./api.ts";
import { walletStore } from "./kv.ts";
import { staleNotice, type StaleNotice, type TicketTransfer, type WalletEntry } from "./model.ts";
import { syncWallet } from "./sync.ts";

export interface Wallet {
  /** The saved copy has been read (and a first refresh tried); before that the screen shows a skeleton. */
  settled: boolean;
  entries: WalletEntry[];
  /** Offers other people made to this person (only known while online). */
  offers: TicketTransfer[];
  /** When the list was last refreshed in full. */
  savedAt: number | null;
  /** What the screen decided was upcoming is judged at this time, not on every render. */
  now: number;
  refreshing: boolean;
  /** The latest refresh failed and nothing is saved to show instead. */
  failed: boolean;
  /** The latest refresh could not reach the server (as opposed to the server refusing). */
  offline: boolean;
  /** Whether and how to warn that what is shown may be old. */
  notice: StaleNotice;
  refresh: () => void;
}

/**
 * The person's tickets: what is saved on the phone at once (so Bookings and the pass open without a connection), then a
 * refresh from the API whenever `refresh` is called (the screens call it when they come into view).
 */
export function useWallet(): Wallet {
  const { api, signedIn } = useApp();
  const walletCalls = useMemo(() => walletApi(api), [api]);
  const [entries, setEntries] = useState<WalletEntry[]>([]);
  const [offers, setOffers] = useState<TicketTransfer[]>([]);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [now, setNow] = useState(0);
  const [settled, setSettled] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [failed, setFailed] = useState(false);
  const [offline, setOffline] = useState(false);
  const [refreshed, setRefreshed] = useState(false);
  const running = useRef(false);
  const read = useRef(false);

  const refresh = useCallback(() => {
    if (!signedIn || running.current) return;
    running.current = true;
    setRefreshing(true);
    void (async () => {
      try {
        if (!read.current) {
          read.current = true;
          const saved = await walletStore.load();
          if (saved) {
            setEntries(saved.entries);
            setSavedAt(saved.savedAt);
            setNow(Date.now());
            setSettled(true);
          }
        }
        const [result, incoming] = await Promise.all([
          syncWallet(walletCalls, walletStore, Date.now()),
          outcome(() => api.GET("/v1/me/ticket-transfers")),
        ]);
        setNow(Date.now());
        setOffline(result.status === "offline");
        setRefreshed(result.status === "ok");
        if (result.snapshot) {
          setEntries(result.snapshot.entries);
          setSavedAt(result.snapshot.savedAt);
        }
        setFailed(result.status !== "ok" && result.status !== "partial" && !result.snapshot);
        if (incoming.ok) setOffers(incoming.value.items.filter((o) => o.role === "RECIPIENT"));
      } finally {
        running.current = false;
        setRefreshing(false);
        setSettled(true);
      }
    })();
  }, [api, signedIn, walletCalls]);

  // Signed out: nothing of the last person's tickets may stay on screen (the saved copy is cleared by the root layout).
  const [wasSignedIn, setWasSignedIn] = useState(signedIn);
  if (wasSignedIn !== signedIn) {
    setWasSignedIn(signedIn);
    if (!signedIn) {
      setEntries([]);
      setOffers([]);
      setSavedAt(null);
      setRefreshed(false);
    }
  }

  return {
    settled,
    entries,
    offers,
    savedAt,
    now,
    refreshing,
    failed,
    offline,
    notice: staleNotice({ refreshed, savedAt }, now),
    refresh,
  };
}

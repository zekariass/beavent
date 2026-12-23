import { useApp } from "@beavent/native";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";

import { fetchBookings, fetchRequestsWithAnswers, isOffline } from "./api";
import { groupQuotes, type QuoteGroup, type QuoteRequest, type VendorBooking } from "./model";

export type Quotes =
  | { status: "loading" }
  | { status: "error"; offline: boolean }
  | { status: "ready"; groups: QuoteGroup[]; earlier: QuoteRequest[]; count: number };

/**
 * The person's quote requests grouped for the Bookings tab (V-05), read again whenever the tab comes into view. Nothing
 * is read while signed out. A refresh that fails keeps what is on screen.
 */
export function useMyQuotes(): { quotes: Quotes; reload: () => void } {
  const { api, signedIn } = useApp();
  const [quotes, setQuotes] = useState<Quotes>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      void attempt; // a retry asks again; the dependency is the point
      let cancelled = false;
      fetchRequestsWithAnswers(api)
        .then((requests) => {
          if (!cancelled) setQuotes({ status: "ready", ...groupQuotes(requests, Date.now()) });
        })
        .catch((error: unknown) => {
          if (!cancelled)
            setQuotes((was) =>
              was.status === "ready" ? was : { status: "error", offline: isOffline(error) },
            );
        });
      return () => {
        cancelled = true;
      };
    }, [api, signedIn, attempt]),
  );
  return {
    quotes,
    reload: () => {
      setQuotes({ status: "loading" });
      setAttempt((n) => n + 1);
    },
  };
}

/**
 * The person's vendor bookings, read when the tab comes into view, with when they were read; `null` until read (or when
 * it could not be).
 */
export function useMyVendorBookings(): { items: VendorBooking[]; at: number } | null {
  const { api, signedIn } = useApp();
  const [bookings, setBookings] = useState<{ items: VendorBooking[]; at: number } | null>(null);
  useFocusEffect(
    useCallback(() => {
      if (!signedIn) return;
      let cancelled = false;
      fetchBookings(api)
        .then((items) => !cancelled && setBookings({ items, at: Date.now() }))
        .catch(() => undefined);
      return () => {
        cancelled = true;
      };
    }, [api, signedIn]),
  );
  return bookings;
}

import { useApp } from "@beavent/native";
import { useCallback, useEffect, useRef, useState } from "react";

import type { TicketOptions } from "@/tickets/model.ts";

/** What one ticket costs the buyer all in (fees and tax), by ticket type id. */
export type AllInPrices = Record<string, { totalMinor: number; feesMinor: number }>;

export type CodeNote = "ACCESS" | "NOT_VALID" | "RATE" | "ERROR";

export interface TicketOptionsState {
  options: TicketOptions | null;
  /** `loading` until the first answer; `error` when the server could not answer; `offline` when nothing was reachable. */
  status: "loading" | "ready" | "error" | "offline";
  /** The access code that unlocked hidden ticket types, kept for the checkout. */
  accessCode: string;
  allIn: AllInPrices;
  refresh: () => void;
  /** Tries an access code: its hidden ticket types join the list when it works. */
  unlock: (code: string) => Promise<CodeNote>;
}

/**
 * The ticket types of an event date with how many are left, and the all-in price of each (DD6: the price on the screen is
 * the price paid, so the price endpoint is asked for one of each). The event page and the checkout both read it from here.
 */
export function useTicketOptions(
  organizer: string,
  event: string,
  occurrenceId?: string,
  initialAccessCode = "",
  /** `false` for an event that is not sold (cancelled, postponed, over): nothing is asked and `status` is `ready`. */
  enabled = true,
): TicketOptionsState {
  const { api } = useApp();
  const [options, setOptions] = useState<TicketOptions | null>(null);
  const [status, setStatus] = useState<TicketOptionsState["status"]>("loading");
  const [accessCode, setAccessCode] = useState(initialAccessCode);
  const [allIn, setAllIn] = useState<AllInPrices>({});
  const [again, setAgain] = useState(0);
  const latest = useRef(0);

  const load = useCallback(
    async (
      code: string,
    ): Promise<{ ok: boolean; offline: boolean; status?: number; data?: TicketOptions }> => {
      try {
        const { data, response } = await api.GET(
          "/v1/public/events/{organizerSlug}/{eventSlug}/tickets",
          {
            params: {
              path: { organizerSlug: organizer, eventSlug: event },
              query: occurrenceId ? { occurrenceId } : {},
              header: code ? { "X-Access-Code": code } : {},
            },
          },
        );
        return data
          ? { ok: true, offline: false, data }
          : { ok: false, offline: false, status: response.status };
      } catch {
        return { ok: false, offline: true };
      }
    },
    [api, organizer, event, occurrenceId],
  );

  useEffect(() => {
    if (!enabled) return;
    const run = ++latest.current;
    void (async () => {
      const result = await load(accessCode);
      if (run !== latest.current) return;
      if (!result.data) {
        setStatus(result.offline ? "offline" : "error");
        return;
      }
      setOptions(result.data);
      setStatus("ready");
      // The all-in prices: one ticket of each paid type that is on sale (the order summary has the exact total anyway).
      const paid = result.data.items
        .filter((x) => x.state === "ON_SALE" && x.pricing === "PAID" && x.minPerOrder <= 1)
        .slice(0, 12);
      const answers = await Promise.all(
        paid.map(async (x) => {
          try {
            const { data } = await api.POST("/v1/public/events/{organizerSlug}/{eventSlug}/quote", {
              params: { path: { organizerSlug: organizer, eventSlug: event } },
              body: {
                occurrenceId: result.data!.occurrenceId,
                items: [{ ticketTypeId: x.id, quantity: 1 }],
                ...(accessCode && x.unlocked ? { accessCode } : {}),
              },
            });
            return data
              ? ([x.id, { totalMinor: data.totalMinor, feesMinor: data.feesMinor }] as const)
              : null;
          } catch {
            return null;
          }
        }),
      );
      if (run === latest.current) setAllIn(Object.fromEntries(answers.filter((a) => a !== null)));
    })();
  }, [api, load, accessCode, again, organizer, event, enabled]);

  const refresh = useCallback(() => {
    setStatus((s) => (s === "ready" ? s : "loading"));
    setAgain((n) => n + 1);
  }, []);

  const unlock = useCallback(
    async (code: string): Promise<CodeNote> => {
      const typed = code.trim();
      if (!typed) return "NOT_VALID";
      try {
        const { data, response } = await api.GET(
          "/v1/public/events/{organizerSlug}/{eventSlug}/tickets",
          {
            params: {
              path: { organizerSlug: organizer, eventSlug: event },
              query: occurrenceId ? { occurrenceId } : {},
              header: { "X-Access-Code": typed },
            },
          },
        );
        if (!data) return response.status === 429 ? "RATE" : "ERROR";
        if (data.accessCodeStatus !== "APPLIED") return "NOT_VALID";
        setAccessCode(typed);
        return "ACCESS";
      } catch {
        return "ERROR";
      }
    },
    [api, organizer, event, occurrenceId],
  );

  return { options, status: enabled ? status : "ready", accessCode, allIn, refresh, unlock };
}

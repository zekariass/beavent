// Fakes for the wallet tests: an in-memory keystore, a scriptable API, and tickets shaped like the contract's.
import { randomBytes, randomUUID } from "node:crypto";

import type { Ticket } from "../src/wallet/model.ts";
import type { KeyValue } from "../src/wallet/store.ts";
import type { Outcome, WalletApi } from "../src/wallet/sync.ts";

export const qrText = () => `BV1.${randomBytes(32).toString("base64url")}`;

export function memoryKeystore(): KeyValue & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: async (k) => data.get(k) ?? null,
    set: async (k, v) => void data.set(k, v),
    remove: async (k) => void data.delete(k),
  };
}

export const NOW = Date.parse("2026-12-03T09:00:00Z");
export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

export function ticket(extra: Partial<Ticket> = {}, startsInMs = 2 * DAY): Ticket {
  const id = randomUUID();
  return {
    id,
    serial: "7KQ2-9FXD",
    status: "VALID",
    orderId: randomUUID(),
    orderNumber: "EV-1042",
    unitIndex: 1,
    admissionIndex: 1,
    ticketType: { id: randomUUID(), name: { en: "General", am: "መደበኛ" } },
    event: {
      eventId: "11111111-1111-4111-8111-111111111111",
      organizerSlug: "fendika",
      eventSlug: "jazz-night",
      title: "Addis Jazz Night",
      occurrenceId: "22222222-2222-4222-8222-222222222222",
      startsAt: new Date(NOW + startsInMs).toISOString(),
      timezone: "Africa/Addis_Ababa",
    },
    issuedAt: new Date(NOW - DAY).toISOString(),
    ...extra,
  } as Ticket;
}

/** A scriptable server: what each call answers, and a log of the calls. */
export function fakeApi(state: {
  list?: Outcome<Ticket[]>;
  details?: Map<string, Outcome<Ticket>>;
  place?: Outcome<{ name: string; landmark?: string } | null>;
}): WalletApi & { calls: string[]; maxParallel: number } {
  let running = 0;
  const api = {
    calls: [] as string[],
    maxParallel: 0,
    async list() {
      api.calls.push("list");
      return state.list ?? { ok: false as const, kind: "offline" as const };
    },
    async detail(id: string) {
      api.calls.push(`detail:${id}`);
      running += 1;
      api.maxParallel = Math.max(api.maxParallel, running);
      await new Promise((r) => setTimeout(r, 2));
      running -= 1;
      return state.details?.get(id) ?? { ok: false as const, kind: "offline" as const };
    },
    async place() {
      api.calls.push("place");
      return state.place ?? { ok: true as const, value: null };
    },
  };
  return api;
}

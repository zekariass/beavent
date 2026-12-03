// Refreshing the wallet from the API into the store. Written against a small `WalletApi` (the app wraps the typed client
// in api.ts) and the store, so the rules run in unit tests: which tickets need their QR text fetched, what survives a
// failed request, how a ticket given away or taken back while the phone was offline is corrected.
import { passKind, type Place, type Ticket, type WalletEntry } from "./model.ts";
import type { Snapshot, WalletStore } from "./store.ts";

/** What a call came to: the value, or why not (offline = the request never got an answer). */
export type Outcome<T> =
  { ok: true; value: T } | { ok: false; kind: "offline" | "unauthorized" | "notFound" | "error" };

export interface WalletApi {
  /** `GET /v1/me/tickets`: the tickets without their QR text. */
  list(): Promise<Outcome<Ticket[]>>;
  /** `GET /v1/me/tickets/{id}`: one ticket with its QR text (only while it is valid and the person's). */
  detail(id: string): Promise<Outcome<Ticket>>;
  /** The venue of an event from its public page; `null` when the event has none (online). */
  place(organizerSlug: string, eventSlug: string): Promise<Outcome<Place | null>>;
}

/** What a refresh came to, for the screen. */
export interface SyncResult {
  /** `ok` = everything is fresh; `partial` = the list was refreshed but some codes could not be; others = nothing changed. */
  status: "ok" | "partial" | "offline" | "unauthorized" | "error";
  snapshot: Snapshot | null;
}

const CONCURRENCY = 4;

/** Runs `work` over `items`, at most `limit` at once, keeping the order of the results. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await work(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

/** The ticket without its QR text (the text is kept apart, in the entry). */
const withoutCode = (ticket: Ticket): WalletEntry["ticket"] => {
  const { qrSecret: _secret, ...rest } = ticket;
  return rest;
};

/**
 * Brings the store up to date. The list always decides which tickets exist and what state they are in (so a ticket
 * given away or taken back while the phone was offline is corrected here, and its saved code is dropped). A ticket that
 * is still good gets its QR text fetched again every time: the text changes when a ticket comes back through a transfer,
 * and an old one would then be refused at the door. If that fetch fails the saved text stays, and the refresh counts as
 * partial so the screen keeps saying the data may be old.
 */
export async function syncWallet(
  api: WalletApi,
  store: WalletStore,
  now: number,
): Promise<SyncResult> {
  const listed = await api.list();
  if (!listed.ok) {
    return {
      status: listed.kind === "notFound" ? "error" : listed.kind,
      snapshot: await store.load(),
    };
  }
  const before = await store.load();
  const saved = new Map((before?.entries ?? []).map((e) => [e.ticket.id, e]));
  let complete = true;

  // Places once per event, for events that still matter.
  const events = new Map<string, { organizerSlug: string; eventSlug: string }>();
  for (const t of listed.value)
    if (passKind(t, now) === "valid") events.set(t.event.eventId, t.event);
  const places = new Map<string, Place | null>();
  await mapLimit([...events.entries()], CONCURRENCY, async ([id, e]) => {
    const found = await api.place(e.organizerSlug, e.eventSlug);
    if (found.ok) places.set(id, found.value);
  });

  const entries = await mapLimit(
    listed.value,
    CONCURRENCY,
    async (ticket): Promise<WalletEntry | null> => {
      const old = saved.get(ticket.id);
      const place = places.has(ticket.event.eventId)
        ? (places.get(ticket.event.eventId) ?? undefined)
        : old?.place;
      const entry: WalletEntry = {
        ticket: withoutCode(ticket),
        ...(place ? { place } : {}),
        checkedAt: now,
      };
      if (passKind(ticket, now) !== "valid") return entry; // nothing to enter with: no code is kept
      const detail = await api.detail(ticket.id);
      if (detail.ok) {
        if (detail.value.qrSecret) entry.qrSecret = detail.value.qrSecret;
        // The detail is the fresher word on the state too (given away between the two calls).
        entry.ticket = withoutCode(detail.value);
        if (detail.value.transferredAway || detail.value.status !== "VALID") delete entry.qrSecret;
      } else if (detail.kind === "notFound") {
        return null; // no longer this person's
      } else {
        complete = false;
        if (old?.qrSecret) entry.qrSecret = old.qrSecret;
        // The list says the ticket is still good, but its code was not confirmed now.
        if (old?.checkedAt !== undefined) entry.checkedAt = old.checkedAt;
        else delete entry.checkedAt;
      }
      return entry;
    },
  );

  const kept = entries.filter((e): e is WalletEntry => e !== null);
  const savedAt = complete ? now : (before?.savedAt ?? now);
  // A first-ever partial refresh has no earlier time to keep: the snapshot then carries "now" but reports partial.
  await store.save(kept, savedAt);
  return { status: complete ? "ok" : "partial", snapshot: { savedAt, entries: kept } };
}

/**
 * Refreshes one pass on its own (opening it, or coming back to it): the ticket, its QR text and the place of the
 * event, saved into the store. Returns the entry to show, `gone` when the server no longer knows the ticket for this
 * person (it is forgotten on the phone too), or why it could not be refreshed.
 */
export async function syncOne(
  api: WalletApi,
  store: WalletStore,
  id: string,
  now: number,
): Promise<
  | { status: "ok"; entry: WalletEntry }
  | { status: "gone" }
  | { status: "offline" | "unauthorized" | "error"; entry: WalletEntry | null }
> {
  const old = await store.get(id);
  const detail = await api.detail(id);
  if (!detail.ok) {
    if (detail.kind === "notFound") {
      await store.forget(id);
      return { status: "gone" };
    }
    return { status: detail.kind, entry: old };
  }
  const t = detail.value;
  let place = old?.place;
  const found = await api.place(t.event.organizerSlug, t.event.eventSlug);
  if (found.ok) place = found.value ?? undefined;
  const entry: WalletEntry = {
    ticket: withoutCode(t),
    ...(place ? { place } : {}),
    checkedAt: now,
    ...(t.qrSecret && passKind(t, now) === "valid" ? { qrSecret: t.qrSecret } : {}),
  };
  await store.saveOne(entry, now);
  return { status: "ok", entry };
}

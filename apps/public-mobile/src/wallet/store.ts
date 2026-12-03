// What the wallet keeps on the phone so a pass opens with no connection. One key for the index (which tickets, when they
// were last refreshed) and one for each ticket. The QR text is a bearer secret for entry, so everything goes into the
// platform keystore through the `KeyValue` the app gives (expo-secure-store, see kv.ts), never into plain files, and
// `clear()` empties it all on sign-out. Nothing here logs a value.
import type { WalletEntry } from "./model.ts";

/** A small secure key-value store (async). */
export interface KeyValue {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

const VERSION = 1;
// expo-secure-store keys may hold letters, digits, ".", "-" and "_".
const INDEX_KEY = "beavent.wallet.index";
const ENTRY_KEY = (id: string) => `beavent.wallet.t.${id}`;

interface Index {
  v: number;
  /** When the whole list was last refreshed in full (epoch ms). */
  savedAt: number;
  ids: string[];
}

export interface Snapshot {
  savedAt: number;
  entries: WalletEntry[];
}

const isUuid = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id);

export class WalletStore {
  // Writes queue behind each other so a refresh and a single-ticket update never interleave on the index.
  private tail: Promise<unknown> = Promise.resolve();

  private readonly kv: KeyValue;

  constructor(kv: KeyValue) {
    this.kv = kv;
  }

  private queue<T>(work: () => Promise<T>): Promise<T> {
    const next = this.tail.then(work, work);
    this.tail = next.catch(() => undefined);
    return next;
  }

  private async readIndex(): Promise<Index | null> {
    try {
      const raw = await this.kv.get(INDEX_KEY);
      if (!raw) return null;
      const index = JSON.parse(raw) as Partial<Index>;
      if (index.v !== VERSION || typeof index.savedAt !== "number" || !Array.isArray(index.ids))
        return null;
      return { v: VERSION, savedAt: index.savedAt, ids: index.ids.filter(isUuid) };
    } catch {
      return null;
    }
  }

  private async readEntry(id: string): Promise<WalletEntry | null> {
    try {
      const raw = await this.kv.get(ENTRY_KEY(id));
      if (!raw) return null;
      const entry = JSON.parse(raw) as { v?: number; e?: WalletEntry };
      if (entry.v !== VERSION || !entry.e?.ticket || entry.e.ticket.id !== id) return null;
      return entry.e;
    } catch {
      return null;
    }
  }

  /** Everything saved, or null when nothing is. An unreadable ticket is skipped, not fatal. */
  async load(): Promise<Snapshot | null> {
    const index = await this.readIndex();
    if (!index) return null;
    const entries = (await Promise.all(index.ids.map((id) => this.readEntry(id)))).filter(
      (e): e is WalletEntry => e !== null,
    );
    return { savedAt: index.savedAt, entries };
  }

  async get(id: string): Promise<WalletEntry | null> {
    return isUuid(id) ? this.readEntry(id) : null;
  }

  /**
   * Replaces what is saved with a refreshed list. Tickets that are gone from the list are removed (their secrets with
   * them). `savedAt` moves only for a complete refresh; a partial one still corrects the list and keeps the old time.
   */
  save(entries: WalletEntry[], savedAt: number): Promise<void> {
    return this.queue(async () => {
      const before = await this.readIndex();
      const ids = entries.map((e) => e.ticket.id);
      await Promise.all(
        entries.map((e) => this.kv.set(ENTRY_KEY(e.ticket.id), JSON.stringify({ v: VERSION, e }))),
      );
      await this.kv.set(INDEX_KEY, JSON.stringify({ v: VERSION, savedAt, ids } satisfies Index));
      await Promise.all(
        (before?.ids ?? []).filter((id) => !ids.includes(id)).map((id) => this.remove1(id)),
      );
    });
  }

  /** Updates one ticket (a pass that was refreshed on its own, or a ticket just accepted). The list time is kept. */
  saveOne(entry: WalletEntry, now: number): Promise<void> {
    return this.queue(async () => {
      const index = (await this.readIndex()) ?? { v: VERSION, savedAt: 0, ids: [] };
      await this.kv.set(ENTRY_KEY(entry.ticket.id), JSON.stringify({ v: VERSION, e: entry }));
      if (!index.ids.includes(entry.ticket.id)) {
        // A ticket that arrived on its own makes the list incomplete: its time stays what it was (or the moment of
        // this save when there was no list), and the next full refresh fills in the rest.
        const savedAt = index.ids.length === 0 ? now : index.savedAt;
        await this.kv.set(
          INDEX_KEY,
          JSON.stringify({
            v: VERSION,
            savedAt,
            ids: [...index.ids, entry.ticket.id],
          } satisfies Index),
        );
      }
    });
  }

  /** Forgets one ticket (the server says it is no longer this person's). */
  forget(id: string): Promise<void> {
    return this.queue(async () => {
      const index = await this.readIndex();
      await this.remove1(id);
      if (index && index.ids.includes(id)) {
        await this.kv.set(
          INDEX_KEY,
          JSON.stringify({ ...index, ids: index.ids.filter((x) => x !== id) } satisfies Index),
        );
      }
    });
  }

  private async remove1(id: string): Promise<void> {
    if (isUuid(id)) await this.kv.remove(ENTRY_KEY(id)).catch(() => undefined);
  }

  /** Sign-out: every ticket, every secret and the index. */
  clear(): Promise<void> {
    return this.queue(async () => {
      const index = await this.readIndex();
      await Promise.all((index?.ids ?? []).map((id) => this.remove1(id)));
      await this.kv.remove(INDEX_KEY).catch(() => undefined);
    });
  }
}

// The last answers of two lists, kept on the phone so Bookings and Saved show something with no connection: the upcoming
// appointments and the saved list. Small on purpose (a few dozen rows), in the same keystore the tickets use, and emptied
// when the person signs out. A damaged or older copy reads as "nothing saved", never as an error. No React: runs in tests.
import type { KeyValue } from "../wallet/store.ts";

const VERSION = 1;
/** Rows kept per list: the next ones are what a person looks for with no connection. */
export const KEEP = 30;

/** The lists that are kept. Keystore keys may hold letters, digits, ".", "-" and "_". */
export const CACHE_KEYS = {
  appointments: "beavent.cache.appointments",
  saved: "beavent.cache.saved",
} as const;
export type CacheKey = keyof typeof CACHE_KEYS;

export interface Cached<T> {
  /** When the list was loaded (epoch ms). */
  savedAt: number;
  value: T;
}

export class OfflineCache {
  private readonly kv: KeyValue;

  constructor(kv: KeyValue) {
    this.kv = kv;
  }

  async read<T>(key: CacheKey): Promise<Cached<T> | null> {
    try {
      const raw = await this.kv.get(CACHE_KEYS[key]);
      if (!raw) return null;
      const entry = JSON.parse(raw) as { v?: number; savedAt?: number; value?: T };
      if (entry.v !== VERSION || typeof entry.savedAt !== "number" || entry.value === undefined)
        return null;
      return { savedAt: entry.savedAt, value: entry.value };
    } catch {
      return null;
    }
  }

  /** Keeps a list; a failure to write only loses the copy. */
  async write<T>(key: CacheKey, value: T, now: number): Promise<void> {
    try {
      await this.kv.set(CACHE_KEYS[key], JSON.stringify({ v: VERSION, savedAt: now, value }));
    } catch {
      /* the copy is a convenience */
    }
  }

  async clear(): Promise<void> {
    await Promise.all(
      Object.values(CACHE_KEYS).map((k) => this.kv.remove(k).catch(() => undefined)),
    );
  }
}

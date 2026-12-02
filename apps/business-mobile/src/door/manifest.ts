// The offline manifest (docs/10 §2): verifying a signed slice, keeping the tickets of the device's scope, and
// looking a ticket up by the hash of its QR text or by its serial.
import { fromBase64, utf8 } from "./bytes.ts";
import { verifyEd25519 } from "./ed25519.ts";
import { sha256Hex } from "./sha2.ts";
import type {
  DoorManifestEntry,
  DoorManifestKey,
  DoorManifestOccurrence,
  DoorManifestSlice,
} from "./types.ts";

/** What a slice must say about itself for this device to accept it. */
export interface SliceExpectation {
  deviceId: string;
  eventId: string;
  /** The device's own date; absent = every date of the event. */
  occurrenceId?: string;
  /** The version the device asked from (a slice made for another `since` is a replay). */
  since: number;
  key: DoorManifestKey;
}

export type SliceCheck =
  | { ok: true }
  | {
      ok: false;
      reason: "key" | "scope" | "since" | "digest" | "signature";
    };

const star = (value: string | undefined) => value ?? "*";

/** The text the digest covers: one line per occurrence, then one per entry (docs/10 §2.1). */
export function sliceLines(slice: DoorManifestSlice): string {
  let text = "";
  for (const o of slice.occurrences) {
    text += `O|${o.id}|${o.startsAt}|${o.endsAt}|${star(o.doorsOpenAt)}|${o.allowReentry}|${o.status}\n`;
  }
  for (const e of slice.entries) {
    text += `T|${e.ticketId}|${e.hash}|${e.serial}|${e.status}|${star(e.occurrenceId)}|${e.credentialVersion}|${e.seq}\n`;
  }
  return text;
}

/** The text the Ed25519 signature covers: a header that names the slice and its digest. */
export function sliceSignedText(slice: DoorManifestSlice): string {
  return [
    "BVM1",
    `key=${slice.keyId}`,
    `device=${slice.deviceId}`,
    `event=${slice.eventId}`,
    `occurrence=${star(slice.occurrenceId)}`,
    `since=${slice.since}`,
    `version=${slice.version}`,
    `full=${slice.full}`,
    `more=${slice.hasMore}`,
    `generated=${slice.generatedAt}`,
    `digest=${slice.digest}`,
  ].join("\n");
}

/**
 * The two checks of docs/10 §2.1 plus the scope: the slice is for this device, event and date, answers the `since` it
 * asked for, was signed by the key the device holds, its digest matches its lines, and the signature matches.
 * A slice that fails any of them is discarded by the caller.
 */
export function checkSlice(slice: DoorManifestSlice, expected: SliceExpectation): SliceCheck {
  if (slice.format !== "BVM1" || slice.keyId !== expected.key.keyId)
    return { ok: false, reason: "key" };
  if (
    slice.deviceId !== expected.deviceId ||
    slice.eventId !== expected.eventId ||
    (slice.occurrenceId ?? null) !== (expected.occurrenceId ?? null)
  )
    return { ok: false, reason: "scope" };
  // A whole manifest answers any cursor the server does not know (a version from the future) with `since: 0`.
  if (slice.since !== expected.since && !(slice.full && slice.since === 0))
    return { ok: false, reason: "since" };
  if (sha256Hex(sliceLines(slice)) !== slice.digest) return { ok: false, reason: "digest" };
  const publicKey = fromBase64(expected.key.publicKey);
  const signature = fromBase64(slice.signature);
  if (
    !publicKey ||
    !signature ||
    !verifyEd25519(publicKey, utf8(sliceSignedText(slice)), signature)
  )
    return { ok: false, reason: "signature" };
  return { ok: true };
}

/** `XXXX-XXXX` in the canonical form of docs/09 §4, from any spelling a person types; null if it cannot be one. */
export function normalizeSerial(typed: string): string | null {
  const clean = typed
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, "")
    .replace(/O/g, "0")
    .replace(/[IL]/g, "1");
  if (!/^[0-9A-HJKMNP-TV-Z]{8}$/.test(clean)) return null;
  return `${clean.slice(0, 4)}-${clean.slice(4)}`;
}

/** The QR text format of docs/09 §3: `BV1.` and 43 base64url characters. */
export const isTicketCode = (text: string): boolean => /^BV1\.[A-Za-z0-9_-]{43}$/.test(text);

/** The persisted form of the manifest (compact: one array per ticket). */
export interface StoredManifest {
  v: 1;
  deviceId: string;
  eventId: string;
  occurrenceId?: string;
  keyId: string;
  version: number;
  /** When the server generated the newest slice, and when this phone received it. */
  generatedAt: string;
  syncedAt: number;
  occurrences: DoorManifestOccurrence[];
  entries: [
    ticketId: string,
    hash: string,
    serial: string,
    status: DoorManifestEntry["status"],
    occurrenceId: string | null,
    credentialVersion: number,
    seq: number,
  ][];
}

/** The tickets of the device's scope, one entry per ticket, looked up by hash or serial. */
export class ManifestStore {
  deviceId: string;
  eventId: string;
  occurrenceId?: string;
  keyId = "";
  version = 0;
  generatedAt = "";
  syncedAt = 0;
  occurrences: DoorManifestOccurrence[] = [];
  private byTicket = new Map<string, DoorManifestEntry>();
  private byHash = new Map<string, string>();
  private bySerial = new Map<string, string>();

  constructor(deviceId: string, eventId: string, occurrenceId?: string) {
    this.deviceId = deviceId;
    this.eventId = eventId;
    this.occurrenceId = occurrenceId;
  }

  get size(): number {
    return this.byTicket.size;
  }

  /** Applies a slice that has passed `checkSlice`: a whole one drops what was held; an entry replaces its ticket. */
  apply(slice: DoorManifestSlice, receivedAt: number): void {
    if (slice.full) {
      this.byTicket.clear();
      this.byHash.clear();
      this.bySerial.clear();
    }
    for (const entry of slice.entries) {
      const old = this.byTicket.get(entry.ticketId);
      if (old) {
        this.byHash.delete(old.hash);
        this.bySerial.delete(old.serial);
      }
      this.byTicket.set(entry.ticketId, entry);
      this.byHash.set(entry.hash, entry.ticketId);
      this.bySerial.set(entry.serial, entry.ticketId);
    }
    this.occurrences = slice.occurrences;
    this.keyId = slice.keyId;
    this.version = slice.version;
    this.generatedAt = slice.generatedAt;
    this.syncedAt = receivedAt;
  }

  byCredentialHash(hash: string): DoorManifestEntry | undefined {
    const id = this.byHash.get(hash);
    return id ? this.byTicket.get(id) : undefined;
  }

  /** `serial` must already be in canonical form (see `normalizeSerial`). */
  byTicketSerial(serial: string): DoorManifestEntry | undefined {
    const id = this.bySerial.get(serial);
    return id ? this.byTicket.get(id) : undefined;
  }

  toJSON(): StoredManifest {
    return {
      v: 1,
      deviceId: this.deviceId,
      eventId: this.eventId,
      occurrenceId: this.occurrenceId,
      keyId: this.keyId,
      version: this.version,
      generatedAt: this.generatedAt,
      syncedAt: this.syncedAt,
      occurrences: this.occurrences,
      entries: [...this.byTicket.values()].map((e) => [
        e.ticketId,
        e.hash,
        e.serial,
        e.status,
        e.occurrenceId ?? null,
        e.credentialVersion,
        e.seq,
      ]),
    };
  }

  /** Reads what `toJSON` wrote; null when it is another version, device or event (then the phone downloads anew). */
  static from(
    stored: StoredManifest,
    deviceId: string,
    eventId: string,
    occurrenceId?: string,
  ): ManifestStore | null {
    if (
      stored.v !== 1 ||
      stored.deviceId !== deviceId ||
      stored.eventId !== eventId ||
      (stored.occurrenceId ?? null) !== (occurrenceId ?? null)
    )
      return null;
    const store = new ManifestStore(deviceId, eventId, occurrenceId);
    store.apply(
      {
        format: "BVM1",
        keyId: stored.keyId,
        deviceId,
        eventId,
        since: 0,
        version: stored.version,
        full: true,
        hasMore: false,
        generatedAt: stored.generatedAt,
        occurrences: stored.occurrences,
        entries: stored.entries.map(
          ([ticketId, hash, serial, status, occ, credentialVersion, seq]) => ({
            ticketId,
            hash,
            serial,
            status,
            occurrenceId: occ ?? undefined,
            credentialVersion,
            seq,
          }),
        ),
        digest: "",
        signature: "",
      },
      stored.syncedAt,
    );
    return store;
  }
}

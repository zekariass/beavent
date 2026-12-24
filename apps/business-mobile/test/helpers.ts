// A fake door server for the tests: it signs manifests exactly as docs/10 §2.1 says (with Node's Ed25519, so the
// phone's own verifier is checked against an independent implementation) and judges scans with simple rules.
import { createHash, generateKeyPairSync, randomBytes, randomUUID, sign } from "node:crypto";

import { DoorApiError, type DoorApi, type DoorStorage } from "../src/door/engine.ts";
import { sliceLines, sliceSignedText } from "../src/door/manifest.ts";
import type {
  DoorDevice,
  DoorManifestEntry,
  DoorManifestOccurrence,
  DoorManifestSlice,
  DoorScanInput,
  DoorScanResult,
} from "../src/door/types.ts";

export const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("hex");
export const qrText = () => `BV1.${randomBytes(32).toString("base64url")}`;

export function memoryStorage(): DoorStorage & {
  secrets: Map<string, string>;
  blobs: Map<string, string>;
} {
  const secrets = new Map<string, string>();
  const blobs = new Map<string, string>();
  return {
    secrets,
    blobs,
    getSecret: async (k) => secrets.get(k) ?? null,
    setSecret: async (k, v) => void secrets.set(k, v),
    removeSecret: async (k) => void secrets.delete(k),
    readBlob: async (n) => blobs.get(n) ?? null,
    writeBlob: async (n, t) => void blobs.set(n, t),
    removeBlob: async (n) => void blobs.delete(n),
    listBlobs: async (p) => [...blobs.keys()].filter((k) => k.startsWith(p)),
  };
}

export interface FakeTicket {
  ticketId: string;
  qr: string;
  serial: string;
  status: DoorManifestEntry["status"];
  occurrenceId?: string;
  credentialVersion: number;
  seq: number;
}

export class FakeServer {
  readonly deviceId = randomUUID();
  readonly eventId = randomUUID();
  readonly occurrenceId = randomUUID();
  private readonly pair = generateKeyPairSync("ed25519");
  get publicKey() {
    return this.pair.publicKey;
  }
  get privateKey() {
    return this.pair.privateKey;
  }
  keyId: string;
  publicKeyB64: string;
  tickets: FakeTicket[] = [];
  occurrence: DoorManifestOccurrence;
  seq = 0;
  online = true;
  revoked = false;
  tamper?: (slice: DoorManifestSlice) => void;
  /** Scans the server has judged, by `clientScanId` (idempotency). */
  judged = new Map<string, DoorScanResult>();
  admitted = new Map<string, number>();
  calls: string[] = [];
  received: DoorScanInput[][] = [];
  pageLimit?: number;
  offlineEnabled = true;
  deviceOccurrenceId?: string;
  failWith?: DoorApiError;
  /** Every pairing request the phone sent. */
  pairCalls: { code: string; installationId: string }[] = [];
  /** How many pairing answers to lose after the server has paired the phone. */
  losePairAnswers = 0;

  constructor(startsAt: Date, endsAt: Date, allowReentry = false) {
    const raw = Buffer.from(this.publicKey.export({ format: "jwk" }).x!, "base64url");
    this.publicKeyB64 = raw.toString("base64");
    this.keyId = createHash("sha256").update(raw).digest("hex").slice(0, 16);
    this.occurrence = {
      id: this.occurrenceId,
      startsAt: startsAt.toISOString(),
      endsAt: endsAt.toISOString(),
      allowReentry,
      status: "SCHEDULED",
    };
  }

  issue(status: FakeTicket["status"] = "VALID", occurrenceId?: string): FakeTicket {
    this.seq += 1;
    const ticket: FakeTicket = {
      ticketId: randomUUID(),
      qr: qrText(),
      serial: serial(),
      status,
      occurrenceId,
      credentialVersion: 1,
      seq: this.seq,
    };
    this.tickets.push(ticket);
    return ticket;
  }

  change(ticket: FakeTicket, patch: Partial<FakeTicket>) {
    this.seq += 1;
    Object.assign(ticket, patch, { seq: this.seq });
  }

  private device(): DoorDevice {
    return {
      id: this.deviceId,
      name: "Gate 1",
      eventId: this.eventId,
      occurrenceId: this.deviceOccurrenceId,
      status: "ACTIVE",
      offlineEnabled: this.offlineEnabled,
      registeredBy: randomUUID(),
      createdAt: new Date().toISOString(),
    };
  }

  private guard(credential?: string) {
    this.calls.push("call");
    if (this.failWith) throw this.failWith;
    if (!this.online) throw new DoorApiError("network");
    if (credential !== undefined && (this.revoked || credential !== "bvd_test"))
      throw new DoorApiError("unauthorized", 401);
  }

  slice(since: number, limit: number): DoorManifestSlice {
    const whole = since === 0 || since > this.seq;
    const all = this.tickets.filter((t) => whole || t.seq > since).sort((a, b) => a.seq - b.seq);
    const page = all.slice(0, this.pageLimit ?? limit);
    const hasMore = page.length < all.length;
    const entries: DoorManifestEntry[] = page.map((t) => ({
      ticketId: t.ticketId,
      hash: sha256(t.qr),
      serial: t.serial,
      status: t.status,
      occurrenceId: t.occurrenceId,
      credentialVersion: t.credentialVersion,
      seq: t.seq,
    }));
    const slice: DoorManifestSlice = {
      format: "BVM1",
      keyId: this.keyId,
      deviceId: this.deviceId,
      eventId: this.eventId,
      occurrenceId: this.deviceOccurrenceId,
      since: whole ? 0 : since,
      version: hasMore ? (page.at(-1)?.seq ?? since) : this.seq,
      full: whole,
      hasMore,
      generatedAt: new Date().toISOString(),
      occurrences: [this.occurrence],
      entries,
      digest: "",
      signature: "",
    };
    slice.digest = sha256(sliceLines(slice));
    slice.signature = sign(
      null,
      Buffer.from(sliceSignedText(slice), "utf8"),
      this.privateKey,
    ).toString("base64");
    this.tamper?.(slice);
    return slice;
  }

  judge(scan: DoorScanInput): DoorScanResult {
    const prior = this.judged.get(scan.clientScanId);
    if (prior) return { ...prior, replay: true };
    const hash = scan.credentialHash ?? (scan.qr ? sha256(scan.qr) : undefined);
    const t = this.tickets.find((x) => (hash ? sha256(x.qr) === hash : x.serial === scan.serial));
    let result: DoorScanResult["result"];
    let detail: string | undefined;
    if (!t) result = "NOT_FOUND";
    else if (t.status !== "VALID") {
      result = "VOID";
      detail = t.status;
    } else if ((this.admitted.get(t.ticketId) ?? 0) > 0) {
      result = scan.offline && scan.deviceResult === "ADMITTED" ? "CONFLICT" : "ALREADY_INSIDE";
      if (result === "CONFLICT") detail = "OFFLINE_DOUBLE_ADMISSION";
    } else {
      result = "ADMITTED";
      this.admitted.set(t.ticketId, 1);
    }
    const answer: DoorScanResult = {
      clientScanId: scan.clientScanId,
      scanId: randomUUID(),
      result,
      detail,
      replay: false,
      entryCount: t ? (this.admitted.get(t.ticketId) ?? 0) : 0,
      ticket: t
        ? {
            id: t.ticketId,
            serial: t.serial,
            status: t.status,
            holderName: "Selam Bekele",
            ticketType: { en: "General", am: "መደበኛ" },
            admissionIndex: 1,
          }
        : undefined,
    };
    this.judged.set(scan.clientScanId, answer);
    return answer;
  }

  /** Someone else (another phone) lets the ticket in. */
  admitElsewhere(t: FakeTicket) {
    this.admitted.set(t.ticketId, 1);
  }

  api(): DoorApi {
    return {
      pair: async (body) => {
        this.pairCalls.push({ code: body.code, installationId: body.installationId });
        this.guard();
        if (body.code !== "ABCD-2345") throw new DoorApiError("notFound", 404);
        if (this.losePairAnswers > 0) {
          // Paired on the server, but the answer never reaches the phone.
          this.losePairAnswers--;
          throw new DoorApiError("network");
        }
        return {
          device: this.device(),
          credential: "bvd_test",
          credentialExpiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          event: { id: this.eventId, title: "Timkat Night" },
        };
      },
      device: async (credential) => {
        this.guard(credential);
        return {
          device: this.device(),
          event: { id: this.eventId, title: "Timkat Night" },
          serverTime: new Date().toISOString(),
        };
      },
      key: async (credential) => {
        this.guard(credential);
        return { keyId: this.keyId, algorithm: "Ed25519", publicKey: this.publicKeyB64 };
      },
      manifest: async (credential, since, limit) => {
        this.guard(credential);
        return this.slice(since, limit);
      },
      scans: async (credential, scans) => {
        this.guard(credential);
        this.received.push(scans);
        return { results: scans.map((s) => this.judge(s)), serverTime: new Date().toISOString() };
      },
    };
  }
}

const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function serial(): string {
  const bytes = randomBytes(8);
  const chars = Array.from(bytes, (b) => ALPHABET[b % 32]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

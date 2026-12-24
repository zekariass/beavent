// The door engine: pairing, the offline manifest, deciding and queueing scans, and syncing them (docs/10). Pure
// TypeScript over three small interfaces (the API, the storage, the clock) so the whole flow runs in unit tests.
import {
  admissionOf,
  countScans,
  decideFor,
  foldAdmissions,
  workingOccurrence,
  type Admission,
} from "./decide.ts";
import {
  ManifestStore,
  checkSlice,
  isTicketCode,
  normalizeSerial,
  type StoredManifest,
} from "./manifest.ts";
import { UNREADABLE_SCAN_PREFIX } from "./sealed-storage.ts";
import { sha256Hex } from "./sha2.ts";
import type {
  DoorCounters,
  DoorCountersSnapshot,
  DoorDevice,
  DoorDeviceSelf,
  DoorManifestKey,
  DoorManifestOccurrence,
  DoorManifestSlice,
  DoorPaired,
  DoorScanInput,
  DoorScanReport,
  EarlierAdmission,
  ScanAttempt,
  ScanOutcome,
  ScanRecord,
  ScanResultCode,
} from "./types.ts";

export type DoorApiErrorKind =
  "network" | "unauthorized" | "notFound" | "rateLimited" | "invalid" | "forbidden" | "server";

/** A failed call to the door API, sorted into what the engine does about it. */
export class DoorApiError extends Error {
  kind: DoorApiErrorKind;
  status: number;
  constructor(kind: DoorApiErrorKind, status = 0, message = kind) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

/** The device endpoints (docs/10). Every call except `pair` carries the device credential. */
export interface DoorApi {
  pair(body: {
    code: string;
    installationId: string;
    platform: "IOS" | "ANDROID" | "WEB";
    appVersion?: string;
    gateName?: string;
  }): Promise<DoorPaired>;
  device(credential: string): Promise<DoorDeviceSelf>;
  key(credential: string): Promise<DoorManifestKey>;
  manifest(credential: string, since: number, limit: number): Promise<DoorManifestSlice>;
  scans(credential: string, scans: DoorScanInput[], timeoutMs?: number): Promise<DoorScanReport>;
  /** The live door counters of the device's event or date (plan 7.4); absent in test doubles that do not need them. */
  counters?(credential: string): Promise<DoorCountersSnapshot>;
}

/** Where the phone keeps things: small secrets in the keystore, larger data (manifest, scans) in files. */
export interface DoorStorage {
  getSecret(key: string): Promise<string | null>;
  setSecret(key: string, value: string): Promise<void>;
  removeSecret(key: string): Promise<void>;
  readBlob(name: string): Promise<string | null>;
  writeBlob(name: string, text: string): Promise<void>;
  removeBlob(name: string): Promise<void>;
  listBlobs(prefix: string): Promise<string[]>;
}

export interface DoorEnv {
  api: DoorApi;
  storage: DoorStorage;
  now: () => number;
  newId: () => string;
  platform: "IOS" | "ANDROID" | "WEB";
  appVersion?: string;
  /** Waits between pairing tries (tests pass one that does not wait). */
  sleep?: (ms: number) => Promise<void>;
}

/**
 * Waits before each new try of a pairing whose answer did not arrive. The server lets the same installation send the
 * same code again for ten minutes after it was used (a fresh credential; the lost one stops working), so the tries
 * all reuse the code.
 */
export const PAIR_RETRY_DELAYS_MS = [1_000, 3_000];

interface Session {
  credential: string;
  device: DoorDevice;
  event: { id: string; title?: string };
  credentialExpiresAt: string;
  key?: DoorManifestKey;
}

export type ManifestState = "none" | "loading" | "ready" | "error" | "refused";

export interface DoorSnapshot {
  phase: "starting" | "unpaired" | "paired";
  /** Why the phone is not paired any more (the pairing screen explains it). */
  endedBecause?: "revoked" | "expired";
  device?: DoorDevice;
  event?: { id: string; title?: string };
  credentialExpiresAt?: string;
  /** The date being worked now, and all the dates of the scope (from the manifest). */
  occurrence?: DoorManifestOccurrence;
  occurrences: DoorManifestOccurrence[];
  connection: "unknown" | "online" | "offline";
  manifest: {
    state: ManifestState;
    count: number;
    generatedAt?: string;
    syncedAt?: number;
    problem?: "network" | "server" | "key" | "scope" | "since" | "digest" | "signature";
  };
  /** Scans decided on the phone and not yet answered by the server. */
  waiting: number;
  counters: DoorCounters;
  /** Conflicts the server reported that the staff member has not seen. */
  conflicts: ScanRecord[];
  sync: { busy: boolean; failed: boolean; retryAt?: number; lastSyncAt?: number };
  /** Scans the server refused to judge; they are never sent again. */
  rejected: number;
  /** Server clock minus this phone's clock, ms (absent until known). */
  clockSkewMs?: number;
  /**
   * Scan records that could not be opened (key lost, file damaged) and were set aside as `bad-scan-<id>` (docs/10 §2.3).
   * They are never deleted and cannot be read without the lost key; the door manager is told they exist.
   */
  unreadableScans: number;
}

const INSTALLATION = "beavent.door.installation";
const CREDENTIAL = "beavent.door.credential";
const META = "beavent.door.meta";
const MANIFEST_BLOB = "manifest.json";
const SCAN_PREFIX = "scan-";
/** Sent scans are forgotten after this long (queued ones never are). */
const KEEP_SENT_MS = 36 * 3_600_000;
const PAGE = 5_000;
const BATCH = 500;
export const ONLINE_ATTEMPT_MS = 4_000;
const PING_EVERY_MS = 20_000;
const MANIFEST_EVERY_MS = 60_000;
const OFFLINE_SKIP_MS = 15_000;

const SERVER_RESULTS = new Set<string>([
  "ADMITTED",
  "READMITTED",
  "EXITED",
  "ALREADY_INSIDE",
  "NOT_FOUND",
  "WRONG_OCCURRENCE",
  "VOID",
  "NOT_YET_OPEN",
  "CONFLICT",
]);

export class DoorEngine {
  private env: DoorEnv;
  private session: Session | null = null;
  private store: ManifestStore | null = null;
  private records = new Map<string, ScanRecord>();
  private listeners = new Set<() => void>();
  private snapshot: DoorSnapshot;
  private phase: DoorSnapshot["phase"] = "starting";
  private endedBecause?: "revoked" | "expired";
  private connection: DoorSnapshot["connection"] = "unknown";
  private manifestState: ManifestState = "none";
  private manifestProblem: DoorSnapshot["manifest"]["problem"];
  private lastFailureAt = 0;
  private failures = 0;
  private retryAt = 0;
  private lastPingAt = 0;
  private lastSyncAt?: number;
  private manifestRetryAt = 0;
  private busy = 0;
  private lock: Promise<unknown> = Promise.resolve();
  private clockSkewMs?: number;
  private syncFailed = false;
  private unreadableScans = 0;

  constructor(env: DoorEnv) {
    this.env = env;
    this.snapshot = this.build();
  }

  // --- Observing ---------------------------------------------------------------------------------------------------

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getSnapshot = (): DoorSnapshot => this.snapshot;

  private emit(): void {
    this.snapshot = this.build();
    for (const listener of this.listeners) listener();
  }

  private build(): DoorSnapshot {
    const records = [...this.records.values()];
    const now = this.env.now();
    const occurrences = this.store?.occurrences ?? [];
    return {
      phase: this.phase,
      endedBecause: this.endedBecause,
      device: this.session?.device,
      event: this.session?.event,
      credentialExpiresAt: this.session?.credentialExpiresAt,
      occurrence: workingOccurrence(occurrences, this.session?.device.occurrenceId, now),
      occurrences,
      connection: this.connection,
      manifest: {
        state: this.manifestState,
        count: this.store?.size ?? 0,
        generatedAt: this.store?.generatedAt || undefined,
        syncedAt: this.store?.syncedAt || undefined,
        problem: this.manifestProblem,
      },
      waiting: records.filter((r) => r.status === "queued" || r.status === "pending").length,
      counters: countScans(records.filter((r) => r.eventId === this.session?.event.id)),
      conflicts: records
        .filter((r) => r.server?.result === "CONFLICT" && !r.seen)
        .sort((a, b) => b.scannedAt.localeCompare(a.scannedAt)),
      sync: {
        busy: this.busy > 0,
        failed: this.syncFailed,
        retryAt: this.retryAt > now ? this.retryAt : undefined,
        lastSyncAt: this.lastSyncAt,
      },
      rejected: records.filter((r) => r.status === "rejected").length,
      clockSkewMs: this.clockSkewMs,
      unreadableScans: this.unreadableScans,
    };
  }

  // --- Starting, pairing, unpairing --------------------------------------------------------------------------------

  /** Loads what the phone kept: the pairing, the manifest and every scan not yet forgotten. */
  async start(): Promise<void> {
    const { storage } = this.env;
    await this.loadRecords();
    await this.countUnreadable();
    const [credential, meta] = await Promise.all([
      storage.getSecret(CREDENTIAL),
      storage.getSecret(META),
    ]);
    if (credential && meta) {
      try {
        const parsed = JSON.parse(meta) as Omit<Session, "credential">;
        this.session = { ...parsed, credential };
      } catch {
        this.session = null;
      }
    }
    if (!this.session) {
      // A manifest left without its pairing (the app stopped half-way through unpairing) goes too.
      await storage.removeBlob(MANIFEST_BLOB);
    }
    if (this.session) {
      const { device } = this.session;
      if (device.offlineEnabled) {
        try {
          const text = await storage.readBlob(MANIFEST_BLOB);
          const stored = text ? (JSON.parse(text) as StoredManifest) : null;
          this.store =
            stored && ManifestStore.from(stored, device.id, device.eventId, device.occurrenceId);
          this.manifestState = this.store ? "ready" : "none";
        } catch {
          this.store = null;
        }
      }
      if (Date.parse(this.session.credentialExpiresAt) <= this.env.now()) {
        await this.endPairing("expired");
        return;
      }
      this.phase = "paired";
    } else {
      this.phase = "unpaired";
    }
    this.emit();
  }

  private async installationId(): Promise<string> {
    const { storage, newId } = this.env;
    const existing = await storage.getSecret(INSTALLATION);
    if (existing) return existing;
    const created = newId();
    await storage.setSecret(INSTALLATION, created);
    return created;
  }

  /**
   * Exchanges a pairing code for the device credential, keeps the manifest key and downloads the offline list.
   * A try that gets no answer (no connection, or the server or a gateway failed) is made again with the same code a
   * few times: the server may have paired the phone and the answer been lost on the way. The result says what to tell
   * the person: a wrong code, too many tries, no connection (try again with the same code).
   */
  async pair(
    code: string,
    gateName?: string,
    staffName?: string,
  ): Promise<
    { ok: true } | { ok: false; error: "invalid" | "rateLimited" | "network" | "server" }
  > {
    const { api, storage, platform, appVersion } = this.env;
    const sleep = this.env.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    try {
      const body = {
        code: code.trim(),
        installationId: await this.installationId(),
        platform,
        appVersion,
        ...(gateName?.trim() ? { gateName: gateName.trim() } : {}),
        ...(staffName?.trim() ? { staffName: staffName.trim() } : {}),
      };
      let paired: DoorPaired | undefined;
      for (let attempt = 0; !paired; attempt++) {
        try {
          paired = await api.pair(body);
        } catch (error) {
          const kind = error instanceof DoorApiError ? error.kind : "network";
          const delay = PAIR_RETRY_DELAYS_MS[attempt];
          if ((kind !== "network" && kind !== "server") || delay === undefined) throw error;
          await sleep(delay);
        }
      }
      this.session = {
        credential: paired.credential,
        device: paired.device,
        event: paired.event,
        credentialExpiresAt: paired.credentialExpiresAt,
      };
      // A different event or date starts from an empty list; scans of another event stay queued for their event.
      this.store = null;
      this.manifestState = "none";
      this.manifestProblem = undefined;
      await storage.removeBlob(MANIFEST_BLOB);
      await this.saveSession();
      this.phase = "paired";
      this.endedBecause = undefined;
      this.connection = "online";
      this.failures = 0;
      this.retryAt = 0;
      this.syncFailed = false;
      this.emit();
      await this.syncManifest();
      void this.flush();
      return { ok: true };
    } catch (error) {
      const kind = error instanceof DoorApiError ? error.kind : "network";
      if (
        kind === "notFound" ||
        kind === "invalid" ||
        kind === "unauthorized" ||
        kind === "forbidden"
      )
        return { ok: false, error: "invalid" };
      if (kind === "rateLimited") return { ok: false, error: "rateLimited" };
      if (kind === "server") return { ok: false, error: "server" };
      return { ok: false, error: "network" };
    }
  }

  private async saveSession(): Promise<void> {
    const { storage } = this.env;
    const s = this.session;
    if (!s) return;
    const { credential, ...meta } = s;
    await storage.setSecret(CREDENTIAL, credential);
    await storage.setSecret(META, JSON.stringify(meta));
  }

  /** Leaves the event: the credential and the manifest go; scans not yet sent stay for the next pairing. */
  async unpair(): Promise<void> {
    await this.endPairing(undefined);
  }

  /** The person has read why the phone is not paired any more: the pairing screen stops saying it. */
  dismissEnded(): void {
    if (this.phase !== "unpaired" || !this.endedBecause) return;
    this.endedBecause = undefined;
    this.emit();
  }

  private async endPairing(reason: "revoked" | "expired" | undefined): Promise<void> {
    const { storage } = this.env;
    this.session = null;
    this.store = null;
    this.manifestState = "none";
    this.manifestProblem = undefined;
    this.phase = "unpaired";
    this.endedBecause = reason;
    this.connection = "unknown";
    this.syncFailed = false;
    this.retryAt = 0;
    await Promise.all([
      storage.removeSecret(CREDENTIAL),
      storage.removeSecret(META),
      storage.removeBlob(MANIFEST_BLOB),
    ]);
    this.emit();
  }

  /** The server refused our credential (revoked or ended): back to pairing, keeping the scans. */
  private async credentialRefused(): Promise<void> {
    // A phone that holds no pairing was never removed from a door: there is nothing to explain.
    if (!this.session) return;
    const expired = Date.parse(this.session.credentialExpiresAt) <= this.env.now();
    await this.endPairing(expired ? "expired" : "revoked");
  }

  // --- The scan ledger ---------------------------------------------------------------------------------------------

  /**
   * How many scan files sit set aside as unreadable (read-only: the files are listed, never opened, moved or deleted).
   * Counted after the scan files were loaded, since loading is what sets an unreadable one aside.
   */
  private async countUnreadable(): Promise<void> {
    try {
      this.unreadableScans = (await this.env.storage.listBlobs(UNREADABLE_SCAN_PREFIX)).length;
    } catch {
      // A listing that fails changes nothing the person was told before.
    }
  }

  private async loadRecords(): Promise<void> {
    const { storage, now } = this.env;
    const names = await storage.listBlobs(SCAN_PREFIX);
    for (let i = 0; i < names.length; i += 50) {
      await Promise.all(
        names.slice(i, i + 50).map(async (name) => {
          try {
            const text = await storage.readBlob(name);
            if (!text) return;
            const record = JSON.parse(text) as ScanRecord;
            if (record.status !== "queued" && Date.parse(record.scannedAt) < now() - KEEP_SENT_MS) {
              await storage.removeBlob(name);
              return;
            }
            // A scan that was being sent when the app stopped may or may not have reached the server: send again.
            if (record.status === "pending") {
              record.status = "queued";
              record.offline = true;
            }
            this.records.set(record.clientScanId, record);
          } catch {
            // An unreadable file loses one scan record, never the rest.
          }
        }),
      );
    }
  }

  private async save(record: ScanRecord): Promise<void> {
    this.records.set(record.clientScanId, record);
    await this.env.storage.writeBlob(
      `${SCAN_PREFIX}${record.clientScanId}.json`,
      JSON.stringify(stored(record)),
    );
  }

  /** The staff member has seen the conflicts listed. */
  async acknowledgeConflicts(): Promise<void> {
    const unseen = [...this.records.values()].filter(
      (r) => r.server?.result === "CONFLICT" && !r.seen,
    );
    for (const r of unseen) await this.save({ ...r, seen: true });
    this.emit();
  }

  private admissions(): Map<string, Admission> {
    return foldAdmissions(
      [...this.records.values()].filter((r) => r.eventId === this.session?.event.id),
    );
  }

  // --- Scanning ----------------------------------------------------------------------------------------------------

  /** What this phone knows of a ticket by its serial, from the manifest only (names are never in it). */
  findOffline(typed: string) {
    const serial = normalizeSerial(typed);
    const entry = serial && this.store?.byTicketSerial(serial);
    if (!entry) return null;
    const occurrence = workingOccurrence(
      this.store?.occurrences ?? [],
      this.session?.device.occurrenceId,
      this.env.now(),
    );
    return {
      serial: entry.serial,
      status: entry.status,
      admission: admissionOf(this.admissions(), entry.ticketId, occurrence?.id),
    };
  }

  /**
   * One scan: the QR text the camera read, or a serial typed or found by hand. Online the server decides at once;
   * when there is no answer in time the phone decides from the manifest and queues the scan. Either way the scan is
   * written to disk before anything is sent, with its idempotency key, so nothing is lost or counted twice.
   */
  async scan(input: {
    qr?: string;
    serial?: string;
    direction?: "IN" | "OUT";
    gate?: string;
  }): Promise<ScanAttempt> {
    const session = this.session;
    if (!session || this.phase !== "paired") return { ok: false, failure: "NOT_PAIRED" };
    const { api, now, newId } = this.env;
    const direction = input.direction ?? "IN";

    let credentialHash: string | undefined;
    let serial: string | undefined;
    if (input.qr !== undefined) {
      if (!isTicketCode(input.qr)) return { ok: false, failure: "NOT_A_TICKET" };
      credentialHash = sha256Hex(input.qr);
    } else {
      serial = normalizeSerial(input.serial ?? "") ?? undefined;
      if (!serial) return { ok: false, failure: "BAD_SERIAL" };
    }

    const at = now();
    const occurrence = workingOccurrence(
      this.store?.occurrences ?? [],
      session.device.occurrenceId,
      at,
    );
    const record: ScanRecord = {
      clientScanId: newId(),
      eventId: session.event.id,
      scannedAt: new Date(at).toISOString(),
      direction,
      occurrenceId: occurrence?.id ?? session.device.occurrenceId,
      gate: input.gate || undefined,
      credentialHash,
      serial,
      status: "pending",
      offline: false,
    };
    const entry = this.store
      ? credentialHash
        ? this.store.byCredentialHash(credentialHash)
        : this.store.byTicketSerial(serial!)
      : undefined;
    record.ticketId = entry?.ticketId;
    await this.save(record);

    const skipOnline = this.connection === "offline" && at - this.lastFailureAt < OFFLINE_SKIP_MS;
    if (!skipOnline) {
      try {
        const report = await api.scans(
          session.credential,
          [
            wire(record, {
              qr: input.qr,
              offline: false,
              occurrenceId: this.sendOccurrence(record),
            }),
          ],
          ONLINE_ATTEMPT_MS,
        );
        const answer = report.results[0];
        this.connection = "online";
        if (!answer || answer.error || !answer.result || !SERVER_RESULTS.has(answer.result)) {
          await this.save({
            ...record,
            status: "rejected",
            rejected: answer?.error ?? "no answer",
          });
          this.emit();
          return { ok: false, failure: "NOT_JUDGED" };
        }
        const done = applyAnswer(record, answer);
        await this.save(done);
        this.emit();
        void this.afterSuccess();
        return { ok: true, outcome: outcomeOf(done, "server") };
      } catch (error) {
        if (error instanceof DoorApiError && error.kind === "unauthorized") {
          await this.save({ ...record, status: "queued", offline: true });
          await this.credentialRefused();
          return { ok: false, failure: "NOT_PAIRED" };
        }
        if (error instanceof DoorApiError && error.kind === "invalid") {
          await this.save({ ...record, status: "rejected", rejected: "invalid" });
          this.emit();
          return { ok: false, failure: "NOT_JUDGED" };
        }
        this.connection = "offline";
        this.lastFailureAt = now();
      }
    }

    // No answer in time: decide here, from the signed manifest, and queue the scan.
    if (!this.store) {
      await this.env.storage.removeBlob(`${SCAN_PREFIX}${record.clientScanId}.json`);
      this.records.delete(record.clientScanId);
      this.emit();
      return { ok: false, failure: "NO_OFFLINE_LIST" };
    }
    const decision = decideFor(
      this.store,
      credentialHash ? { credentialHash } : { serial: serial! },
      occurrence,
      // The scan itself is not in the picture yet: it is still `pending` without a result.
      this.admissions(),
      direction,
      at,
    );
    const queued: ScanRecord = {
      ...record,
      status: "queued",
      offline: true,
      deviceResult: decision.result,
      deviceDetail: decision.detail,
      ticketId: decision.entry?.ticketId,
    };
    await this.save(queued);
    this.emit();
    return {
      ok: true,
      outcome: {
        clientScanId: queued.clientScanId,
        result: decision.result,
        detail: decision.detail,
        source: "phone",
        serial: decision.entry?.serial,
        entryCount: decision.admission?.entryCount,
        firstAdmittedAt: decision.admission?.firstAdmittedAt,
        earlier: this.earlierOf(decision.admission, occurrence?.timezone),
        queued: true,
      },
    };
  }

  /**
   * Who let a ticket in first, as far as this phone knows (what the server said about it, or this phone's own gate and
   * staff member when it was this phone). The staff name is often unknown offline: it is simply left out.
   */
  private earlierOf(
    admission: Admission | undefined,
    timezone: string | undefined,
  ): EarlierAdmission | undefined {
    if (!admission?.firstAdmittedAt) return undefined;
    const device = this.session?.device;
    const gate = admission.gate ?? (admission.own ? device?.gateName : undefined);
    const staffName = admission.staffName ?? (admission.own ? device?.staffName : undefined);
    return {
      at: admission.firstAdmittedAt,
      ...(timezone ? { timezone } : {}),
      ...(gate ? { gate } : {}),
      ...(staffName ? { staffName } : {}),
    };
  }

  /** The date to name in a scan: only a device that works every date of an event with several needs to. */
  private sendOccurrence(record: ScanRecord): string | undefined {
    return this.session?.device.occurrenceId ? undefined : record.occurrenceId;
  }

  private async afterSuccess(): Promise<void> {
    this.failures = 0;
    this.retryAt = 0;
    this.syncFailed = false;
    if ([...this.records.values()].some((r) => r.status === "queued")) await this.flush();
  }

  // --- Sync --------------------------------------------------------------------------------------------------------

  /** Runs `fn` after the previous exclusive job; keeps the "busy" flag for the screen. */
  private exclusive<T>(fn: () => Promise<T>): Promise<T> {
    this.busy += 1;
    this.emit();
    const run = this.lock.then(fn, fn).finally(() => {
      this.busy -= 1;
      this.emit();
    });
    this.lock = run.catch(() => undefined);
    return run;
  }

  private failed(error: unknown): void {
    this.failures += 1;
    this.syncFailed = true;
    this.lastFailureAt = this.env.now();
    this.retryAt = this.lastFailureAt + Math.min(5_000 * 2 ** (this.failures - 1), 300_000);
    if (!(error instanceof DoorApiError) || error.kind === "network") this.connection = "offline";
  }

  /** Sends the scans that wait, in batches, and applies the server's answers (it is authoritative). */
  flush(): Promise<void> {
    return this.exclusive(async () => {
      const session = this.session;
      if (!session) return;
      for (;;) {
        const batch = [...this.records.values()]
          .filter((r) => r.status === "queued" && r.eventId === session.event.id)
          .sort((a, b) => a.scannedAt.localeCompare(b.scannedAt))
          .slice(0, BATCH);
        if (batch.length === 0) {
          this.lastSyncAt = this.env.now();
          return;
        }
        try {
          const report = await this.env.api.scans(
            session.credential,
            batch.map((r) => wire(r, { offline: true, occurrenceId: this.sendOccurrence(r) })),
          );
          this.connection = "online";
          const byId = new Map(report.results.map((a) => [a.clientScanId, a]));
          let progressed = 0;
          for (const r of batch) {
            const answer = byId.get(r.clientScanId);
            if (!answer) continue;
            progressed += 1;
            if (answer.error || !answer.result || !SERVER_RESULTS.has(answer.result))
              await this.save({
                ...r,
                status: "rejected",
                rejected: answer.error ?? "unknown result",
              });
            else await this.save(applyAnswer(r, answer));
          }
          this.failures = 0;
          this.retryAt = 0;
          this.syncFailed = false;
          this.lastSyncAt = this.env.now();
          this.emit();
          // The server answered none of them: stop rather than ask again at once.
          if (progressed === 0) return;
        } catch (error) {
          if (error instanceof DoorApiError && error.kind === "unauthorized") {
            await this.credentialRefused();
            return;
          }
          if (error instanceof DoorApiError && error.kind === "invalid" && batch.length > 1) {
            // One bad scan (for example a wrong clock) must not hold the rest: send them one by one.
            for (const r of batch) {
              try {
                const report = await this.env.api.scans(session.credential, [
                  wire(r, { offline: true, occurrenceId: this.sendOccurrence(r) }),
                ]);
                const answer = report.results[0];
                await this.save(
                  !answer || answer.error || !answer.result
                    ? { ...r, status: "rejected", rejected: answer?.error ?? "no answer" }
                    : applyAnswer(r, answer),
                );
              } catch (single) {
                if (single instanceof DoorApiError && single.kind === "invalid")
                  await this.save({ ...r, status: "rejected", rejected: "invalid" });
                else {
                  this.failed(single);
                  this.emit();
                  return;
                }
              }
            }
            this.emit();
            continue;
          }
          if (error instanceof DoorApiError && error.kind === "invalid") {
            await this.save({ ...batch[0]!, status: "rejected", rejected: "invalid" });
            this.emit();
            continue;
          }
          this.failed(error);
          this.emit();
          return;
        }
      }
    });
  }

  /**
   * The door counters of this phone's event or date, from the server (online only). A refused credential ends the
   * pairing like any other call; no answer is an `Error` the screen shows as "offline".
   */
  async liveCounters(): Promise<DoorCountersSnapshot> {
    const session = this.session;
    const counters = this.env.api.counters;
    if (!session || !counters) throw new DoorApiError("invalid");
    try {
      return await counters.call(this.env.api, session.credential);
    } catch (error) {
      if (error instanceof DoorApiError && error.kind === "unauthorized")
        await this.credentialRefused();
      throw error;
    }
  }

  /** Asks the server who we are: tells online from offline, finds the clock error, notices a revoked device. */
  ping(): Promise<void> {
    return this.exclusive(async () => {
      const session = this.session;
      if (!session) return;
      this.lastPingAt = this.env.now();
      try {
        const self = await this.env.api.device(session.credential);
        this.connection = "online";
        this.clockSkewMs = Date.parse(self.serverTime) - this.env.now();
        this.session = { ...session, device: self.device, event: self.event };
        this.retryAt = 0;
        this.syncFailed = false;
      } catch (error) {
        if (error instanceof DoorApiError && error.kind === "unauthorized") {
          await this.credentialRefused();
          return;
        }
        this.connection = "offline";
        this.lastFailureAt = this.env.now();
      }
      this.emit();
    });
  }

  /**
   * Downloads the manifest: whole when the phone has none, else only what changed. Every slice is verified (digest and
   * signature with the key kept from pairing) and a slice that fails is discarded, keeping what the phone had.
   */
  syncManifest(): Promise<void> {
    return this.exclusive(async () => {
      const session = this.session;
      if (!session || !session.device.offlineEnabled) return;
      const { api, now } = this.env;
      if (!this.store) {
        this.manifestState = "loading";
        this.emit();
      }
      let staged: ManifestStore | null = null;
      let refetchedKey = false;
      try {
        session.key ??= await api.key(session.credential);
        await this.saveSession();
        let since = this.store?.version ?? 0;
        for (;;) {
          const slice = await api.manifest(session.credential, since, PAGE);
          const check = checkSlice(slice, {
            deviceId: session.device.id,
            eventId: session.event.id,
            occurrenceId: session.device.occurrenceId,
            since,
            key: session.key!,
          });
          if (!check.ok) {
            if (check.reason === "key" && !refetchedKey) {
              // The key was rotated (docs/10 §2.2): fetch the new one over the authenticated channel and ask again.
              refetchedKey = true;
              session.key = await api.key(session.credential);
              await this.saveSession();
              continue;
            }
            this.manifestState = this.store ? "ready" : "refused";
            this.manifestProblem = check.reason;
            this.manifestRetryAt = now() + MANIFEST_EVERY_MS;
            this.emit();
            return;
          }
          const fresh = () =>
            new ManifestStore(session.device.id, session.event.id, session.device.occurrenceId);
          // A whole manifest is built aside and replaces the old one only when every page has been checked and applied.
          if (slice.full) staged = fresh();
          const target = staged ?? (this.store ??= fresh());
          target.apply(slice, now());
          since = slice.version;
          if (!slice.hasMore) break;
        }
        if (staged) this.store = staged;
        await this.env.storage.writeBlob(MANIFEST_BLOB, JSON.stringify(this.store!.toJSON()));
        this.manifestState = "ready";
        this.manifestProblem = undefined;
        this.connection = "online";
      } catch (error) {
        if (error instanceof DoorApiError && error.kind === "unauthorized") {
          await this.credentialRefused();
          return;
        }
        this.manifestState = this.store ? "ready" : "error";
        this.manifestProblem =
          error instanceof DoorApiError && error.kind !== "network" ? "server" : "network";
        if (!(error instanceof DoorApiError) || error.kind === "network")
          this.connection = "offline";
        this.manifestRetryAt = now() + MANIFEST_EVERY_MS;
      }
      this.emit();
    });
  }

  /** "Try again": everything at once, now. */
  async syncNow(): Promise<void> {
    this.retryAt = 0;
    this.manifestRetryAt = 0;
    await this.ping();
    if (this.connection === "online" && this.phase === "paired") {
      await this.flush();
      await this.syncManifest();
    }
  }

  /** Called every few seconds while the app is open: sends what waits and keeps the manifest fresh. */
  async tick(): Promise<void> {
    if (this.phase !== "paired" || this.busy > 0) return;
    const now = this.env.now();
    if (this.session && Date.parse(this.session.credentialExpiresAt) <= now) {
      await this.credentialRefused();
      return;
    }
    const waiting = [...this.records.values()].some((r) => r.status === "queued");
    if (waiting && now >= this.retryAt) {
      await this.flush();
    } else if (now - this.lastPingAt >= PING_EVERY_MS) {
      await this.ping();
      if (this.connection === "online" && waiting) await this.flush();
    }
    if (
      this.phase === "paired" &&
      this.connection === "online" &&
      this.session?.device.offlineEnabled &&
      now >= this.manifestRetryAt &&
      now - (this.store?.syncedAt ?? 0) >= MANIFEST_EVERY_MS
    )
      await this.syncManifest();
  }
}

/** A record as the API takes it. The QR text is only ever passed through for the one live request. */
function wire(
  record: ScanRecord,
  extra: { qr?: string; offline: boolean; occurrenceId?: string },
): DoorScanInput {
  const base: DoorScanInput = {
    clientScanId: record.clientScanId,
    scannedAt: record.scannedAt,
    direction: record.direction,
    offline: extra.offline,
  };
  if (extra.occurrenceId) base.occurrenceId = extra.occurrenceId;
  if (record.gate) base.gate = record.gate;
  if (extra.qr !== undefined) base.qr = extra.qr;
  else if (record.credentialHash) base.credentialHash = record.credentialHash;
  else base.serial = record.serial;
  if (extra.offline && record.deviceResult && record.deviceResult !== "CONFLICT")
    base.deviceResult = record.deviceResult;
  return base;
}

/**
 * A scan as it is written to the phone's storage (security review SEC-13): the holder's name in the server's answer (and the
 * name of the staff member who let the ticket in first) is shown once on the screen and never written down, so a lost
 * phone's files hold no names (the manifest never had any).
 */
function stored(record: ScanRecord): ScanRecord {
  const server = record.server;
  if (!server) return record;
  const ticket = server.ticket;
  const earlier = server.earlierAdmission;
  if (ticket?.holderName === undefined && earlier?.staffName === undefined) return record;
  const kept: NonNullable<ScanRecord["server"]> = { ...server };
  if (ticket && ticket.holderName !== undefined) {
    const { holderName: _name, ...rest } = ticket;
    kept.ticket = rest;
  }
  // The name of the staff member who scanned first is a person's name too: shown once, not written down.
  if (earlier && earlier.staffName !== undefined) {
    const { staffName: _staff, ...rest } = earlier;
    kept.earlierAdmission = rest;
  }
  return { ...record, server: kept };
}

function applyAnswer(record: ScanRecord, answer: DoorScanReport["results"][number]): ScanRecord {
  return {
    ...record,
    status: "sent",
    ticketId: answer.ticket?.id ?? record.ticketId,
    server: {
      result: answer.result as ScanResultCode,
      detail: answer.detail,
      replay: answer.replay,
      entryCount: answer.entryCount,
      firstAdmittedAt: answer.firstAdmittedAt,
      earlierAdmission: answer.earlierAdmission,
      ticket: answer.ticket,
    },
  };
}

function outcomeOf(record: ScanRecord, source: ScanOutcome["source"]): ScanOutcome {
  const s = record.server!;
  return {
    clientScanId: record.clientScanId,
    result: s.result,
    detail: s.detail,
    source,
    serial: s.ticket?.serial ?? record.serial,
    holderName: s.ticket?.holderName,
    ticketType: s.ticket?.ticketType,
    entryCount: s.entryCount,
    firstAdmittedAt: s.firstAdmittedAt,
    earlier: s.earlierAdmission,
    queued: false,
  };
}

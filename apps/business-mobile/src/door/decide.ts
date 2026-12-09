// The phone's own decision for a scan it cannot send yet (docs/10 §1: "decides locally and shows the staff member a
// result; later it sends what it did"). It follows the order of rules the server applies (docs/10 §3.1): unknown, taken
// back, date cancelled, wrong date, not yet open / over, then the admission state. The server judges again and its
// answer is the record; this is only what staff see in the meantime.
import type { ManifestStore } from "./manifest.ts";
import type {
  DoorManifestEntry,
  DoorManifestOccurrence,
  ScanRecord,
  ScanResultCode,
} from "./types.ts";

/** How long before the start the door opens when the date names no `doorsOpenAt` (server: door-opens-before-start). */
export const DOOR_OPENS_BEFORE_START_MS = 2 * 3_600_000;
/** How long after the end tickets are still admitted (server: door-closes-after-end). */
export const DOOR_CLOSES_AFTER_END_MS = 6 * 3_600_000;

export interface Admission {
  state: "INSIDE" | "OUTSIDE";
  entryCount: number;
  firstAdmittedAt?: string;
  /** Where and by whom the first entry was scanned, when the server said so (it answers `earlierAdmission`). */
  gate?: string;
  staffName?: string;
  /** This phone let the person in first: its own gate and staff member are the answer, whatever the server said. */
  own?: boolean;
}

const keyOf = (ticketId: string, occurrenceId: string | undefined) =>
  `${ticketId}|${occurrenceId ?? "*"}`;

/** The result that counts for a record: the server's when it answered, else the phone's. */
export const effective = (r: ScanRecord): { result?: ScanResultCode; detail?: string } =>
  r.server
    ? { result: r.server.result, detail: r.server.detail }
    : { result: r.deviceResult, detail: r.deviceDetail };

/**
 * Who is inside, as far as this phone knows: the effect of its own scans in the order they happened (the server's answer
 * replacing the phone's where it came). Other phones' admissions are only known through the server's answers.
 */
export function foldAdmissions(records: Iterable<ScanRecord>): Map<string, Admission> {
  const ordered = [...records].sort((a, b) => a.scannedAt.localeCompare(b.scannedAt));
  const state = new Map<string, Admission>();
  for (const r of ordered) {
    if (r.status === "rejected") continue;
    const { result, detail } = effective(r);
    const ticketId = r.server?.ticket?.id ?? r.ticketId;
    if (!result || !ticketId) continue;
    const key = keyOf(ticketId, r.server?.ticket?.occurrenceId ?? r.occurrenceId);
    const current = state.get(key);
    switch (result) {
      case "ADMITTED":
      case "READMITTED":
        state.set(key, {
          state: "INSIDE",
          entryCount: r.server?.entryCount ?? (current?.entryCount ?? 0) + 1,
          firstAdmittedAt: current?.firstAdmittedAt ?? r.server?.firstAdmittedAt ?? r.scannedAt,
          gate: current?.gate,
          staffName: current?.staffName,
          own: current?.own ?? result === "ADMITTED",
        });
        break;
      case "EXITED":
        state.set(key, {
          state: "OUTSIDE",
          entryCount: current?.entryCount ?? r.server?.entryCount ?? 1,
          firstAdmittedAt: current?.firstAdmittedAt ?? r.server?.firstAdmittedAt,
          gate: current?.gate,
          staffName: current?.staffName,
          own: current?.own,
        });
        break;
      case "ALREADY_INSIDE":
        // Someone (maybe another phone) let this ticket in: it is inside, unless it left and may not come back.
        state.set(key, {
          state: detail === "REENTRY_NOT_ALLOWED" ? "OUTSIDE" : "INSIDE",
          entryCount: r.server?.entryCount ?? current?.entryCount ?? 1,
          firstAdmittedAt: current?.firstAdmittedAt ?? r.server?.firstAdmittedAt,
          gate: current?.gate ?? r.server?.earlierAdmission?.gate,
          staffName: current?.staffName ?? r.server?.earlierAdmission?.staffName,
          own: current?.own,
        });
        break;
      case "CONFLICT":
        // A double admission: the person stays inside once. An exit with no entry changes nothing.
        if (detail === "OFFLINE_DOUBLE_ADMISSION")
          state.set(key, {
            state: "INSIDE",
            entryCount: current?.entryCount ?? r.server?.entryCount ?? 1,
            firstAdmittedAt: current?.firstAdmittedAt ?? r.server?.firstAdmittedAt,
            gate: current?.gate ?? r.server?.earlierAdmission?.gate,
            staffName: current?.staffName ?? r.server?.earlierAdmission?.staffName,
            own: current?.own,
          });
        break;
      default:
    }
  }
  return state;
}

export function admissionOf(
  admissions: Map<string, Admission>,
  ticketId: string,
  occurrenceId: string | undefined,
): Admission | undefined {
  return admissions.get(keyOf(ticketId, occurrenceId));
}

/** The date being worked: the device's own, the only one, else the one open at `at` (nearest to it). */
export function workingOccurrence(
  occurrences: readonly DoorManifestOccurrence[],
  deviceOccurrenceId: string | undefined,
  at: number,
): DoorManifestOccurrence | undefined {
  if (deviceOccurrenceId) return occurrences.find((o) => o.id === deviceOccurrenceId);
  if (occurrences.length <= 1) return occurrences[0];
  const distance = (o: DoorManifestOccurrence) => {
    const opens = opensAt(o);
    const closes = Date.parse(o.endsAt) + DOOR_CLOSES_AFTER_END_MS;
    if (at < opens) return opens - at;
    if (at > closes) return at - closes;
    return 0;
  };
  return [...occurrences].sort(
    (a, b) => distance(a) - distance(b) || Date.parse(a.startsAt) - Date.parse(b.startsAt),
  )[0];
}

export const opensAt = (o: DoorManifestOccurrence): number =>
  o.doorsOpenAt ? Date.parse(o.doorsOpenAt) : Date.parse(o.startsAt) - DOOR_OPENS_BEFORE_START_MS;

export interface Decision {
  result: ScanResultCode;
  detail?: string;
}

/**
 * Decides one scan against the manifest. `entry` is what the manifest holds for the ticket (undefined = unknown),
 * `occurrence` the date being worked, `admission` what this phone knows of the ticket's entry, `at` the scan time.
 */
export function decide(input: {
  entry: DoorManifestEntry | undefined;
  occurrence: DoorManifestOccurrence | undefined;
  admission: Admission | undefined;
  direction: "IN" | "OUT";
  at: number;
}): Decision {
  const { entry, occurrence, admission, direction, at } = input;
  if (!entry) return { result: "NOT_FOUND" };
  if (entry.status !== "VALID") return { result: "VOID", detail: entry.status };
  if (!occurrence) return { result: "WRONG_OCCURRENCE" };
  if (occurrence.status === "CANCELLED") return { result: "VOID", detail: "DATE_CANCELLED" };
  if (entry.occurrenceId && entry.occurrenceId !== occurrence.id)
    return { result: "WRONG_OCCURRENCE" };
  if (direction === "IN" && at < opensAt(occurrence)) return { result: "NOT_YET_OPEN" };
  if (direction === "IN" && at > Date.parse(occurrence.endsAt) + DOOR_CLOSES_AFTER_END_MS)
    return { result: "WRONG_OCCURRENCE", detail: "DATE_OVER" };
  if (direction === "OUT") {
    if (!admission) return { result: "CONFLICT", detail: "EXIT_WITHOUT_ENTRY" };
    return admission.state === "OUTSIDE"
      ? { result: "EXITED", detail: "ALREADY_OUTSIDE" }
      : { result: "EXITED" };
  }
  if (!admission) return { result: "ADMITTED" };
  if (admission.state === "INSIDE") return { result: "ALREADY_INSIDE" };
  return occurrence.allowReentry
    ? { result: "READMITTED" }
    : { result: "ALREADY_INSIDE", detail: "REENTRY_NOT_ALLOWED" };
}

/** Convenience used by the engine: decide by hash or serial against a store. */
export function decideFor(
  store: ManifestStore,
  by: { credentialHash: string } | { serial: string },
  occurrence: DoorManifestOccurrence | undefined,
  admissions: Map<string, Admission>,
  direction: "IN" | "OUT",
  at: number,
): Decision & { entry?: DoorManifestEntry; admission?: Admission } {
  const entry =
    "credentialHash" in by
      ? store.byCredentialHash(by.credentialHash)
      : store.byTicketSerial(by.serial);
  const admission = entry ? admissionOf(admissions, entry.ticketId, occurrence?.id) : undefined;
  return { ...decide({ entry, occurrence, admission, direction, at }), entry, admission };
}

/** Counters for this phone: what the effective results of its scans add up to. */
export function countScans(records: Iterable<ScanRecord>) {
  const counters = { admitted: 0, exited: 0, alreadyInside: 0, refused: 0, conflicts: 0 };
  for (const r of records) {
    if (r.status === "rejected") continue;
    switch (effective(r).result) {
      case "ADMITTED":
      case "READMITTED":
        counters.admitted += 1;
        break;
      case "EXITED":
        counters.exited += 1;
        break;
      case "ALREADY_INSIDE":
        counters.alreadyInside += 1;
        break;
      case "CONFLICT":
        counters.conflicts += 1;
        break;
      case "NOT_FOUND":
      case "WRONG_OCCURRENCE":
      case "VOID":
      case "NOT_YET_OPEN":
        counters.refused += 1;
        break;
      default:
    }
  }
  return counters;
}

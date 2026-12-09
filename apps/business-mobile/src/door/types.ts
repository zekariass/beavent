// Shapes of the door scanner's own state. Wire shapes come from the OpenAPI contract (`Schemas`), see docs/10.
import type { Schemas } from "@beavent/api-client";

export type DoorPaired = Schemas["DoorPaired"];
export type DoorDevice = Schemas["DoorDevice"];
export type DoorDeviceSelf = Schemas["DoorDeviceSelf"];
export type DoorManifestKey = Schemas["DoorManifestKey"];
export type DoorManifestSlice = Schemas["DoorManifest"];
export type DoorManifestOccurrence = Schemas["DoorManifestOccurrence"];
export type DoorManifestEntry = Schemas["DoorManifestEntry"];
export type DoorScanInput = Schemas["DoorScan"];
export type DoorScanResult = Schemas["DoorScanResult"];
export type DoorScanReport = Schemas["DoorScanReport"];
export type DoorTicketHit = Schemas["DoorTicketHit"];
/** When, where and by whom a ticket first came in (the server's `earlierAdmission`). */
export type EarlierAdmission = Schemas["DoorEarlierAdmission"];
export type DoorCountersSnapshot = Schemas["DoorCountersSnapshot"];

/** What a scan can end as, on the phone or at the server (docs/10 §3.1). */
export type ScanResultCode = NonNullable<DoorScanResult["result"]>;

/** Why a scan could not be judged at all (nothing was decided and nothing was recorded). */
export type ScanFailure =
  /** The text is not a Beavent ticket code (wrong prefix or shape). */
  | "NOT_A_TICKET"
  /** No connection and no offline list on this phone. */
  | "NO_OFFLINE_LIST"
  /** The phone is not paired (or its pairing ended). */
  | "NOT_PAIRED"
  /** The typed serial is not a serial in any spelling. */
  | "BAD_SERIAL"
  /** The server could not judge the scan (a date that is not the event's): a bug of the app, not of the person. */
  | "NOT_JUDGED";

/** One scan as the phone keeps it (the QR text itself is never kept: only its hash). */
export interface ScanRecord {
  clientScanId: string;
  /** The event the device was paired to when it scanned (a scan is only ever sent for its own event). */
  eventId: string;
  scannedAt: string;
  direction: "IN" | "OUT";
  occurrenceId?: string;
  gate?: string;
  /** Exactly one of these names the ticket. */
  credentialHash?: string;
  serial?: string;
  /** Written before the first attempt, `sent` when the server answered, `rejected` when it refused to judge it. */
  status: "pending" | "queued" | "sent" | "rejected";
  /** The phone decided offline (no connection or no answer in time). */
  offline: boolean;
  /** What this phone decided itself, when it had to. */
  deviceResult?: ScanResultCode;
  deviceDetail?: string;
  /** What the manifest said about the ticket (never a name). */
  ticketId?: string;
  /** The server's answer, once it came (authoritative). */
  server?: {
    result: ScanResultCode;
    detail?: string;
    replay: boolean;
    entryCount: number;
    firstAdmittedAt?: string;
    /** For a duplicate or a double entry: who let the ticket in first, where, and when (the name is never written down). */
    earlierAdmission?: EarlierAdmission;
    ticket?: Schemas["DoorScannedTicket"];
  };
  rejected?: string;
  /** The staff member has been shown this scan's conflict. */
  seen?: boolean;
}

/** Counters for this phone (what staff see on the door screen). */
export interface DoorCounters {
  admitted: number;
  exited: number;
  alreadyInside: number;
  refused: number;
  conflicts: number;
}

/** What the screen shows after a scan. */
export interface ScanOutcome {
  clientScanId: string;
  result: ScanResultCode;
  detail?: string;
  /** `server`: the server's answer. `phone`: decided on the phone from the manifest and queued. */
  source: "server" | "phone";
  serial?: string;
  holderName?: string;
  /** The ticket's type, in each language. */
  ticketType?: Record<string, string>;
  entryCount?: number;
  firstAdmittedAt?: string;
  /** For a duplicate or a double entry: when, where and by whom the ticket first came in; every part but the time is optional. */
  earlier?: EarlierAdmission;
  /** This scan has not reached the server yet. */
  queued: boolean;
}

export type ScanAttempt = { ok: true; outcome: ScanOutcome } | { ok: false; failure: ScanFailure };

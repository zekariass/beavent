import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { countScans, decide, foldAdmissions, workingOccurrence } from "../src/door/decide.ts";
import { isTicketCode, normalizeSerial } from "../src/door/manifest.ts";
import type { DoorManifestOccurrence, ScanRecord } from "../src/door/types.ts";

const HOUR = 3_600_000;
const T0 = Date.parse("2026-12-05T16:00:00Z");
const occ = (id: string, start: number, extra: Partial<DoorManifestOccurrence> = {}) => ({
  id,
  startsAt: new Date(start).toISOString(),
  endsAt: new Date(start + 3 * HOUR).toISOString(),
  allowReentry: false,
  status: "SCHEDULED",
  ...extra,
});

describe("serials and QR texts", () => {
  test("any spelling gives the canonical serial; a QR text needs the BV1 prefix and 43 characters", () => {
    assert.equal(normalizeSerial("7kq2 9fxd"), "7KQ2-9FXD");
    assert.equal(normalizeSerial("O1L1-0ABC"), "0111-0ABC");
    assert.equal(normalizeSerial("7KQ2-9FX"), null);
    assert.equal(normalizeSerial("7KQ2-9FXU"), null);
    assert.equal(isTicketCode(`BV1.${"a".repeat(43)}`), true);
    assert.equal(isTicketCode(`BV2.${"a".repeat(43)}`), false);
    assert.equal(isTicketCode(`BV1.${"a".repeat(42)}`), false);
  });
});

describe("which date is being worked", () => {
  test("the device's own date, the only date, else the one nearest to the time", () => {
    const a = occ("a", T0);
    const b = occ("b", T0 + 48 * HOUR);
    assert.equal(workingOccurrence([a, b], "b", T0)?.id, "b");
    assert.equal(workingOccurrence([a], undefined, T0 + 99 * HOUR)?.id, "a");
    assert.equal(workingOccurrence([a, b], undefined, T0 + HOUR)?.id, "a");
    assert.equal(workingOccurrence([a, b], undefined, T0 + 47 * HOUR)?.id, "b");
    assert.equal(workingOccurrence([], undefined, T0), undefined);
  });
});

describe("the doors open at doorsOpenAt, else two hours before the start", () => {
  const entry = {
    ticketId: "t",
    hash: "h",
    serial: "AAAA-AAAA",
    status: "VALID" as const,
    credentialVersion: 1,
    seq: 1,
  };
  test("not yet open and a date that was cancelled", () => {
    const o = occ("a", T0);
    const base = { entry, occurrence: o, admission: undefined, direction: "IN" as const };
    assert.equal(decide({ ...base, at: T0 - 3 * HOUR }).result, "NOT_YET_OPEN");
    assert.equal(decide({ ...base, at: T0 - 1.5 * HOUR }).result, "ADMITTED");
    const early = occ("a", T0, { doorsOpenAt: new Date(T0 - 5 * HOUR).toISOString() });
    assert.equal(decide({ ...base, occurrence: early, at: T0 - 4 * HOUR }).result, "ADMITTED");
    const cancelled = occ("a", T0, { status: "CANCELLED" });
    const result = decide({ ...base, occurrence: cancelled, at: T0 });
    assert.deepEqual([result.result, result.detail], ["VOID", "DATE_CANCELLED"]);
  });
});

describe("what the phone knows of who is inside", () => {
  const record = (
    id: string,
    at: number,
    deviceResult: ScanRecord["deviceResult"],
    rest: Partial<ScanRecord> = {},
  ): ScanRecord => ({
    clientScanId: id,
    eventId: "e",
    scannedAt: new Date(at).toISOString(),
    direction: "IN",
    occurrenceId: "a",
    ticketId: "t",
    status: "queued",
    offline: true,
    deviceResult,
    ...rest,
  });
  test("scans are folded in the order they happened, and the server's answer replaces the phone's", () => {
    const records = [
      record("2", T0 + 2000, "EXITED"),
      record("1", T0, "ADMITTED"),
      record("3", T0 + 4000, "ALREADY_INSIDE", {
        status: "sent",
        server: { result: "READMITTED", replay: false, entryCount: 2 },
      }),
    ];
    const state = foldAdmissions(records).get("t|a");
    assert.equal(state?.state, "INSIDE");
    assert.equal(state?.entryCount, 2);
    assert.equal(state?.firstAdmittedAt, new Date(T0).toISOString());
    const counters = countScans(records);
    assert.equal(counters.admitted, 2);
    assert.equal(counters.exited, 1);
    assert.equal(counters.alreadyInside, 0);
  });
  test("someone else's admission, learned from the server, makes the ticket inside here", () => {
    const state = foldAdmissions([
      record("1", T0, "ADMITTED", {
        status: "sent",
        server: { result: "ALREADY_INSIDE", replay: false, entryCount: 1 },
      }),
    ]).get("t|a");
    assert.equal(state?.state, "INSIDE");
  });
});

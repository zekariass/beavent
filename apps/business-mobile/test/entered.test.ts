import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { createTranslator } from "@beavent/i18n";

import { foldAdmissions } from "../src/door/decide.ts";
import { enteredKey, enteredLine, enteredTime, whoTail } from "../src/door/entered.ts";
import type { ScanRecord } from "../src/door/types.ts";

const display = {
  language: "en",
  calendar: "GREGORIAN",
  timeConvention: "STANDARD",
  timeZone: "UTC",
} as const;
// 17:04 UTC is 20:04 in Addis Ababa.
const AT = "2026-12-05T17:04:00Z";

describe("who entered, at which gate", () => {
  test("the sentence follows what is known: time, gate, staff member, or both", () => {
    assert.equal(enteredKey({}), "door.who.enteredTime");
    assert.equal(enteredKey({ gate: "Gate A" }), "door.who.enteredGate");
    assert.equal(enteredKey({ staffName: "Abel T." }), "door.who.enteredBy");
    assert.equal(enteredKey({ gate: "Gate A", staffName: "Abel T." }), "door.who.enteredFull");
  });

  test("times are shown in the zone of the date's place, not the phone's", () => {
    assert.match(enteredTime(AT, display, "Africa/Addis_Ababa"), /^8:04\s?PM/);
    // The answer's own zone wins over the date's.
    const line = enteredLine(
      { at: AT, timezone: "Africa/Addis_Ababa", gate: "Gate A", staffName: "Abel T." },
      createTranslator("en"),
      display,
      "UTC",
    );
    assert.match(line, /^Entered at 8:04\s?PM .* at Gate A by Abel T\.$/);
  });

  test("an answer without a name or a gate reads as plainly, with nothing blank in it", () => {
    const t = createTranslator("en");
    const line = enteredLine({ at: AT }, t, display, "Africa/Addis_Ababa");
    assert.match(line, /^Entered at 8:04\s?PM/);
    assert.ok(!line.includes(" by ") && !line.includes(" at  "));
    assert.equal(
      enteredLine({ at: AT, staffName: "Abel T." }, t, display, "Africa/Addis_Ababa").endsWith(
        "by Abel T.",
      ),
      true,
    );
  });

  test("the sentence exists in Amharic too and carries the same facts", () => {
    const line = enteredLine(
      { at: AT, gate: "በር ሀ", staffName: "አበበ ከ." },
      createTranslator("am"),
      { ...display, language: "am" },
      "Africa/Addis_Ababa",
    );
    assert.ok(line.includes("በር ሀ") && line.includes("አበበ ከ."));
  });

  test("a short tail for lists names the gate and the staff member only when known", () => {
    const t = createTranslator("en");
    assert.equal(whoTail({}, t), "");
    assert.equal(whoTail({ gate: "Gate A" }, t), "at Gate A");
    assert.equal(whoTail({ gate: "Gate A", staffName: "Abel T." }, t), "at Gate A · by Abel T.");
  });

  test("what the server said about the first entry is kept when this phone folds its scans", () => {
    const base: ScanRecord = {
      clientScanId: "1",
      eventId: "e",
      scannedAt: AT,
      direction: "IN",
      occurrenceId: "a",
      ticketId: "t",
      status: "sent",
      offline: false,
    };
    const folded = foldAdmissions([
      {
        ...base,
        server: {
          result: "ALREADY_INSIDE",
          replay: false,
          entryCount: 1,
          firstAdmittedAt: "2026-12-05T16:00:00Z",
          earlierAdmission: { at: "2026-12-05T16:00:00Z", gate: "Gate B", staffName: "Hana B." },
        },
      },
    ]).get("t|a");
    assert.equal(folded?.gate, "Gate B");
    assert.equal(folded?.staffName, "Hana B.");
    assert.equal(folded?.own, undefined);
    // An entry this phone made itself is marked, so its own gate and staff member answer for it.
    const own = foldAdmissions([
      { ...base, status: "queued", offline: true, deviceResult: "ADMITTED" },
    ]).get("t|a");
    assert.equal(own?.own, true);
  });
});

// "Who entered, at which gate": the words for an earlier admission (docs/10 §3.1). Pure, so the choice of sentence for
// each combination of known facts is unit-tested. Every part but the time is optional: a scan synced from a phone set up
// before staff names were kept has no name, a phone offline may not know it, and a gate may be unnamed.
import type { DisplayPreferences } from "@beavent/calendar";

import { staffDualTime } from "../lib/clock.ts";
import type { MessageKey, Translate } from "@beavent/i18n";

import type { EarlierAdmission } from "./types.ts";

/** The zone the door's times are shown in when neither the answer nor the date names one. */
const FALLBACK_ZONE = "Africa/Addis_Ababa";

/** Which sentence says what is known: time only, with the gate, with the staff member, or both. */
export function enteredKey(e: Pick<EarlierAdmission, "gate" | "staffName">): MessageKey {
  if (e.gate && e.staffName) return "door.who.enteredFull";
  if (e.gate) return "door.who.enteredGate";
  if (e.staffName) return "door.who.enteredBy";
  return "door.who.enteredTime";
}

/** A time as the door shows it, in the zone of the date's place: "20:04 (ማታ 2:04)" with both clocks (DD7). */
export function enteredTime(
  at: string,
  display: DisplayPreferences,
  zone: string | undefined,
): string {
  const dual = staffDualTime(at, { ...display, timeZone: zone || FALLBACK_ZONE });
  return `${dual.primary} (${dual.secondary})`;
}

/** "Entered at 20:04 at Gate A by Abel T.", with whatever is missing left out. */
export function enteredLine(
  e: EarlierAdmission,
  t: Translate,
  display: DisplayPreferences,
  zone?: string,
): string {
  return t(enteredKey(e), {
    time: enteredTime(e.at, display, e.timezone || zone),
    gate: e.gate ?? "",
    name: e.staffName ?? "",
  });
}

/** The gate and the staff member of a scan as a short tail ("at Gate A · by Abel T."), or nothing when neither is known. */
export function whoTail(e: { gate?: string; staffName?: string }, t: Translate): string {
  return [
    e.gate ? t("door.who.atGate", { gate: e.gate }) : "",
    e.staffName ? t("door.who.byName", { name: e.staffName }) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

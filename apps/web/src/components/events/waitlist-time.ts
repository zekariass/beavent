import type { Language } from "@beavent/i18n";
import { zoned } from "@beavent/calendar";
import { dualClock } from "@beavent/venue";

/** The clock time an offer is held until, in both conventions (an offer lasts minutes, so the day is today). */
export function heldUntilText(instant: string, zone: string, language: Language): string {
  const z = zoned(instant, zone);
  const clock = dualClock(
    `${String(z.hour).padStart(2, "0")}:${String(z.minute).padStart(2, "0")}`,
    language,
  );
  return `${clock.primary} (${clock.secondary})`;
}

/** What is left of an offer as minutes and seconds ("28:05"), or `null` once it ran out. */
export function leftText(ms: number): string | null {
  if (ms <= 0) return null;
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
